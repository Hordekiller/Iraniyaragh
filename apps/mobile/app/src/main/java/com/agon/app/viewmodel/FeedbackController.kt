package com.agon.app.viewmodel

import androidx.compose.runtime.*
import com.agon.app.data.remote.*
import java.util.UUID
import kotlinx.coroutines.*
import retrofit2.HttpException

internal class FeedbackController(private val scope: CoroutineScope, private val auth: NativeAuthRepository,
    private val notify: (String) -> Unit) {
    private val api get() = NetworkModule.features
    var slug by mutableStateOf("")
        private set
    var page by mutableStateOf<ReviewPage?>(null)
        private set
    var owner by mutableStateOf<ReviewAccess?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set
    var checking by mutableStateOf(false)
        private set
    var saving by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set
    private var generation = 0
    private var fetch: Job? = null
    private var check: Job? = null
    private var post: Job? = null
    private var pending: Pair<ReviewWrite, String>? = null

    fun clear() {
        generation++
        fetch?.cancel(); check?.cancel(); post?.cancel()
        owner = null; page = null; pending = null; slug = ""; problem = null
        loading = false; checking = false; saving = false; failed = false
    }

    fun load(target: String, more: Boolean = false, force: Boolean = false) {
        if (target != slug) { clear(); slug = target }
        if (!reviewSlug.matches(target)) { failed = true; return }
        if (loading || !more && page != null && !force) return
        val previous = if (more) page ?: return else null
        if (previous != null && previous.meta.page >= previous.meta.pages) return
        val next = (previous?.meta?.page ?: 0) + 1
        val epoch = generation
        loading = true
        failed = false
        fetch = scope.launch {
            try {
                val response = api.reviews(target, next).data
                ensureActive()
                require(response.meta.page == next && response.summary.count >= 0 &&
                    response.summary.counts.size == 5 && response.items.all { it.rating in 1.0..5.0 })
                page = response.copy(items = (previous?.items.orEmpty() + response.items).distinctBy { it.id })
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { if (epoch == generation) failed = true }
            finally { if (epoch == generation) loading = false }
        }
    }

    fun checkOwn(target: String) {
        if (target != slug || !reviewSlug.matches(target) || checking || saving) return
        val epoch = generation
        checking = true
        owner = null
        problem = null
        check = scope.launch {
            try {
                val token = auth.authorizedHeaderOrNull() ?: error("auth")
                ensureActive()
                val response = api.own(token, target).data
                ensureActive()
                owner = response
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { if (epoch == generation) problem = "وضعیت خرید و دیدگاه شما دریافت نشد." }
            finally { if (epoch == generation) checking = false }
        }
    }

    fun submit(target: String, value: ReviewWrite) {
        val access = owner ?: return
        if (target != slug || saving || checking || !access.writable || value.expectedVersion != access.review?.version) return
        val epoch = generation
        val key = pending?.takeIf { it.first == value }?.second ?: UUID.randomUUID().toString()
        pending = value to key
        problem = null
        saving = true
        post = scope.launch {
            try {
                val token = auth.authorizedHeaderOrNull() ?: error("auth")
                ensureActive()
                val old = access.review
                val result = (if (old != null) api.edit(token, key, old.id, value) else api.post(token, key, target, value)).data.review
                ensureActive()
                require(result.status == "PENDING" && customerResourceId.matches(result.id) &&
                    (old == null || result.id == old.id && result.version > old.version))
                pending = null
                owner = ReviewAccess(false, "ALREADY_REVIEWED", result)
                notify("دیدگاه شما در انتظار بررسی است")
                fetch?.cancelAndJoin()
                ensureActive()
                load(target, force = true)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (epoch == generation) {
                    problem = when ((e as? HttpException)?.code()) {
                        403, 409 -> "شرایط یا نسخه دیدگاه تغییر کرده؛ وضعیت خود را تازه کنید."
                        400, 422 -> "متن یا امتیاز پذیرفته نشد؛ موارد واردشده را بررسی کنید."
                        else -> "تأیید ثبت دریافت نشد؛ وضعیت را تازه کنید یا همان درخواست را تکرار کنید."
                    }
                }
            } finally { if (epoch == generation) saving = false }
        }
    }
}

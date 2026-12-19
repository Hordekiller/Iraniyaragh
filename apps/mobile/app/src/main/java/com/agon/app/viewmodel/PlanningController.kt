package com.agon.app.viewmodel

import android.content.Context
import androidx.compose.runtime.*
import com.agon.app.data.remote.*
import java.security.MessageDigest
import java.util.UUID
import kotlinx.coroutines.*
import retrofit2.HttpException

internal class PlanningController(context: Context, private val scope: CoroutineScope,
    private val auth: NativeAuthRepository, private val owner: () -> String?,
    private val acceptCart: (NativeCart) -> Unit, private val notify: (String) -> Unit,
    private val commerceBusy: () -> Boolean) {
    private val api get() = NetworkModule.planning
    private val journal = context.getSharedPreferences("project_commands",Context.MODE_PRIVATE)
    private var job: Job? = null
    private var generation = 0
    var projects by mutableStateOf<List<NamedProject>?>(null)
        private set
    var trade by mutableStateOf<TradeAccount?>(null)
        private set
    var quote by mutableStateOf<Pair<QuickLines, QuickPreview>?>(null)
        private set
    var pendingQuick by mutableStateOf(false)
        private set
    var requiresRefresh by mutableStateOf(false)
        private set
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    data class Pick(val label: String,val line: CartLineInput)
    var selected by mutableStateOf<Pick?>(null)
        private set
    fun select(label: String,id: String,qty: Int) { selected=Pick(label,CartLineInput(id,qty)) }
    fun discardSelection() { selected=null }

    fun clear() {
        generation++
        job?.cancel(); job = null
        projects = null; trade = null; quote = null; pendingQuick = false; selected=null
        requiresRefresh = false; error = null; busy = false
    }

    private fun start(conflict: (() -> Unit)? = null, work: suspend (String, String) -> Unit) {
        val user = owner() ?: return
        if (busy || commerceBusy()) return
        val epoch = generation
        error = null
        busy = true
        job = scope.launch {
            try {
                val header = checkNotNull(auth.authorizedHeaderOrNull())
                ensureActive()
                check(owner() == user)
                work(user,header)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (epoch == generation) {
                    if (e is HttpException && e.code() in setOf(400,403,404,409,422)) conflict?.invoke()
                    error = when ((e as? HttpException)?.code()) {
                        403, 401 -> "این عملیات برای نشست یا وضعیت فعلی حساب مجاز نیست."
                        404, 409 -> "اطلاعات یا نسخه در سایت تغییر کرده؛ دوباره دریافت کنید."
                        400, 422 -> "اطلاعات یا موجودی پذیرفته نشد. اقلام را بررسی کنید."
                        else -> "تأیید سرور دریافت نشد؛ قبل از تغییر اقلام نتیجه را بررسی کنید."
                    }
                }
            } finally { if (epoch == generation) busy = false }
        }
    }

    // Only opaque keys/timestamps survive process death. Never persist draft names/SKUs or access tokens.
    private suspend fun <T> once(user: String, signature: String, action: suspend (String) -> T): T {
        val slot = MessageDigest.getInstance("SHA-256").digest("$user\u0000$signature".encodeToByteArray())
            .joinToString("") { "%02x".format(it.toInt() and 255) }
        val key = withContext(Dispatchers.IO) {
            journal.getString(slot,null)?.also {
                check(System.currentTimeMillis() - journal.getLong("time:$slot",0) in 0..(23L * 3600000))
            } ?: UUID.randomUUID().toString().also {
                check(journal.edit().putString(slot,it).putLong("time:$slot",System.currentTimeMillis()).commit())
            }
        }
        val result = action(key)
        withContext(Dispatchers.IO) { check(journal.edit().remove(slot).remove("time:$slot").commit()) }
        return result
    }

    private fun fresh(items: List<NamedProject>): List<NamedProject> {
        require(items.size <= MAX_PROJECTS && items.distinctBy { it.id }.size == items.size)
        return items.map { it.checked() }
    }
    fun loadProjects() = start { _, auth ->
        val result = fresh(api.projects(auth).data.projects)
        currentCoroutineContext().ensureActive()
        projects = result
        requiresRefresh = false
    }
    private fun merge(result: NamedProject) {
        val all = projects ?: return
        projects = fresh(listOf(result) + all.filterNot { it.id == result.id })
    }
    fun save(title: String, fromCart: NativeCart? = null, direct: CartLineInput? = null, done: () -> Unit = {}) {
        if (requiresRefresh || fromCart != null && direct != null || fromCart?.lines?.isEmpty() == true) return
        val item = runCatching { EditProject(title, listOfNotNull(direct), null) }.getOrNull() ?: return
        start(conflict = { requiresRefresh = true }) { user, header ->
            val result = if (fromCart != null) {
                val body = SaveProject(title,fromCart.version)
                once(user,"from-cart:$body") { api.fromCart(header,it,body).data.project.checked() }
            } else once(user,"create:$item") { api.create(header,it,item).data.project.checked() }
            merge(result)
            notify("لیست پروژه در حساب ثبت شد")
            done()
        }
    }
    fun edit(item: NamedProject, title: String, lines: List<CartLineInput>, duplicate: Boolean = false, done: () -> Unit = {}) {
        if (requiresRefresh || projects?.singleOrNull { it.id == item.id && it.version == item.version } != item) return
        val body = runCatching { EditProject(title,lines,item.version) }.getOrNull() ?: return
        start(conflict = { requiresRefresh = true }) { user, header ->
            val result = if (duplicate) {
                val copy = CopyProject(title,item.version)
                once(user,"copy:${item.id}:$copy") { api.duplicate(header,it,item.id,copy).data.project.checked() }
            } else once(user,"edit:${item.id}:$body") {
                api.update(header,it,item.id,body).data.project.checked().also { next ->
                    require(next.id == item.id && next.version > item.version)
                }
            }
            merge(result)
            notify(if (duplicate) "نسخهٔ جدید پروژه ساخته شد" else "لیست پروژه ذخیره شد")
            done()
        }
    }
    fun remove(item: NamedProject) {
        if (requiresRefresh || projects?.singleOrNull { it.id == item.id && it.version == item.version } != item) return
        start(conflict = { requiresRefresh = true }) { user, header ->
            once(user,"remove:${item.id}:${item.version}") {
                require(api.remove(header,it,item.id,ProjectVersion(item.version)).data.id == item.id)
            }
            projects = projects?.filterNot { it.id == item.id }
            notify("لیست پروژه حذف شد")
        }
    }
    fun add(item: NamedProject, done: () -> Unit) {
        if (requiresRefresh || item.items.isEmpty() || projects?.singleOrNull { it.id == item.id && it.version == item.version } != item) return
        start(conflict = { requiresRefresh = true }) { user, header ->
            val next = once(user,"project-cart:${item.id}:${item.version}") {
                api.addProject(header,it,item.id,ProjectVersion(item.version)).data.cart.checkedBasket()
            }
            acceptCart(next)
            notify("اقلام افزوده شدند؛ تعداد و مبلغ تازه را در سبد ببینید")
            done()
        }
    }
    fun reorder(order: String, done: () -> Unit) {
        if (!NATIVE_ORDER_ID.matches(order)) return
        start { user, header ->
            val next = once(user,"order-cart:$order") { api.reorder(header,it,order).data.cart.checkedBasket() }
            acceptCart(next)
            notify("اقلام با قیمت فعلی به سبد اضافه شدند")
            done()
        }
    }

    fun loadTrade() = start { _, header ->
        val result = api.trade(header).data
        currentCoroutineContext().ensureActive()
        result.trade?.let { require(it.version > 0 && it.status in setOf("PENDING","APPROVED","REJECTED","REVOKED")) }
        trade = result
        requiresRefresh = false
    }
    fun apply(name: String) {
        val current = trade ?: return
        if (requiresRefresh || current.trade?.status in setOf("APPROVED","PENDING")) return
        val body = runCatching { TradeApplication(name,current.trade?.version ?: 0) }.getOrNull() ?: return
        start(conflict = { requiresRefresh = true }) { user, header ->
            trade = once(user,"trade-apply:$body") { key ->
                api.apply(header,key,body).data.also { require(it.trade?.status == "PENDING" && it.trade.version > body.expectedVersion) }
            }
            notify("درخواست همکاری برای بررسی ثبت شد")
        }
    }
    fun clearQuote() { if (!busy && !pendingQuick) quote = null }
    fun preview(raw: String) {
        if (trade?.trade?.status != "APPROVED" || pendingQuick) return
        val input = parseQuickLines(raw) ?: run { error = "هر خط: کد کالا و تعداد معتبر. کد تکراری وارد نکنید."; return }
        start { _, header ->
            quote = null
            val result = api.preview(header,input).data
            currentCoroutineContext().ensureActive()
            require(result.matching(input))
            quote = input to result
        }
    }
    fun quickCommit(done: () -> Unit) {
        val (request, review) = quote ?: return
        if (trade?.trade?.status != "APPROVED" || !review.canCommit(request)) return
        start(conflict = { pendingQuick = false; quote = null }) { user, header ->
            pendingQuick = true
            val input = TradeCommit(request.lines,checkNotNull(review.previewKey))
            val next = once(user,"trade-cart:$input") { api.quickCart(header,it,input).data.cart.checkedBasket() }
            acceptCart(next)
            pendingQuick = false
            quote = null
            notify("اقلام همکاری به سبد اضافه شدند")
            done()
        }
    }
}

internal fun NativeCart.checkedBasket(): NativeCart = also {
    require(version >= 0 && lines.distinctBy { it.variantId }.size == lines.size && lines.size <= MAX_PROJECT_ENTRIES)
    require(quote.total.nonnegativeRial() != null && (promotion == null || promotion.payable.nonnegativeRial() != null))
    lines.forEach { line ->
        CartLineInput(line.variantId,line.quantity)
        require(line.unitPrice.nonnegativeRial() != null && line.lineTotal.nonnegativeRial() != null && line.available >= 0)
    }
}

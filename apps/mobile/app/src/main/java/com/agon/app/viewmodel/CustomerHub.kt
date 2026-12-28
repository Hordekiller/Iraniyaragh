package com.agon.app.viewmodel

import androidx.compose.runtime.*
import com.agon.app.data.remote.*
import java.util.UUID
import kotlinx.coroutines.*
import retrofit2.HttpException

internal class CustomerHub(private val scope: CoroutineScope, private val auth: NativeAuthRepository,
    private val saved: (CustomerAccountDto) -> Unit, private val notify: (String) -> Unit) {
    private val api get() = NetworkModule.features
    var customer by mutableStateOf<CustomerAccountDto?>(null)
        private set
    var profileBusy by mutableStateOf(false)
        private set
    var profileError by mutableStateOf<String?>(null)
        private set
    var requiresReload by mutableStateOf(false)
        private set
    var bookmarks by mutableStateOf<Set<String>?>(null)
        private set
    var savingWish by mutableStateOf(false)
        private set
    var wishFailed by mutableStateOf(false)
        private set
    var inbox by mutableStateOf<InboxPage?>(null)
        private set
    var unread by mutableStateOf<Int?>(null)
        private set
    var inboxBusy by mutableStateOf(false)
        private set
    var inboxFailed by mutableStateOf(false)
        private set
    var loyalty by mutableStateOf<CustomerLoyalty?>(null)
        private set
    var newsletter by mutableStateOf<NewsletterPreferences?>(null)
        private set
    var newsletterBusy by mutableStateOf(false)
        private set
    var newsletterError by mutableStateOf<String?>(null)
        private set
    private var generation = 0
    private val tasks = mutableMapOf<String,Job>()
    private val keys = mutableMapOf<String,Pair<Any,String>>()

    private fun key(channel: String, data: Any): String {
        keys[channel]?.takeIf { it.first == data }?.let { return it.second }
        return UUID.randomUUID().toString().also { keys[channel] = data to it }
    }

    fun clear() {
        generation++
        tasks.values.toList().forEach { it.cancel() }
        tasks.clear()
        keys.clear()
        customer = null
        bookmarks = null
        inbox = null
        unread = null
        profileError = null
        requiresReload = false
        savingWish = false
        wishFailed = false
        inboxBusy = false
        inboxFailed = false
        profileBusy = false
        loyalty = null
        newsletter = null
        newsletterBusy = false
        newsletterError = null
    }

    fun bind(value: CustomerAccountDto) {
        if (value.id == customer?.id) {
            customer = value
            return
        }
        clear()
        customer = value
        refreshWishlist()
        run("count", {}, {}, {}) { bearer ->
            val count = api.count(bearer).data.unreadCount
            if (inbox == null && !inboxBusy && count >= 0) unread = count
        }
    }

    private fun run(channel: String, start: () -> Unit, end: () -> Unit, error: (Exception) -> Unit,
        request: suspend (String) -> Unit) {
        if (customer == null || tasks[channel]?.isActive == true) return
        val epoch = generation
        start()
        tasks[channel] = scope.launch {
            try {
                val token = auth.authorizedHeaderOrNull() ?: throw IllegalStateException()
                ensureActive()
                if (epoch == generation) request(token)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { if (epoch == generation) error(e) }
            finally { if (epoch == generation) end() }
        }
    }

    private fun update(input: Any?) {
        val account = customer ?: return
        if (input != null && requiresReload) return
        run("profile", { profileBusy = true; profileError = null }, { profileBusy = false }, { e ->
            val code = (e as? HttpException)?.code()
            requiresReload = code == 409 || requiresReload
            profileError = when (code) {
                409 -> "حساب از جای دیگری تغییر کرده؛ ابتدا اطلاعات تازه را دریافت کنید."
                400, 422 -> "اطلاعات واردشده پذیرفته نشد؛ فیلدها را بررسی کنید."
                401, 403 -> "برای ویرایش، ورود به حساب را بررسی کنید."
                else -> "تأیید سرور دریافت نشد؛ پیش از تغییر دوباره، حساب را تازه کنید."
            }
        }) { token ->
            val next = when (input) {
                is NameChange -> api.rename(token, key("profile", input), input)
                is AddressBook -> api.addresses(token, key("profile", input), input)
                else -> NetworkModule.nativeAuthApi.account(token)
            }.data.account
            currentCoroutineContext().ensureActive()
            require(next.id == account.id && next.version >= account.version)
            keys.remove("profile")
            requiresReload = false
            saved(next)
            if (input != null) notify("تغییرات در حساب ذخیره شد")
        }
    }
    fun reload() = update(null)
    fun rename(value: NameChange) { if (customer?.version == value.expectedVersion) update(value) }
    fun saveAddresses(value: AddressBook) { if (customer?.version == value.expectedVersion) update(value) }

    fun refreshWishlist(change: ChangeWish? = null) {
        if (change != null && bookmarks == null) return
        run("wish", { savingWish = true; wishFailed = false }, { savingWish = false }, {
            wishFailed = true
            if (change != null) notify("تغییر علاقه‌مندی تأیید نشد؛ فهرست را تازه کنید.")
        }) { token ->
            val response = if (change == null) api.wishlist(token) else api.setWish(token, key("wish", change), change)
            currentCoroutineContext().ensureActive()
            val items = response.data.items
            require(items.map { it.id }.distinct().size == items.size)
            bookmarks = items.map { it.id }.toSet()
            keys.remove("wish")
            if (change != null) {
                require(items.any { it.slug == change.slug } == change.enabled)
                notify(if (change.enabled) "به علاقه‌مندی‌های حساب اضافه شد" else "از علاقه‌مندی‌های حساب حذف شد")
            }
        }
    }

    fun loadLoyalty() {
        run("loyalty", {}, {}, { loyalty = null }) { token ->
            val result = api.loyalty(token).data
            currentCoroutineContext().ensureActive()
            require(Regex("-?[0-9]{1,24}").matches(result.balance))
            loyalty = result
        }
    }

    fun loadNewsletter() = newsletterAction { token ->
        val result = api.newsletter(token).data
        currentCoroutineContext().ensureActive()
        newsletter = result
    }

    fun setNewsletter(enable: Boolean) {
        val input = newsletter?.smsChange(enable) ?: return
        newsletterAction { token ->
            val result = api.updateNewsletter(token, key("newsletter", input), input).data
            currentCoroutineContext().ensureActive()
            newsletter = result
            keys.remove("newsletter")
            if (result.channels.sms.enabled != enable) newsletterError = "وضعیت عضویت تأیید نشد. تنظیمات را دوباره دریافت کنید."
        }
    }

    fun setReviewInvitations(enable: Boolean) {
        val input = newsletter?.reviewChange(enable) ?: return
        newsletterAction { token ->
            api.updateReviewInvitations(token, key("newsletter", input), input)
            currentCoroutineContext().ensureActive()
            val result = api.newsletter(token).data
            currentCoroutineContext().ensureActive()
            newsletter = result
            keys.remove("newsletter")
            if ((result.reviewInvitations?.enabled ?: false) != enable) {
                newsletterError = "وضعیت دعوت ثبت نظر تأیید نشد. تنظیمات را دوباره دریافت کنید."
            }
        }
    }

    private fun newsletterAction(request: suspend (String) -> Unit) {
        run("newsletter", { newsletterBusy = true; newsletterError = null }, { newsletterBusy = false }, { error ->
            // A write can have succeeded before an ambiguous error or lost follow-up read.
            newsletter = null
            newsletterError = if ((error as? HttpException)?.code() == 404) "تنظیمات پیامکی در دسترس نیست."
                else "وضعیت پیامک تأیید نشد. ابتدا تنظیمات تازه را دریافت کنید."
        }, request)
    }

    fun loadInbox(more: Boolean = false) {
        val previous = inbox
        val cursor = if (more) previous?.nextCursor ?: return else null
        run("inbox", { inboxBusy = true; inboxFailed = false }, { inboxBusy = false }, { inboxFailed = true }) { token ->
            val result = api.inbox(token, cursor).data
            currentCoroutineContext().ensureActive()
            require(result.unreadCount >= 0 && result.items.all { customerResourceId.matches(it.id) } &&
                (result.nextCursor == null || (result.nextCursor.length in 1..80 && result.nextCursor != cursor)))
            val merged = if (more) previous!!.items + result.items else result.items
            inbox = result.copy(items = merged.distinctBy { it.id })
            unread = result.unreadCount
        }
    }

    fun markRead(id: String? = null) {
        val current = inbox ?: return
        if (id != null && (!customerResourceId.matches(id) || current.items.none { it.id == id && !it.read })) return
        run("inbox", { inboxBusy = true; inboxFailed = false }, { inboxBusy = false }, { inboxFailed = true }) { token ->
            if (id != null) {
                val changed = api.read(token, id).data
                currentCoroutineContext().ensureActive()
                require(changed.id == id && changed.read)
                val count = (current.unreadCount - 1).coerceAtLeast(0)
                inbox = current.copy(items = current.items.map { if (it.id == id) changed else it }, unreadCount = count)
                unread = count
            } else {
                val count = api.readAll(token).data.unreadCount
                currentCoroutineContext().ensureActive()
                require(count >= 0)
                inbox = current.copy(items = current.items.map { it.copy(read = true) }, unreadCount = count)
                unread = count
            }
        }
    }
}

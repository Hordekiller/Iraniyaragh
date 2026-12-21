package com.agon.app.viewmodel

import android.content.Context
import androidx.compose.runtime.*
import com.agon.app.data.remote.*
import java.security.MessageDigest
import java.util.UUID
import kotlinx.coroutines.*
import retrofit2.HttpException

internal class DoorController(context: Context, private val scope: CoroutineScope,
    private val auth: NativeAuthRepository, private val journal: CheckoutJournal,
    private val owner: () -> String?, private val notify: (String) -> Unit) {
    private val api = NetworkModule.doorApi
    private val pending = context.getSharedPreferences("door_request_keys", Context.MODE_PRIVATE)
    private var revision = 0
    private var job: Job? = null
    private var paymentReadJob: Job? = null
    var paymentReadId by mutableStateOf<String?>(null)
        private set
    var paymentResult by mutableStateOf<DoorRecord?>(null)
        private set
    var paymentResultError by mutableStateOf<String?>(null)
        private set
    var paymentResultLoading by mutableStateOf(false)
        private set
    var catalog by mutableStateOf<DoorCatalog?>(null)
        private set
    var rows by mutableStateOf(emptyList<DoorLine>())
        private set
    var preview by mutableStateOf<DoorSnapshot?>(null)
        private set
    var orders by mutableStateOf(emptyList<DoorRecord>())
        private set
    var count by mutableStateOf<Int?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var busy by mutableStateOf(false)
        private set

    fun clear() {
        revision++
        job?.cancel()
        job = null
        paymentReadJob?.cancel()
        paymentReadJob = null
        paymentReadId = null
        paymentResult = null
        paymentResultError = null
        paymentResultLoading = false
        rows = emptyList()
        preview = null
        orders = emptyList()
        count = null
        error = null
        busy = false
    }

    private fun runTask(work: suspend () -> Unit) {
        if (busy) return
        val current = revision
        busy = true
        error = null
        job = scope.launch {
            try { work() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (current == revision) error = when ((e as? HttpException)?.code()) {
                    400, 422 -> "مشخصات درب یا گزینه‌های انتخاب‌شده معتبر نیست. مدل و ابعاد را بررسی کنید."
                    401, 403 -> "برای ادامه با حساب خود وارد شوید."
                    409 -> "وضعیت یا قیمت سفارش تغییر کرده است. سفارش‌ها را دوباره دریافت کنید."
                    429 -> "تعداد درخواست‌ها زیاد است. کمی بعد دوباره تلاش کنید."
                    else -> "دریافت تأیید از سایت ممکن نشد. پیش از هر ثبت جدید، سفارش‌های حساب را بررسی کنید."
                }
            } finally { if (current == revision) busy = false }
        }
    }

    fun loadCatalog() = runTask {
        val latest = api.catalog().data
        check(latest.models.map { it.id }.distinct().size == latest.models.size)
        check(latest.materials.map { it.id }.distinct().size == latest.materials.size)
        catalog = latest
        preview = null
    }
    fun saveLine(item: DoorLine, index: Int?) {
        check(!busy && catalog != null && catalog?.validate(item) == null)
        check(index != null && index in rows.indices || index == null && rows.size < 50)
        rows = if (index == null) rows + item else rows.toMutableList().apply { set(index,item) }
        preview = null
        error = null
    }
    fun remove(index: Int) {
        if (busy || index !in rows.indices) return
        rows = rows.filterIndexed { i,_ -> i != index }
        preview = null
        error = null
    }
    private fun request(): DoorInput {
        val options = checkNotNull(catalog)
        require(rows.size in 1..50 && rows.all { options.validate(it) == null })
        return DoorInput(rows)
    }
    fun fetchQuote() = runTask {
        preview = null
        val body = request()
        preview = api.preview(body).data.quote.also { check(it.matches(body)) }
    }

    private suspend fun authorized(): Pair<String,String> {
        val user = checkNotNull(owner())
        val header = checkNotNull(auth.authorizedHeaderOrNull())
        check(owner() == user)
        return user to header
    }
    private fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.encodeToByteArray())
        .joinToString("") { "%02x".format(it.toInt() and 255) }
    // Only opaque request keys and hashes survive process death; never store the customer's notes in plaintext.
    private suspend fun <T> once(signature: String, work: suspend (String) -> T): T {
        val slot = hash(signature)
        val key = withContext(Dispatchers.IO) {
            val existing = pending.getString(slot, null)
            if (existing == null) UUID.randomUUID().toString().also {
                check(pending.edit().putString(slot, it).putLong("time:$slot", System.currentTimeMillis()).commit())
            } else {
                check(System.currentTimeMillis() - pending.getLong("time:$slot",0) in 0..(23L * 3600000))
                existing
            }
        }
        val result = work(key)
        withContext(Dispatchers.IO) { check(pending.edit().remove(slot).remove("time:$slot").commit()) }
        return result
    }
    private fun DoorRecord.owned(user: String, expected: String? = null) = also {
        check(customerId == user && NATIVE_ORDER_ID.matches(id) && (expected == null || id == expected))
    }
    fun save(draft: Boolean, done: () -> Unit) = runTask {
        val input = request()
        val viewed = checkNotNull(preview)
        check(viewed.matches(input))
        val (user, header) = authorized()
        val body = NetworkModule.json.encodeToString(DoorInput.serializer(),input)
        val result = once("$user:$draft:$body") { key ->
            val response = if (draft) api.draft(header,key,input) else api.create(header,key,input)
            response.data.order.owned(user)
        }
        rows = emptyList()
        preview = null
        orders = listOf(result) + orders.filterNot { it.id == result.id }
        count = null
        notify(if (!result.quote.snapshot.matches(input) || result.quote.snapshot.total != viewed.total)
            "مبلغ یا مشخصات نهایی تغییر کرده است. جزئیات را پیش از تأیید بررسی کنید."
            else if (draft) "پیش‌نویس در حساب ذخیره شد." else "سفارش درب ثبت شد؛ هیچ پرداختی انجام نشده است.")
        // Navigation happens only after the current coroutine releases the busy guard.
        scope.launch { yield(); if (owner() == user) done() }
    }
    fun loadHistory(reset: Boolean = true) = runTask {
        val (user,header) = authorized()
        val offset = if (reset) 0 else orders.size
        val result = api.list(header,offset).data
        check(result.offset == offset && result.count >= 0 && result.items.size <= result.limit)
        val next = (if (reset) emptyList() else orders) + result.items.map { it.owned(user) }
        check(next.map { it.id }.distinct().size == next.size)
        orders = next
        count = result.count
    }
    private fun replace(record: DoorRecord) {
        orders = orders.map { if (it.id == record.id) record else it }
        if (paymentResult?.id == record.id) paymentResult = record
    }

    /** Browser absence or a cancelled handoff is not a payment result. Read the exact owned order, not a paginated list. */
    fun refreshPaymentResult(id: String, showInResult: Boolean) {
        if (!NATIVE_ORDER_ID.matches(id)) return
        val account = owner() ?: return
        val current = revision
        paymentReadJob?.cancel()
        paymentReadId = id
        paymentResultLoading = true
        paymentResultError = null
        if (showInResult) {
            paymentResult = null
            if (!busy) error = null
        }
        paymentReadJob = scope.launch {
            try {
                val (user, header) = authorized()
                if (user != account) return@launch
                val result = api.get(header, id).data.order.owned(user, id)
                ensureActive()
                if (owner() != account) return@launch
                replace(result)
                if (showInResult) paymentResult = result
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (current == revision && owner() == account) paymentResultError = when ((e as? HttpException)?.code()) {
                    403, 404 -> "این سفارش درب یافت نشد یا به این حساب تعلق ندارد."
                    401 -> "برای بررسی نتیجهٔ پرداخت با همان حساب وارد شوید."
                    else -> "وضعیت پرداخت از سایت دریافت نشد. دوباره بررسی کنید."
                }
            } finally {
                // A cancelled read never changes the state of its replacement request.
                if (currentCoroutineContext().isActive && current == revision && owner() == account) paymentResultLoading = false
            }
        }
    }
    fun review(record: DoorRecord, submitDraft: Boolean) = runTask {
        val (user,header) = authorized()
        record.owned(user)
        val fresh = api.get(header,record.id).data.order.owned(user,record.id)
        replace(fresh)
        if (fresh.version != record.version || fresh.quote != record.quote || fresh.items != record.items) {
            error = "مشخصات سفارش عوض شده است. نسخهٔ تازه را دوباره بررسی کنید."
            return@runTask
        }
        check((fresh.status == "DRAFT") == submitDraft && fresh.status !in listOf("COMPLETED","CANCELLED"))
        check(submitDraft || (fresh.quote.approved && fresh.quote.snapshot.matches(DoorInput(fresh.items)) &&
            fresh.quote.snapshot.total != null && fresh.customerAcceptedQuoteVersion != fresh.quote.version))
        val input = DoorVersion(fresh.version)
        val result = once("$user:${fresh.id}:${fresh.version}:$submitDraft") { key ->
            val response = if (submitDraft) api.submit(header,fresh.id,key,input) else api.accept(header,fresh.id,key,input)
            response.data.order.owned(user,fresh.id)
        }
        replace(result)
    }
    private fun paymentSlot(user: String, id: String) = "gateway:" + hash("$user:$id")
    fun recognizesPayment(id: String): Boolean = owner()?.let { pending.contains(paymentSlot(it,id)) } == true
    fun pay(order: DoorRecord, open: (MerchantPayment) -> Unit) = runTask {
        val (user,header) = authorized()
        order.owned(user)
        val actual = api.get(header,order.id).data.order.owned(user,order.id)
        replace(actual)
        val amount = actual.verifiedOutstanding(resumeExisting = true)
        if (amount == null || actual.version != order.version || actual.quote != order.quote ||
            actual.payments != order.payments || amount != order.verifiedOutstanding(resumeExisting = true)) {
            error = "مبلغ یا وضعیت سفارش تغییر کرده است. دوباره بررسی کنید."
            return@runTask
        }
        val status = if (actual.hasPendingPayment) "PENDING" else actual.payments.lastOrNull()?.status
        val key = journal.paymentKey("door:" + actual.id + ":" + actual.quote.version, status, actual.payments.size)
        if (key == null) {
            error = "کلید پرداخت قبلی در این دستگاه در دسترس نیست یا نتیجه هنوز تأیید نشده است. وضعیت همین سفارش را دوباره بررسی کنید."
            return@runTask
        }
        val gateway = api.payment(header,actual.id,key).data.payment
        if (actual.hasPendingPayment) check(gateway.paymentId == actual.payments.single { it.status == "PENDING" }.id)
        val payment = checkNotNull(MerchantPayment.from(actual.id, gateway, amount))
        withContext(Dispatchers.IO) { check(pending.edit().putBoolean(paymentSlot(user,actual.id),true).commit()) }
        if (owner() == user) open(payment)
    }
}

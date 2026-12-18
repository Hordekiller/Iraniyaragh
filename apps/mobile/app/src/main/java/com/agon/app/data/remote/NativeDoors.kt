package com.agon.app.data.remote

import com.agon.app.data.toAsciiDigits
import com.agon.app.data.toPersianDigits
import kotlinx.serialization.Serializable
import retrofit2.http.*

interface NativeDoorApi {
    @GET("custom-doors/catalog") suspend fun catalog(): Envelope<DoorCatalog>
    @POST("custom-doors/quote-preview") suspend fun preview(@Body input: DoorInput): Envelope<DoorPreview>
    @POST("custom-door-orders") suspend fun create(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Body input: DoorInput): Envelope<DoorResponse>
    @POST("custom-door-orders/drafts") suspend fun draft(@Header("Authorization") auth: String,
        @Header("Idempotency-Key") key: String, @Body input: DoorInput): Envelope<DoorResponse>
    @GET("custom-door-orders") suspend fun list(@Header("Authorization") auth: String,
        @Query("offset") offset: Int, @Query("limit") limit: Int = 20): Envelope<DoorHistory>
    @GET("custom-door-orders/{id}") suspend fun get(@Header("Authorization") auth: String,
        @Path("id") id: String): Envelope<DoorResponse>
    @POST("custom-door-orders/{id}/submit") suspend fun submit(@Header("Authorization") auth: String, @Path("id") id: String,
        @Header("Idempotency-Key") key: String, @Body input: DoorVersion): Envelope<DoorResponse>
    @POST("custom-door-orders/{id}/accept") suspend fun accept(@Header("Authorization") auth: String, @Path("id") id: String,
        @Header("Idempotency-Key") key: String, @Body input: DoorVersion): Envelope<DoorResponse>
    @POST("custom-door-orders/{id}/payment") suspend fun payment(@Header("Authorization") auth: String, @Path("id") id: String,
        @Header("Idempotency-Key") key: String): Envelope<NativePaymentResult>
}

@Serializable data class DoorCatalog(val models: List<DoorModel>, val materials: List<DoorMaterial>)
@Serializable data class DoorModel(val id: String, val title: String, val type: String, val active: Boolean, val configuration: DoorConfiguration, val imageUrl: String? = null)
@Serializable data class DoorMaterial(val id: String, val title: String, val active: Boolean, val imageUrl: String? = null)
@Serializable data class DoorConfiguration(val slots: List<DoorSlot>, val incompatible: List<DoorExclusion>, val technical: DoorBounds? = null)
@Serializable data class DoorBounds(val minWidthMm: Int, val maxWidthMm: Int, val minHeightMm: Int, val maxHeightMm: Int)
@Serializable data class DoorSlot(val key: String, val title: String, val materialIds: List<String>, val required: Boolean)
@Serializable data class DoorExclusion(val materialIds: List<String>, val reason: String)
@Serializable data class DoorSelection(val slot: String, val materialId: String)
@Serializable data class DoorHole(val distanceMm: Int, val reference: String)
@Serializable data class Manufacturing(val profileColor: String, val handleModel: String?, val handleSide: String,
    val hingeSide: String, val drillingMode: String, val holes: List<DoorHole>)
@Serializable data class DoorLine(val modelId: String, val widthMm: Int, val heightMm: Int, val quantity: Int,
    val selections: List<DoorSelection>, val manufacturing: Manufacturing? = null, val notes: String)
@Serializable data class DoorInput(val items: List<DoorLine>)
@Serializable data class DoorVersion(val expectedVersion: Int)
@Serializable data class DoorPreview(val quote: DoorSnapshot)
@Serializable data class DoorReference(val id: String, val title: String)
@Serializable data class DoorPriceLine(val item: Int, val model: DoorReference, val materials: List<DoorReference>,
    val widthMm: Int, val heightMm: Int, val quantity: Int, val total: String? = null, val manufacturing: Manufacturing? = null)
@Serializable data class DoorSnapshot(val currency: String, val lines: List<DoorPriceLine>, val reasons: List<String>, val total: String? = null)
@Serializable data class DoorQuote(val id: String, val version: Int, val approved: Boolean, val snapshot: DoorSnapshot)
@Serializable data class DoorResponse(val order: DoorRecord)
@Serializable data class DoorHistory(val items: List<DoorRecord>, val count: Int, val offset: Int, val limit: Int)
@Serializable data class DoorPaymentStatus(val status: String, val createdAt: String? = null,
    val id: String? = null, val amount: String? = null, val quoteId: String? = null)
@Serializable data class DoorRecord(val id: String, val number: String, val customerId: String, val status: String, val version: Int,
    val customerAcceptedQuoteVersion: Int? = null, val items: List<DoorLine>, val quote: DoorQuote, val paid: String,
    val remaining: String? = null, val payments: List<DoorPaymentStatus>, val createdAt: String)

internal fun parseDoorCm(raw: String): Int? {
    val cm = raw.trim().toAsciiDigits().replace('٫', '.')
    if (!Regex("[0-9]{1,9}([.][0-9])?").matches(cm)) return null
    val mm = cm.substringBefore('.').toLong() * 10 + cm.substringAfter('.', "0").toInt()
    return mm.takeIf { it in 1L..Int.MAX_VALUE.toLong() }?.toInt()
}

internal fun Int.doorCm() = (if (this % 10 == 0) (this / 10).toString() else "${this / 10}٫${this % 10}").toPersianDigits()
internal fun String?.doorAmount() = if (this == null) "نیازمند بررسی فروشگاه" else MoneyDto(this, "IRR").purchaseLabel()
internal val doorColors = linkedMapOf("BLACK" to "مشکی","WHITE" to "سفید","GOLD" to "طلایی","BRONZE" to "برنز")
internal val doorSides = linkedMapOf("RIGHT" to "راست","LEFT" to "چپ","TOP" to "بالا","BOTTOM" to "پایین")
internal val doorStages = mapOf("DRAFT" to "پیش‌نویس", "PENDING_QUOTE_APPROVAL" to "در انتظار تأیید قیمت فروشگاه",
    "AWAITING_DEPOSIT" to "در انتظار پرداخت", "DEPOSIT_PAID" to "پرداخت ثبت شد", "AWAITING_TECHNICAL_APPROVAL" to "در انتظار تأیید فنی",
    "APPROVED_FOR_PRODUCTION" to "آماده تولید", "IN_PRODUCTION" to "در حال تولید", "QUALITY_CONTROL" to "کنترل کیفیت",
    "READY_FOR_DELIVERY" to "آماده تحویل", "AWAITING_SETTLEMENT" to "در انتظار تسویه", "COMPLETED" to "تکمیل‌شده", "CANCELLED" to "لغوشده")

internal fun DoorCatalog.available(slot: DoorSlot) = materials.filter { it.active && it.id in slot.materialIds }
internal fun DoorCatalog.validate(line: DoorLine): String? {
    val model = models.singleOrNull { it.id == line.modelId && it.active } ?: return "مدل فعال انتخاب کنید."
    if (line.widthMm <= 0 || line.heightMm <= 0 || line.quantity !in 1..1000 || line.notes.length > 1000)
        return "ابعاد، تعداد و توضیحات را بررسی کنید."
    val slots = model.configuration.slots
    val picked = line.selections.associate { it.slot to it.materialId }
    if (picked.size != line.selections.size || picked.size > 30 || picked.keys.any { key -> slots.none { it.key == key } })
        return "گزینه‌های انتخاب شده با مدل یکسان نیست."
    for (slot in slots) {
        val id = picked[slot.key]
        if (id == null && !slot.required) continue
        if (available(slot).none { it.id == id }) return "گزینهٔ ${slot.title} را انتخاب کنید."
    }
    model.configuration.incompatible.firstOrNull { picked.values.containsAll(it.materialIds) }?.let { return it.reason }
    val m = line.manufacturing ?: return "مشخصات ساخت را تکمیل کنید."
    if (m.profileColor !in doorColors || m.handleSide !in doorSides || m.hingeSide !in doorSides ||
        m.handleModel !in setOf(null,"L","45")) return "رنگ پروفیل، سمت دستگیره و لولا را انتخاب کنید."
    if (m.handleSide == m.hingeSide) return "دستگیره و لولا نمی‌توانند یک سمت باشند."
    if (m.drillingMode == "STANDARD" && m.holes.isEmpty()) return null
    if (m.drillingMode != "CUSTOM" || m.holes.size != 4 ||
        m.holes.any { it.reference !in setOf("TOP","BOTTOM") || it.distanceMm !in 1..line.heightMm })
        return "فاصلهٔ هر چهار سوراخ باید مثبت و در محدودهٔ ارتفاع درب باشد."
    if (m.holes.map { if (it.reference == "TOP") it.distanceMm else line.heightMm - it.distanceMm }.distinct().size != 4)
        return "دو سوراخ هم‌مکان هستند. مرجع بالا و پایین را هم بررسی کنید."
    return null
}

// Server-side minimum billable dimensions never replace the actual manufacturing dimensions.
internal fun DoorSnapshot.matches(input: DoorInput): Boolean =
    currency == "IRR" && lines.size in 1..50 && lines.size == input.items.size &&
    (total == null || MoneyDto(total, currency).nonnegativeRial() != null) &&
    lines.withIndex().all { (i, priced) ->
        val requested = input.items[i]
        priced.item == i && requested.modelId == priced.model.id && requested.widthMm == priced.widthMm &&
            requested.heightMm == priced.heightMm && requested.quantity == priced.quantity &&
            requested.manufacturing == priced.manufacturing &&
            requested.selections.map { it.materialId }.sorted() == priced.materials.map { it.id }.sorted()
    }

internal val DoorRecord.hasPendingPayment: Boolean get() = payments.any { it.status == "PENDING" }

internal fun DoorRecord.verifiedOutstanding(resumeExisting: Boolean = false): Long? {
    if (status !in doorStages || status in setOf("DRAFT","COMPLETED","CANCELLED","PENDING_QUOTE_APPROVAL") ||
        !quote.approved || quote.version != customerAcceptedQuoteVersion ||
        !quote.snapshot.matches(DoorInput(items))) return null
    val total = MoneyDto(quote.snapshot.total, "IRR").nonnegativeRial() ?: return null
    val credited = MoneyDto(paid, "IRR").nonnegativeRial() ?: return null
    val balance = (total - credited).takeIf { it > 0 && it == MoneyDto(remaining,"IRR").nonnegativeRial() } ?: return null
    if (hasPendingPayment) {
        if (!resumeExisting) return null
        val pending = payments.singleOrNull { it.status == "PENDING" } ?: return null
        if (pending.id?.let(NATIVE_ORDER_ID::matches) != true || pending.quoteId != quote.id ||
            MoneyDto(pending.amount, "IRR").nonnegativeRial() != balance) return null
    }
    return balance
}

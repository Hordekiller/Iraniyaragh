package com.agon.app.data.remote

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

/**
 * Inactive, pure V2 display candidate. Not called by NativeCheckoutApi,
 * CheckoutScreen or AppViewModel; does not modify the V1 request or payment.
 * The eventual V2 transport must supply an explicit supported server
 * capability, the capability actually requested, and the address snapshot
 * for that successful preview. A vetted immutable notice registry is needed.
 */
internal data class ShippingPresentationMoneyV2(val amount: String, val currency: String)
internal data class ShippingPresentationCartV2(
    val id: String?, val version: Int, val subtotal: ShippingPresentationMoneyV2
)
internal data class ShippingPresentationContextV2(
    val cart: ShippingPresentationCartV2, val normalizedAddress: JsonObject
)
internal data class ShippingPresentationNoticeV2(
    val policyRevision: String,
    val policySha256: String,
    val locale: String,
    val title: String,
    val body: String,
    val ackRequired: Boolean,
    val purpose: String
)
internal data class ShippingApprovedNoticeV2(
    val pricingMode: String, val customerCommitment: String, val notice: ShippingPresentationNoticeV2
)
internal data class ShippingPresentationInputV2(
    /** Obtained from agreed server advertisement, never invented by the app. */
    val serverCapability: JsonElement?,
    /** Version actually requested for this successful preview. */
    val requestedCapability: JsonElement?,
    val preview: ShippingPresentationContextV2,
    val current: ShippingPresentationContextV2,
    val shipping: JsonArray,
    val selectedQuoteId: String,
    val nowMillis: Long,
    /** Exact locally reviewed immutable policy; none is included here. */
    val approvedNotice: ShippingApprovedNoticeV2?
)
internal enum class ShippingPresentationKindV2 { ESTIMATED, FIXED, FREE_GUARANTEED, PICKUP }
internal data class ShippingPresentationAmountsV2(
    val grossShipping: ShippingPresentationMoneyV2,
    val shippingDiscount: ShippingPresentationMoneyV2,
    val itemDiscount: ShippingPresentationMoneyV2,
    val customerShipping: ShippingPresentationMoneyV2,
    val payable: ShippingPresentationMoneyV2
)
internal data class ShippingQuotePresentationV2(
    val quoteId: String,
    val kind: ShippingPresentationKindV2,
    val shippingLabelFa: String,
    val customerExplanationFa: String,
    val amounts: ShippingPresentationAmountsV2,
    val notice: ShippingPresentationNoticeV2,
    /** This is not consent to a later fee or evidence of an actual acknowledgement. */
    val noticeAcknowledgementRequired: Boolean
)

private fun exactObject(raw: JsonElement?, required: Set<String>, optional: Set<String> = emptySet()): JsonObject? {
    val value = raw as? JsonObject ?: return null
    return value.takeIf { it.keys.containsAll(required) && it.keys.all { key -> key in required || key in optional } }
}

private val decimal = Regex("0|[1-9][0-9]{0,18}")
private val quoteCode = Regex("[A-Za-z0-9_-]{1,128}")
private val methodCode = Regex("[a-z][a-z0-9-]{0,63}")
private val policyCode = Regex("[A-Za-z0-9._:-]{1,100}")
private val hash = Regex("[0-9a-f]{64}")
private val destinationId = Regex("[A-Za-z0-9_-]{1,40}")
private val provinceCode = Regex("[A-Z0-9_-]{1,32}")
private val postalCode = Regex("[0-9]{10}")
private val mobileNumber = Regex("\\+989[0-9]{9}")
private val exactUtcDate = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z")

private fun canonicalText(raw: String?, maximum: Int, multiline: Boolean = false): Boolean =
    raw != null && raw.isNotEmpty() && raw.length <= maximum && raw == raw.trim() &&
        raw.all { char -> (char.code >= 32 && char.code != 127) || (multiline && char == '\n') }

private fun text(raw: JsonElement?, maximum: Int, multiline: Boolean = false): String? {
    val value = raw as? JsonPrimitive ?: return null
    return value.content.takeIf { value.isString && canonicalText(it, maximum, multiline) }
}

private fun positiveInt(raw: JsonElement?): Int? {
    val value = raw as? JsonPrimitive ?: return null
    if (value.isString || !Regex("[1-9][0-9]{0,9}").matches(value.content)) return null
    return value.content.toIntOrNull()?.takeIf { it > 0 }
}

private fun boolean(raw: JsonElement?): Boolean? {
    val value = raw as? JsonPrimitive ?: return null
    if (value.isString) return null
    return when (value.content) { "true" -> true; "false" -> false; else -> null }
}

private fun supportedCapability(raw: JsonElement?): Boolean {
    val value = exactObject(raw, setOf("quoteContractVersion", "noticeFormatVersion")) ?: return false
    return positiveInt(value["quoteContractVersion"]) == 2 && positiveInt(value["noticeFormatVersion"]) == 1
}

private fun ShippingPresentationMoneyV2.rial(): Long? =
    amount.takeIf { currency == "IRR" && decimal.matches(it) }?.toLongOrNull()

private fun money(raw: JsonElement?): ShippingPresentationMoneyV2? {
    val value = exactObject(raw, setOf("amount", "currency")) ?: return null
    val amount = text(value["amount"], 19) ?: return null
    val currency = text(value["currency"], 3) ?: return null
    return ShippingPresentationMoneyV2(amount, currency).takeIf { it.rial() != null }
}

private fun validAddress(raw: JsonObject): Boolean {
    val address = exactObject(raw, setOf("provinceCode", "city", "address", "postalCode", "recipient", "mobile", "destination"))
        ?: return false
    val destination = exactObject(address["destination"], setOf("version", "provinceId", "cityId")) ?: return false
    return text(address["provinceCode"], 32)?.let(provinceCode::matches) == true &&
        text(address["city"], 100) != null && text(address["address"], 500) != null &&
        text(address["recipient"], 120) != null &&
        text(address["postalCode"], 10)?.let { postalCode.matches(it) && it != "0000000000" } == true &&
        text(address["mobile"], 13)?.let(mobileNumber::matches) == true &&
        positiveInt(destination["version"]) != null &&
        text(destination["provinceId"], 40)?.let(destinationId::matches) == true &&
        text(destination["cityId"], 40)?.let(destinationId::matches) == true
}

private fun validCart(preview: ShippingPresentationCartV2, current: ShippingPresentationCartV2): Boolean =
    canonicalText(preview.id, 191) && preview.id == current.id &&
        preview.version > 0 && preview.version == current.version &&
        preview.subtotal.rial() != null && preview.subtotal == current.subtotal

private fun instantMillis(raw: JsonElement?): Long? {
    val input = text(raw, 24)?.takeIf(exactUtcDate::matches) ?: return null
    val format = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).apply {
        timeZone = TimeZone.getTimeZone("UTC")
        isLenient = false
    }
    val position = ParsePosition(0)
    val date = format.parse(input, position) ?: return null
    return date.time.takeIf { position.index == input.length && format.format(date) == input }
}

private fun notice(raw: JsonElement?): ShippingPresentationNoticeV2? {
    val value = exactObject(raw, setOf("policyRevision", "policySha256", "locale", "title", "body", "ackRequired", "purpose"))
        ?: return null
    return ShippingPresentationNoticeV2(
        text(value["policyRevision"], 100)?.takeIf(policyCode::matches) ?: return null,
        text(value["policySha256"], 64)?.takeIf(hash::matches) ?: return null,
        text(value["locale"], 5)?.takeIf { it == "fa-IR" } ?: return null,
        text(value["title"], 160) ?: return null,
        text(value["body"], 2000, multiline = true) ?: return null,
        boolean(value["ackRequired"]) ?: return null,
        text(value["purpose"], 17)?.takeIf { it == "QUOTE_NOTICE_ONLY" } ?: return null
    )
}

private data class ValidatedWireQuote(
    val id: String,
    val expiresAtMillis: Long,
    val mode: String,
    val commitment: String,
    val notice: ShippingPresentationNoticeV2,
    val amounts: ShippingPresentationAmountsV2
)

private fun exactAdd(left: Long, right: Long): Long? =
    if (left < 0 || right < 0 || left > Long.MAX_VALUE - right) null else left + right

/** Validates immutable server wire amounts; does not calculate substitute prices. */
private fun validateWireQuote(raw: JsonElement, cart: ShippingPresentationCartV2): ValidatedWireQuote? {
    val value = exactObject(raw, setOf(
        "quoteId", "method", "title", "amount", "promotionDiscount", "shippingDiscount",
        "policyRevision", "pricePolicyRevision", "cartVersion", "expiresAt", "contractVersion",
        "payableAmount", "itemDiscount", "netShippingAmount", "pricingMode", "customerCommitment", "notice"
    ), setOf("tradeItemDiscount")) ?: return null
    if (positiveInt(value["contractVersion"]) != 2 || positiveInt(value["cartVersion"]) != cart.version ||
        text(value["method"], 64)?.let(methodCode::matches) != true || text(value["title"], 160) == null ||
        text(value["policyRevision"], 100)?.let(policyCode::matches) != true ||
        text(value["pricePolicyRevision"], 100)?.let(policyCode::matches) != true) return null
    val id = text(value["quoteId"], 128)?.takeIf(quoteCode::matches) ?: return null
    val expiry = instantMillis(value["expiresAt"]) ?: return null
    val mode = text(value["pricingMode"], 9)?.takeIf { it in setOf("FIXED", "ESTIMATED", "PICKUP") } ?: return null
    val commitment = text(value["customerCommitment"], 15)?.takeIf {
        it in setOf("STANDARD", "FREE_GUARANTEED", "NO_SHIPMENT")
    } ?: return null
    val message = notice(value["notice"]) ?: return null

    val grossMoney = money(value["amount"]) ?: return null
    val promotionMoney = money(value["promotionDiscount"]) ?: return null
    val shippingMoney = money(value["shippingDiscount"]) ?: return null
    val itemMoney = money(value["itemDiscount"]) ?: return null
    val netMoney = money(value["netShippingAmount"]) ?: return null
    val payableMoney = money(value["payableAmount"]) ?: return null
    val trade = if ("tradeItemDiscount" in value) money(value["tradeItemDiscount"])?.rial() ?: return null else 0L
    val subtotal = cart.subtotal.rial() ?: return null
    val gross = grossMoney.rial() ?: return null
    val promotion = promotionMoney.rial() ?: return null
    val shipping = shippingMoney.rial() ?: return null
    val item = itemMoney.rial() ?: return null
    val net = netMoney.rial() ?: return null
    val payable = payableMoney.rial() ?: return null
    if (shipping > gross || item > subtotal || trade > item || promotion != exactAdd(item, shipping) ||
        net != gross - shipping || payable != exactAdd(subtotal - item, net)) return null

    // Pricing and customer commitment are separate axes. Never infer a policy from zero.
    if (mode == "ESTIMATED" && !message.ackRequired) return null
    if (mode == "PICKUP") {
        if (commitment != "NO_SHIPMENT" || gross != 0L || shipping != 0L) return null
    } else if (commitment == "NO_SHIPMENT" ||
        (commitment == "FREE_GUARANTEED" && net != 0L) ||
        (commitment == "STANDARD" && net <= 0L)) return null
    return ValidatedWireQuote(id, expiry, mode, commitment, message,
        ShippingPresentationAmountsV2(grossMoney, shippingMoney, itemMoney, netMoney, payableMoney))
}

private fun labels(kind: ShippingPresentationKindV2): Pair<String, String> = when (kind) {
    ShippingPresentationKindV2.ESTIMATED ->
        "برآورد هزینه ارسال" to "این مبلغ برآورد است؛ تأیید اطلاعیه به‌معنای پذیرش یا پرداخت هزینه اضافی نیست."
    ShippingPresentationKindV2.FIXED ->
        "تعرفه ثابت ارسال در برآورد معتبر" to "تعرفه ثابت این برآورد را تا پایان اعتبار آن بررسی کنید."
    ShippingPresentationKindV2.FREE_GUARANTEED ->
        "ارسال رایگان تضمین‌شده برای مشتری" to "سهم مشتری از هزینه ارسال این برآورد صفر است."
    ShippingPresentationKindV2.PICKUP ->
        "تحویل حضوری؛ بدون ارسال" to "هزینه ارسال برای تحویل حضوری دریافت نمی‌شود."
}

/** Fail-closed UI-only guard. No network, price computation, ACK submission or automatic updates. */
internal fun presentShippingQuoteV2(input: ShippingPresentationInputV2): ShippingQuotePresentationV2? {
    if (!supportedCapability(input.serverCapability) || !supportedCapability(input.requestedCapability) ||
        !validCart(input.preview.cart, input.current.cart) || input.nowMillis <= 0L ||
        !validAddress(input.preview.normalizedAddress) || !validAddress(input.current.normalizedAddress) ||
        input.preview.normalizedAddress != input.current.normalizedAddress || input.shipping.isEmpty()) return null
    val seen = HashSet<String>()
    var selected: ValidatedWireQuote? = null
    for (candidate in input.shipping) {
        val quote = validateWireQuote(candidate, input.preview.cart) ?: return null
        if (!seen.add(quote.id)) return null
        if (input.selectedQuoteId == quote.id) selected = quote
    }
    val quote = selected ?: return null
    val approved = input.approvedNotice ?: return null
    if (quote.expiresAtMillis <= input.nowMillis ||
        approved.pricingMode != quote.mode || approved.customerCommitment != quote.commitment ||
        approved.notice != quote.notice) return null
    val kind = when {
        quote.commitment == "FREE_GUARANTEED" -> ShippingPresentationKindV2.FREE_GUARANTEED
        quote.mode == "PICKUP" -> ShippingPresentationKindV2.PICKUP
        quote.mode == "ESTIMATED" -> ShippingPresentationKindV2.ESTIMATED
        else -> ShippingPresentationKindV2.FIXED
    }
    val (label, customerExplanation) = labels(kind)
    return ShippingQuotePresentationV2(quote.id, kind, label, customerExplanation,
        quote.amounts, quote.notice, quote.notice.ackRequired)
}

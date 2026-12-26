package com.agon.app.data.remote

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.*
import org.junit.Test

class ShippingQuoteV2PresentationTest {
    private fun objectJson(value: String) = Json.parseToJsonElement(value) as JsonObject
    private fun money(amount: String) = ShippingPresentationMoneyV2(amount, "IRR")
    private fun moneyJson(amount: String) = JsonObject(mapOf("amount" to JsonPrimitive(amount), "currency" to JsonPrimitive("IRR")))
    private val capability = objectJson("""{"quoteContractVersion":2,"noticeFormatVersion":1}""")
    private val address = objectJson("""{"provinceCode":"P","city":"نمونه","address":"نشانی آزمایشی","postalCode":"1234567890","recipient":"نمونه","mobile":"+989121234567","destination":{"version":1,"provinceId":"p","cityId":"c"}}""")
    private val cart = ShippingPresentationCartV2("cart-a", 4, money("1000"))
    private val context = ShippingPresentationContextV2(cart, address)
    private val expiry = 1767225600000L
    private val notice = ShippingPresentationNoticeV2("fixture-only", "a".repeat(64), "fa-IR",
        "اطلاعیه آزمایشی", "متن آزمایشی و غیرعملیاتی", true, "QUOTE_NOTICE_ONLY")
    private val noticeJson = JsonObject(mapOf(
        "policyRevision" to JsonPrimitive(notice.policyRevision), "policySha256" to JsonPrimitive(notice.policySha256),
        "locale" to JsonPrimitive(notice.locale), "title" to JsonPrimitive(notice.title),
        "body" to JsonPrimitive(notice.body), "ackRequired" to JsonPrimitive(true), "purpose" to JsonPrimitive(notice.purpose)
    ))
    private val quote = objectJson("""{"quoteId":"q","method":"post","title":"نمونه آزمایشی","amount":{"amount":"200","currency":"IRR"},"promotionDiscount":{"amount":"150","currency":"IRR"},"shippingDiscount":{"amount":"50","currency":"IRR"},"netShippingAmount":{"amount":"150","currency":"IRR"},"itemDiscount":{"amount":"100","currency":"IRR"},"payableAmount":{"amount":"1050","currency":"IRR"},"policyRevision":"test-method","pricePolicyRevision":"test-price","cartVersion":4,"expiresAt":"2026-01-01T00:00:00.000Z","contractVersion":2,"pricingMode":"ESTIMATED","customerCommitment":"STANDARD"}""")
        .with("notice", noticeJson)
    private fun JsonObject.with(key: String, value: JsonElement) = JsonObject(this + (key to value))
    private fun input(q: JsonObject = quote, approved: ShippingApprovedNoticeV2? =
        ShippingApprovedNoticeV2("ESTIMATED", "STANDARD", notice)) =
        ShippingPresentationInputV2(capability, capability, context, context, JsonArray(listOf(q)), "q", expiry - 1, approved)

    @Test fun requiresCapabilityExactAmountsAndReviewedCopy() {
        val original = input()
        val presentation = requireNotNull(presentShippingQuoteV2(original))
        assertEquals(ShippingPresentationKindV2.ESTIMATED, presentation.kind)
        assertEquals(ShippingPresentationAmountsV2(money("200"), money("50"), money("100"), money("150"), money("1050")), presentation.amounts)
        assertTrue(presentation.noticeAcknowledgementRequired)
        assertTrue(presentation.customerExplanationFa.contains("به‌معنای پذیرش یا پرداخت هزینه اضافی نیست"))
        for (bad in listOf(null, JsonObject(emptyMap()), capability.with("quoteContractVersion", JsonPrimitive(1)),
            capability.with("noticeFormatVersion", JsonPrimitive("1")), capability.with("extra", JsonPrimitive(true)))) {
            assertNull(presentShippingQuoteV2(original.copy(serverCapability = bad)))
            assertNull(presentShippingQuoteV2(original.copy(requestedCapability = bad)))
        }
        assertNull(presentShippingQuoteV2(original.copy(approvedNotice = null)))
        assertNull(presentShippingQuoteV2(original.copy(approvedNotice =
            ShippingApprovedNoticeV2("ESTIMATED", "STANDARD", notice.copy(body = "دیگر")))))
        assertNull(presentShippingQuoteV2(original.copy(approvedNotice =
            ShippingApprovedNoticeV2("ESTIMATED", "STANDARD", notice.copy(policySha256 = "b".repeat(64))))))
    }

    @Test fun rejectsUnknownDuplicateMalformedAndLegacyQuotes() {
        val original = input()
        for (bad in listOf(JsonArray(emptyList()), JsonArray(listOf(quote, quote)), JsonArray(listOf(quote, JsonObject(emptyMap()))),
            JsonArray(listOf(quote.with("amount", moneyJson("201")))), JsonArray(listOf(quote.with("amount", moneyJson("0200")))),
            JsonArray(listOf(quote.with("payableAmount", moneyJson("1000")))), JsonArray(listOf(quote.with("contractVersion", JsonPrimitive(1)))),
            JsonArray(listOf(quote.with("notice", noticeJson.with("ackRequired", JsonPrimitive(false))))),
            JsonArray(listOf(quote.with("netShippingAmount", moneyJson("0")))),
            JsonArray(listOf(quote.with("expiresAt", JsonPrimitive("2026-01-01T00:00:00Z")))))) {
            assertNull(presentShippingQuoteV2(original.copy(shipping = bad)))
        }
        assertNull(presentShippingQuoteV2(original.copy(selectedQuoteId = "other")))
    }

    @Test fun verifiesCurrentCartAddressAndExpiry() {
        val original = input()
        for (changed in listOf(cart.copy(id = "cart-b"), cart.copy(id = null), cart.copy(version = 5), cart.copy(subtotal = money("999")))) {
            assertNull(presentShippingQuoteV2(original.copy(current = context.copy(cart = changed))))
        }
        val destination = address["destination"] as JsonObject
        for (changed in listOf(address.with("recipient", JsonPrimitive("دیگر")),
            address.with("mobile", JsonPrimitive("+989111234567")), address.with("postalCode", JsonPrimitive("1234567891")),
            address.with("city", JsonPrimitive("شهر دیگر")), address.with("address", JsonPrimitive("نشانی جدید")),
            address.with("destination", destination.with("version", JsonPrimitive(2))),
            address.with("destination", destination.with("cityId", JsonPrimitive("other"))))) {
            assertNull(presentShippingQuoteV2(original.copy(current = context.copy(normalizedAddress = changed))))
        }
        assertNull(presentShippingQuoteV2(original.copy(nowMillis = expiry)))
        assertNull(presentShippingQuoteV2(original.copy(nowMillis = 0L)))
    }

    @Test fun distinguishesFixedFreePickupAndDoesNotInferZeroPolicy() {
        val fixed = quote.with("pricingMode", JsonPrimitive("FIXED"))
            .with("notice", noticeJson.with("ackRequired", JsonPrimitive(false)))
        assertEquals(ShippingPresentationKindV2.FIXED,
            presentShippingQuoteV2(input(fixed, ShippingApprovedNoticeV2("FIXED", "STANDARD", notice.copy(ackRequired = false))))?.kind)
        val free = quote.with("customerCommitment", JsonPrimitive("FREE_GUARANTEED"))
            .with("shippingDiscount", moneyJson("200")).with("promotionDiscount", moneyJson("300"))
            .with("netShippingAmount", moneyJson("0")).with("payableAmount", moneyJson("900"))
        val presentation = presentShippingQuoteV2(input(free, ShippingApprovedNoticeV2("ESTIMATED", "FREE_GUARANTEED", notice)))
        assertEquals(ShippingPresentationKindV2.FREE_GUARANTEED, presentation?.kind)
        assertEquals(money("0"), presentation?.amounts?.customerShipping)
        assertNull(presentShippingQuoteV2(input(free.with("customerCommitment", JsonPrimitive("STANDARD")))))
        val pickup = quote.with("pricingMode", JsonPrimitive("PICKUP")).with("customerCommitment", JsonPrimitive("NO_SHIPMENT"))
            .with("amount", moneyJson("0")).with("shippingDiscount", moneyJson("0")).with("promotionDiscount", moneyJson("100"))
            .with("netShippingAmount", moneyJson("0")).with("payableAmount", moneyJson("900"))
            .with("notice", noticeJson.with("ackRequired", JsonPrimitive(false)))
        assertEquals(ShippingPresentationKindV2.PICKUP,
            presentShippingQuoteV2(input(pickup, ShippingApprovedNoticeV2("PICKUP", "NO_SHIPMENT", notice.copy(ackRequired = false))))?.kind)
        assertNull(presentShippingQuoteV2(input(pickup.with("pricingMode", JsonPrimitive("FIXED")),
            ShippingApprovedNoticeV2("FIXED", "NO_SHIPMENT", notice.copy(ackRequired = false)))))
    }
}

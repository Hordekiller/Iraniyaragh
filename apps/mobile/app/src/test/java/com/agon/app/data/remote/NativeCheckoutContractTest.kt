package com.agon.app.data.remote

import org.junit.Assert.*
import org.junit.Test

class NativeCheckoutContractTest {
    private val region = CheckoutGeography(3, listOf(DeliveryProvince("p", "استان", "P", listOf(DeliveryCity("c", "شهر")))))
    private val address = requireNotNull(region.deliveryAddress("p", "c", "اصلی", "۱۲۳۴۵-۶۷۸۹۰", "نمونه", "۰۹۱۲۱۲۳۴۵۶۷"))
    private val input = NativeCheckoutInput(address, "q", "ANDROID_APP")
    private fun amount(value: Long) = MoneyDto(value.toString(), "IRR")
    private val shipping = NativeShippingQuote("q", "پست", amount(120), amount(220), amount(120), 4, "expires")
    private val cart = NativeCart("a", 4, listOf(NativeCartLine("black", 2, "پایه", "B", amount(650), amount(1300), 2)),
        NativeCartQuote(amount(1300), amount(1300)))
    private val preview = NativeCheckoutPreview(cart, listOf(shipping))

    @Test fun androidSalesSourceIsAlwaysPresentInTheActualRequestJson() {
        val raw = NetworkModule.json.encodeToString(NativeCheckoutInput.serializer(), input)
        assertTrue(raw.contains("\"salesSource\":\"ANDROID_APP\""))
        assertTrue(raw.contains("\"shippingQuoteId\":\"q\""))
        assertFalse(raw.contains("total"))
        assertEquals("1234567890", address.postalCode)
        assertEquals("+989121234567", address.mobile)
        assertNull(region.deliveryAddress("p", "another", "اصلی", "۱۲۳۴۵۶۷۸۹۰", "نام", "۰۹۱۲۱۲۳۴۵۶۷"))
    }

    @Test fun quoteDiscountIncludesShippingOnceAndMustBeUniquelyBoundToCurrentCart() {
        assertEquals(1200L, preview.totalFor(shipping)?.nonnegativeRial())
        assertNull(preview.totalFor(shipping.copy(amount = amount(2))))
        assertNull(preview.copy(shipping = listOf(shipping, shipping.copy(amount = amount(123)))).totalFor(shipping))
        assertNull(preview.copy(cart = cart.copy(version = 5)).totalFor(shipping))
        assertNull(preview.copy(cart = cart.copy(lines = cart.lines + cart.lines)).totalFor(shipping))
        assertNull(preview.copy(cart = cart.copy(lines = listOf(cart.lines.single().copy(available = 1)))).totalFor(shipping))
        assertNull(preview.copy(cart = cart.copy(quote = cart.quote.copy(subtotal = amount(Long.MAX_VALUE)))).totalFor(shipping))
        assertNull(MoneyDto("+10","IRR").nonnegativeRial())
        assertNull(MoneyDto("100","USD").nonnegativeRial())
    }

    @Test fun loyaltyOptionsRespectTheApiTierRangeEvenWhenThePayableBalances() {
        // A monetary cap can make different tiers yield the same discount.
        val option = NativeRedemptionOption(1, "10", 1, "10", "1190", "a".repeat(64))
        assertTrue(option.matchesPayable(1200))
        assertTrue(option.copy(percent = 10).matchesPayable(1200))
        assertFalse(option.copy(percent = 0).matchesPayable(1200))
        assertFalse(option.copy(percent = 11).matchesPayable(1200))
        assertFalse(option.copy(percent = 100).matchesPayable(1200))
    }

    @Test fun loyaltySelectionKeepsTheExactServerKeyAndPayableInTheRetryJournal() {
        val option = NativeRedemptionOption(5, "10", 1, "50", "1150", "a".repeat(64))
        assertTrue(option.matchesPayable(1200))
        assertFalse(option.copy(payableIrr = "1151").matchesPayable(1200))
        assertFalse(option.copy(discountIrr = "1200", payableIrr = "0").matchesPayable(1200))
        assertFalse(option.copy(key = "guess").matchesPayable(1200))
        val attempt = NativeCheckoutAttempt("retry", input.copy(redemptionKey = option.key), "expiry", mapOf("black" to 2), 1150)
        val wire = NetworkModule.json.encodeToString(NativeCheckoutInput.serializer(), attempt.input)
        assertTrue(wire.contains(option.key))
        assertFalse(wire.contains("1150"))
        val saved = NetworkModule.json.encodeToString(NativeCheckoutAttempt.serializer(), attempt)
        assertEquals(attempt, NetworkModule.json.decodeFromString(NativeCheckoutAttempt.serializer(), saved))
        val legacy = NetworkModule.json.encodeToString(NativeCheckoutInput.serializer(), input)
        assertFalse(legacy.contains("redemptionKey"))
    }

    @Test fun serverShippingDiscountMustBePartOfTheQuotedTotalDiscount() {
        val inconsistent = shipping.copy(shippingDiscount = amount(121))
        assertNull(preview.copy(shipping = listOf(inconsistent)).totalFor(inconsistent))
        val incomplete = shipping.copy(promotionDiscount = null, shippingDiscount = amount(1))
        assertNull(preview.copy(shipping = listOf(incomplete)).totalFor(incomplete))
    }

    @Test fun quoteAvailabilityRejectsExpiredInvalidAndChangedCartIdentity() {
        val valid = shipping.copy(expiresAt = "2026-01-01T00:00:00.000Z")
        val current = preview.copy(shipping = listOf(valid))
        val expiry = 1767225600000L
        assertTrue(current.isQuoteCurrent(valid, cart, expiry - 1))
        assertFalse(current.isQuoteCurrent(valid, cart, expiry))
        assertFalse(current.isQuoteCurrent(valid, cart, expiry + 1))
        assertFalse(current.isQuoteCurrent(valid, cart.copy(version = cart.version + 1), expiry - 1))
        assertFalse(current.isQuoteCurrent(valid, null, expiry - 1))
        assertFalse(current.isQuoteCurrent(valid, cart.copy(id = "another"), expiry - 1))
        assertFalse(current.isQuoteCurrent(valid, cart.copy(id = null), expiry - 1))
        assertFalse(current.copy(cart = cart.copy(id = null)).isQuoteCurrent(valid, cart.copy(id = null), expiry - 1))
        assertFalse(current.copy(cart = cart.copy(id = "")).isQuoteCurrent(valid, cart.copy(id = ""), expiry - 1))
        assertFalse(current.isQuoteCurrent(valid.copy(cartVersion = 3), cart, expiry - 1))
        assertFalse(current.isQuoteCurrent(valid.copy(expiresAt = "invalid"), cart, expiry - 1))
        assertFalse(current.isQuoteCurrent(valid.copy(expiresAt = valid.expiresAt + "bad"), cart, expiry - 1))
        assertEquals(1L, current.nextExpiryCheckMillis(cart, expiry - 1))
        assertEquals(30_000L, current.nextExpiryCheckMillis(cart, expiry - 60_000))
        assertNull(current.nextExpiryCheckMillis(cart, expiry))
        assertNull(current.nextExpiryCheckMillis(cart.copy(version = cart.version + 1), expiry - 1))
        assertNull(preview.nextExpiryCheckMillis(cart, expiry - 1))
        assertNull(current.nextExpiryCheckMillis(cart.copy(id = "another"), expiry - 1))
        assertNull(current.copy(cart = cart.copy(id = null)).nextExpiryCheckMillis(cart.copy(id = null), expiry - 1))
    }

    @Test fun checkoutCannotSilentlySwapAColorOrAmount() {
        val attempt = NativeCheckoutAttempt("key", input, "exp", mapOf("black" to 2), 1200)
        val item = PurchaseLineDto("black","B","پایه","مشکی",2,amount(650),amount(1300))
        val created = NativeCreatedOrder("order1","N","PENDING_PAYMENT",amount(1200),listOf(item))
        assertTrue(created.matchesRequested(attempt))
        assertFalse(created.copy(items = listOf(item.copy(variantId = "white"))).matchesRequested(attempt))
        assertFalse(created.copy(items = listOf(item.copy(quantity = 1))).matchesRequested(attempt))
        assertFalse(created.copy(total = amount(1210)).matchesRequested(attempt))
    }

    @Test fun returnIsOnlyAnOpaqueNavigationHint() {
        val url = "https://iraniyaragh.com/app/payment-return?order=abc-123"
        assertEquals("abc-123", paymentReturnOrderId(url))
        listOf(url + "&status=PAID", url + "&order=abc-123", url + "#x", url + "%2F", url.replace("https:", "http:"),
            url.replace("com/", "com.example/"),url.replace("com/", "com:443/"),url.replace("com/", "com@other/"),
            url.replace("abc-123", "")).forEach { assertNull(paymentReturnOrderId(it)) }
    }

    @Test fun browserToolbarHasASeparateExactReturnUriForEachOwnedOrder() {
        val first = requireNotNull(paymentReturnHref("order-001"))
        val second = requireNotNull(paymentReturnHref("order-002"))
        assertNotEquals(first, second)
        assertEquals("https://iraniyaragh.com/app/payment-return?order=order-001", first)
        assertEquals("order-001", paymentReturnOrderId(first))
        assertEquals("order-002", paymentReturnOrderId(second))
        for (invalid in listOf("", "order-001&Status=OK", "a#PAID", "a/b", "a%2fb", "https://payment.zarinpal.com",
                "x".repeat(129))) assertNull(paymentReturnHref(invalid))
        assertNull(paymentReturnOrderId(second + "&order=order-001"))
        assertNull(paymentReturnOrderId(second + "&Status=OK"))
    }

    @Test fun onlyAnExactHttpsAuthorityAndAMatchingServerTotalCanOpenAProductionBrowser() {
        val url = "https://payment.zarinpal.com/pg/StartPay/A123"
        val gateway = NativePaymentSession("p1","PENDING","zarinpal",amount(1200),"A123",url)
        assertEquals(url, gateway.safeGatewayUrl(1200,true))
        assertNull(gateway.safeGatewayUrl(1201,true))
        assertNull(gateway.safeGatewayUrl(1200,false))
        assertNull(gateway.copy(status = "PAID").safeGatewayUrl(1200,true))
        listOf(url + "?x=y", url + "#x", url + "2", url.replace("payment","sandbox"), url.replace("com/", "com@other/"),
            url.replace("https:", "http:"), url.replace("com/","com:443/")).forEach {
            assertNull(gateway.copy(redirectUrl = it).safeGatewayUrl(1200, true))
        }
    }

    @Test fun repeatedPaymentRequestsKeepTheKeyUntilANewFailedAttemptIsConfirmed() {
        val first = requireNotNull(choosePaymentKey(null,null,0) { "a" })
        assertSame(first, choosePaymentKey(first,"PENDING",1))
        assertSame(first, choosePaymentKey(first,"FAILED",0))
        val afterFailure = requireNotNull(choosePaymentKey(first,"FAILED",1) { "b" })
        assertEquals("b",afterFailure.key)
        assertSame(afterFailure, choosePaymentKey(afterFailure,"FAILED",1))
    }

    @Test fun anExistingPendingPaymentCannotGenerateAReplacementKey() {
        val existing = JournaledPayment("previous", attemptCount = 1, retryOfFailed = true)
        val noNewKey: () -> String = { error("must not mint a different key") }
        assertNull(choosePaymentKey(null, "PENDING", 2, noNewKey))
        assertNull(choosePaymentKey(existing, "PENDING", 1, noNewKey))
        assertSame(existing, choosePaymentKey(existing, "PENDING", 2, noNewKey))
        assertNull(choosePaymentKey(existing, "PAID", 2, noNewKey))
        assertNull(choosePaymentKey(existing, null, 2, noNewKey))
    }

    @Test fun onlyAuthoritativeFlatDestinationAndQuoteRejectionsUnlockCheckout() {
        fun error(code: String, status: Int) = """{"code":"$code","statusCode":$status,"requestId":"x","message":"test"}"""
        assertEquals(CheckoutRejection.RESELECT_DESTINATION, checkoutRejection(error("SHIPPING_QUOTE_CHANGED", 409), 409))
        assertEquals(CheckoutRejection.RESELECT_DESTINATION, checkoutRejection(error("SHIPPING_UNAVAILABLE", 409), 409))
        assertEquals(CheckoutRejection.REVIEW_QUOTE, checkoutRejection(error("QUOTE_CHANGED", 409), 409))
        assertEquals(CheckoutRejection.REVIEW_QUOTE, checkoutRejection(error("VALIDATION_ERROR", 400), 400))
        assertNull(checkoutRejection(error("SHIPPING_QUOTE_CHANGED", 409), 500))
        assertNull(checkoutRejection(error("SHIPPING_QUOTE_CHANGED", 409), 400))
        listOf("CONFLICT", "IDEMPOTENCY_CONFLICT", "SHIPPING_QUOTE_EXPIRED").forEach {
            assertNull(checkoutRejection(error(it, 409), 409))
        }
        assertNull(checkoutRejection("""{"error":{"code":"SHIPPING_QUOTE_CHANGED"},"statusCode":409}""", 409))
    }

    @Test fun quoteAndOrderShareExactlyTheSelectedDestinationWithoutGuessingSavedCity() {
        val sameNames = CheckoutGeography(9, listOf(
            DeliveryProvince("p1", "استان یک", "P1", listOf(DeliveryCity("c1", "شهر"), DeliveryCity("c2", "شهر", "بخش دوم"))),
            DeliveryProvince("p2", "استان دو", "P2", listOf(DeliveryCity("c3", "شهر"))),
        ))
        assertNull(sameNames.savedDestination("P1", "شهر"))
        assertNull(sameNames.savedDestination("P2", "شهر ناشناس"))
        assertEquals(CheckoutDestination(9, "p2", "c3"), sameNames.savedDestination("P2", "شهر"))
        assertEquals("شهر، شهرستان بخش دوم", sameNames.provinces[0].cities[1].selectionLabel())
        assertNull(sameNames.deliveryAddress("p2", "c2", "اصلی", "۱۲۳۴۵۶۷۸۹۰", "نمونه", "۰۹۱۲۱۲۳۴۵۶۷"))
        val chosen = requireNotNull(sameNames.deliveryAddress("p1", "c2", "اصلی", "۱۲۳۴۵۶۷۸۹۰", "نمونه", "۰۹۱۲۱۲۳۴۵۶۷"))
        assertEquals(CheckoutDestination(9, "p1", "c2"), chosen.destination)
        val preview = NativeCheckoutPreviewInput(chosen)
        val create = NativeCheckoutInput(chosen, "estimate", "ANDROID_APP")
        assertEquals(preview.address, create.address)
        assertTrue(NetworkModule.json.encodeToString(NativeCheckoutInput.serializer(), create)
            .contains(""""destination":{"version":9,"provinceId":"p1","cityId":"c2"}"""))
    }
}

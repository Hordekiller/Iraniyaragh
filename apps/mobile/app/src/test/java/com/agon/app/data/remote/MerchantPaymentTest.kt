package com.agon.app.data.remote

import java.net.URI
import org.junit.Assert.*
import org.junit.Test

class MerchantPaymentTest {
    private val issued = NativePaymentSession(
        "payment-1", "PENDING", "zarinpal", MoneyDto("12000", "IRR"), "A-123",
        "https://payment.zarinpal.com/pg/StartPay/A-123",
    )

    @Test fun sameOrderForBothBrowserActionsWithoutLeakingAuthorityOnReturn() {
        for (id in listOf("ordinary_01", "door-02", "x".repeat(128))) {
            val payment = requireNotNull(MerchantPayment.from(id, issued, 12000))
            val start = URI(payment.startHref)
            assertEquals("https://iraniyaragh.com/app/payment-start", payment.startHref.substringBefore('#'))
            assertEquals("$id.A-123", start.rawFragment)
            assertNull(start.rawQuery)
            assertNull(paymentReturnOrderId(payment.startHref))
            assertEquals("https://iraniyaragh.com/app/payment-return?order=$id", payment.returnHref)
            assertEquals(id, paymentReturnOrderId(payment.returnHref))
            assertFalse(payment.toString().contains(issued.authority))
            assertNull(paymentReturnOrderId(payment.returnHref + "&Status=OK"))
        }
    }

    @Test fun rejectsSubstitutedOriginsAmountsStatusesAndDelimiterInjection() {
        for (value in listOf("", "..", "a.b", "id#x", "a/b", "a%2Fb", "a?x", "a&b", "a b", "a\n", "a".repeat(129))) {
            assertNull(MerchantPayment.from(value, issued, 12000))
            assertNull(MerchantPayment.from("order", issued.copy(authority = value,
                redirectUrl = issued.redirectUrl.replace("A-123", value)), 12000))
        }
        val url = issued.redirectUrl
        for (bad in listOf(
            issued.copy(authority = "A_123", redirectUrl = url.replace("A-123", "A_123")),
            issued.copy(provider = "other"), issued.copy(status = "PAID"),
            issued.copy(amount = MoneyDto("12000", "IRT")), issued.copy(paymentId = "../p"),
            issued.copy(redirectUrl = url.replace("payment.", "sandbox.")),
            issued.copy(redirectUrl = url.replace(".com/", ".com.evil.test/")),
            issued.copy(redirectUrl = url + "?return=elsewhere"),
            issued.copy(redirectUrl = url + "#other"), issued.copy(authority = "B-123"),
        )) assertNull(MerchantPayment.from("order", bad, 12000))
        assertNull(MerchantPayment.from("order", issued, 12001))
        assertNull(MerchantPayment.from("order", issued, 0))
    }
}

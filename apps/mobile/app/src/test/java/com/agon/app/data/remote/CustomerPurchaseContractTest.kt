package com.agon.app.data.remote

import com.agon.app.data.OrderStatus
import java.security.MessageDigest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.Assert.assertNull
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST

class CustomerPurchaseContractTest {
    private val subtotal = MoneyDto("170010", "IRR")
    private val total = MoneyDto("170013", "IRR")
    private val order = PurchaseDto(id = "order-abc", number = "IY-431", status = "PENDING_PAYMENT",
        payment = PurchaseStatusDto("PENDING"), itemCount = 4, totals = PurchaseTotalsDto(subtotal,
            MoneyDto("0", "IRR"), MoneyDto("3", "IRR"), total),
        createdAt = "2026-12-17T06:00:00.000Z",
        items = listOf(PurchaseLineDto("leg-black", "LEG-B", "پایه تخم مرغی", "مشکی", 4,
            MoneyDto("42502", "IRR"), subtotal)))

    @Test fun keepsServerVariantLinePriceAndOrderTotalWithoutTreatingPendingAsPaid() {
        val mapped = order.toCustomerOrder("order-abc")
        assertEquals(OrderStatus.PENDING_VERIFICATION, mapped.status)
        assertEquals("در انتظار پرداخت", mapped.paymentMethodFa)
        assertEquals("پایه تخم مرغی", mapped.items.single().titleFa)
        assertEquals("leg-black", mapped.items.single().productId)
        assertEquals("مشکی", mapped.items.single().variantFa)
        assertEquals("LEG-B", mapped.items.single().sku)
        assertEquals("۱۷٬۰۰۱ تومان", mapped.items.single().exactLinePriceFa)
        assertEquals("۱۷۰٬۰۱۳ ریال", mapped.exactTotalFa)
        assertEquals("۳ ریال", mapped.exactShippingFa)
        assertEquals(4, mapped.actualItemCount)
    }

    @Test fun rejectsAnotherOrderOrSummaryAtDetailPath() {
        assertThrows(IllegalArgumentException::class.java) { order.toCustomerOrder("other") }
        assertThrows(IllegalArgumentException::class.java) { order.copy(items = null).toCustomerOrder("order-abc") }
        assertEquals(4, order.copy(items = null).toCustomerOrder().actualItemCount)
        assertNotEquals(OrderStatus.PAID, order.copy(status = "UNKNOWN").toCustomerOrder().status)
        assertEquals("دریافت نشد", MoneyDto("123", "USD").purchaseLabel())
    }

    @Test fun returnIsAnAuthorizedReadAndAnUnsettledServerRecordDoesNotBecomePaid() {
        val returned = requireNotNull(paymentReturnOrderId(paymentReturnHref(order.id)))
        val request = CustomerPurchaseApi::class.java.declaredMethods.single { it.name == "order" }
        assertEquals("orders/{id}", request.getAnnotation(GET::class.java)?.value)
        val authorization = request.parameterAnnotations.flatten().filterIsInstance<Header>().single()
        assertEquals("Authorization", authorization.value)
        assertNull(request.getAnnotation(POST::class.java))

        assertEquals(OrderStatus.PENDING_VERIFICATION, order.toCustomerOrder(returned).status)
        val failed = order.copy(payment = PurchaseStatusDto("FAILED", 1)).toCustomerOrder(returned)
        assertEquals(OrderStatus.PENDING_VERIFICATION, failed.status)
        assertEquals("FAILED", failed.lastPaymentState)
        assertEquals(OrderStatus.CANCELLED, order.copy(status = "CANCELLED").toCustomerOrder(returned).status)
        assertEquals(OrderStatus.PAID,
            order.copy(status = "PAID", payment = PurchaseStatusDto("PAID", 1)).toCustomerOrder(returned).status)
        assertThrows(IllegalArgumentException::class.java) {
            order.toCustomerOrder(requireNotNull(paymentReturnOrderId(paymentReturnHref("other-order"))))
        }
    }

    @Test fun displaysDispatchFactsBeforeATrackingCodeExistsWithoutInventingOne() {
        val pending = order.copy(fulfillmentStatus = "SHIPPED",
            pendingTrackingShipment = PendingTrackingShipmentDto("shipment", "post", "2026-12-17T06:00:00.000Z"))
            .toCustomerOrder(order.id)
        assertEquals(OrderStatus.SHIPPED, pending.status)
        assertEquals(true, pending.trackingPending)
        assertNull(pending.trackingCode)
        assertEquals("post", pending.shipmentCarrier)
        val tracked = order.copy(shipment = PurchaseShipmentDto("TRACK-1", "post")).toCustomerOrder()
        assertEquals(false, tracked.trackingPending)
        assertEquals("TRACK-1", tracked.trackingCode)
    }

    @Test fun checksPdfTypeHashAndExactByteCountBeforeSave() {
        val bytes = "%PDF-exact-test-data\n".encodeToByteArray()
        val sha = sha256(bytes)
        assertEquals(bytes.toList(), verifiedInvoicePdf(bytes.inputStream(), bytes.size, sha).toList())
        assertThrows(IllegalArgumentException::class.java) { verifiedInvoicePdf(bytes.inputStream(), bytes.size, "0".repeat(64)) }
        assertThrows(IllegalArgumentException::class.java) { verifiedInvoicePdf(bytes.inputStream(), bytes.size + 1, sha) }
        assertThrows(IllegalArgumentException::class.java) { verifiedInvoicePdf(bytes.inputStream(), bytes.size - 1, sha) }
        assertThrows(IllegalArgumentException::class.java) { verifiedInvoicePdf(bytes.inputStream(), INVOICE_PDF_LIMIT + 1, sha) }
        val wrongType = "<html>not a PDF</html>".encodeToByteArray()
        assertThrows(IllegalArgumentException::class.java) { verifiedInvoicePdf(wrongType.inputStream(), wrongType.size, sha256(wrongType)) }
    }

    private fun sha256(bytes: ByteArray) = MessageDigest.getInstance("SHA-256").digest(bytes)
        .joinToString("") { "%02x".format(it.toInt() and 0xff) }
}

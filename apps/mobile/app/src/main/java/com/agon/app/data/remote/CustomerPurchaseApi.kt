package com.agon.app.data.remote

import com.agon.app.data.Order
import com.agon.app.data.OrderItemLine
import com.agon.app.data.OrderStatus
import com.agon.app.data.formatToman
import com.agon.app.data.toPersianDigits
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlinx.serialization.Serializable
import okhttp3.ResponseBody
import retrofit2.Response
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Streaming
import retrofit2.http.Header
import retrofit2.http.Path
import retrofit2.http.Query

interface CustomerPurchaseApi {
    @GET("orders")
    suspend fun orders(@Header("Authorization") bearer: String, @Query("page") page: Int,
        @Query("perPage") perPage: Int = 25): Envelope<OrdersPage>

    @GET("orders/{id}")
    suspend fun order(@Header("Authorization") bearer: String, @Path("id") id: String): Envelope<OrderResource>

    @GET("customers/me/invoices")
    suspend fun invoices(@Header("Authorization") bearer: String, @Query("offset") offset: Int,
        @Query("limit") limit: Int = 25, @Query("orderId") orderId: String? = null): Envelope<InvoicesPage>

    @POST("customers/me/invoices/{id}/pdf")
    suspend fun requestInvoicePdf(@Header("Authorization") bearer: String, @Path("id") id: String,
        @Header("Idempotency-Key") key: String): Envelope<InvoicePdfResource>

    @GET("customers/me/invoices/{id}/pdf")
    suspend fun invoicePdfStatus(@Header("Authorization") bearer: String, @Path("id") id: String): Envelope<InvoicePdfResource>

    @Streaming
    @GET("customers/me/invoices/{id}/pdf/artifact")
    suspend fun invoicePdfArtifact(@Header("Authorization") bearer: String, @Path("id") id: String): Response<ResponseBody>
}

@Serializable data class OrdersPage(val items: List<PurchaseDto>, val meta: PurchasePageMeta)
@Serializable data class PurchasePageMeta(val page: Int, val pages: Int, val total: Int)
@Serializable data class OrderResource(val order: PurchaseDto)
@Serializable data class PurchaseStatusDto(val latestStatus: String? = null, val attemptCount: Int = 0)
@Serializable data class PurchaseTotalsDto(val subtotal: MoneyDto, val discount: MoneyDto, val shipping: MoneyDto, val total: MoneyDto)
@Serializable data class PurchaseLineDto(val variantId: String, val sku: String, val productTitle: String,
    val variantTitle: String? = null, val quantity: Int, val unitPrice: MoneyDto, val lineTotal: MoneyDto)
@Serializable data class PurchaseAddressDto(val city: String, val address: String)
@Serializable data class PurchaseShippingDto(val title: String)
@Serializable data class PurchaseShipmentDto(val trackingCode: String? = null,
    val carrier: String? = null, val dispatchedAt: String? = null)
@Serializable data class PendingTrackingShipmentDto(val id: String,
    val carrier: String? = null, val dispatchedAt: String? = null)
@Serializable data class PurchaseTimelineDto(val domain: String, val to: String, val createdAt: String)
@Serializable data class PurchaseTruncationDto(val items: Boolean, val timeline: Boolean)
@Serializable data class PurchaseDto(
    val id: String, val number: String, val status: String, val payment: PurchaseStatusDto,
    val fulfillmentStatus: String? = null, val itemCount: Int, val totals: PurchaseTotalsDto,
    val createdAt: String, val address: PurchaseAddressDto? = null, val shippingMethod: PurchaseShippingDto? = null,
    val items: List<PurchaseLineDto>? = null, val shipment: PurchaseShipmentDto? = null,
    val pendingTrackingShipment: PendingTrackingShipmentDto? = null,
    val timeline: List<PurchaseTimelineDto>? = null, val truncation: PurchaseTruncationDto? = null,
)

@Serializable data class InvoiceSummaryDto(val id: String, val number: String, val orderId: String, val issuedAt: String, val total: MoneyDto)
@Serializable data class InvoicesPage(val items: List<InvoiceSummaryDto>, val count: Int, val offset: Int, val limit: Int)

@Serializable data class InvoicePdfResource(val pdf: InvoicePdfDto)
@Serializable data class InvoicePdfDto(val documentId: String, val status: String,
    val sha256: String? = null, val byteCount: Int? = null)

internal const val INVOICE_PDF_LIMIT = 8 * 1024 * 1024

/** Validate the documented server integrity metadata before any download or external handoff. */
internal fun verifiedInvoicePdf(input: InputStream, expectedCount: Int, expectedSha256: String): ByteArray {
    require(expectedCount in 5..INVOICE_PDF_LIMIT && Regex("[0-9a-f]{64}").matches(expectedSha256))
    val out = ByteArrayOutputStream(expectedCount)
    val hash = MessageDigest.getInstance("SHA-256")
    val chunk = ByteArray(8 * 1024)
    var count = 0
    while (true) {
        val read = input.read(chunk)
        if (read < 0) break
        count += read
        require(count <= expectedCount)
        hash.update(chunk, 0, read)
        out.write(chunk, 0, read)
    }
    val bytes = out.toByteArray()
    require(count == expectedCount && bytes.copyOfRange(0, 5).contentEquals("%PDF-".encodeToByteArray()))
    val actual = hash.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
    require(actual == expectedSha256)
    return bytes
}

internal fun MoneyDto.purchaseLabel(): String {
    val rial = amount?.toLongOrNull()
    if (currency != "IRR" || rial == null || rial < 0) return "دریافت نشد"
    if (rial % 10L == 0L) return formatToman(rial / 10L)
    return "${NumberFormat.getIntegerInstance(Locale.US).format(rial).replace(',', '٬').toPersianDigits()} ریال"
}

internal fun String.purchaseDate(): String =
    runCatching {
        val date = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.ROOT).apply { isLenient = false }.parse(this)
        SimpleDateFormat("yyyy/MM/dd HH:mm", Locale.ROOT).apply {
            timeZone = TimeZone.getTimeZone("Asia/Tehran")
        }.format(checkNotNull(date)).toPersianDigits()
    }.getOrDefault("دریافت نشد")

internal fun purchasePaymentLabel(status: String?): String = when (status) {
    "PENDING" -> "در انتظار پرداخت"
    "PAID" -> "پرداخت تأیید شده"
    "FAILED" -> "پرداخت ناموفق"
    "CANCELLED" -> "پرداخت لغو شده"
    "REFUNDED" -> "مبلغ بازپرداخت شده"
    "PARTIALLY_REFUNDED" -> "بخشی از مبلغ بازپرداخت شده"
    else -> "وضعیت پرداخت ثبت نشده"
}

private fun PurchaseDto.purchaseStatus(): OrderStatus = when {
    status == "RETURNED" || fulfillmentStatus == "RETURNED" -> OrderStatus.RETURNED
    status == "CANCELLED" || fulfillmentStatus == "CANCELLED" -> OrderStatus.CANCELLED
    fulfillmentStatus == "DELIVERED" -> OrderStatus.DELIVERED
    fulfillmentStatus == "SHIPPED" -> OrderStatus.SHIPPED
    fulfillmentStatus in setOf("PROCESSING", "READY_TO_SHIP") -> OrderStatus.PROCESSING
    status == "CREDIT_APPROVED" -> OrderStatus.CREDIT_APPROVED
    status == "PAID" -> OrderStatus.PAID
    status == "DRAFT" -> OrderStatus.DRAFT
    status == "PENDING_PAYMENT" -> OrderStatus.PENDING_VERIFICATION
    else -> OrderStatus.UNKNOWN
}

private fun PurchaseTimelineDto.label(): String? = when (domain) {
    "PAYMENT" -> to.takeIf { it in setOf("PENDING", "PAID", "FAILED", "CANCELLED", "REFUNDED", "PARTIALLY_REFUNDED") }
        ?.let(::purchasePaymentLabel)
    "FULFILLMENT" -> when (to) {
        "PROCESSING" -> "در حال آماده‌سازی"
        "READY_TO_SHIP" -> "آماده ارسال"
        "SHIPPED" -> "ارسال شده"
        "DELIVERED" -> "تحویل داده شده"
        "RETURNED" -> "مرجوع شده"
        "CANCELLED" -> "لغو ارسال"
        else -> null
    }
    "ORDER" -> when (to) {
        "DRAFT" -> "سفارش ایجاد شد"
        "PENDING_PAYMENT" -> "در انتظار پرداخت"
        "CREDIT_APPROVED" -> "خرید اعتباری تأیید شد"
        "CANCELLED" -> "سفارش لغو شد"
        "RETURNED" -> "سفارش مرجوع شد"
        else -> null
    }
    else -> null
}

internal fun PurchaseDto.toCustomerOrder(expectedId: String? = null): Order {
    require(id.isNotBlank() && number.isNotBlank() && itemCount >= 0)
    if (expectedId != null) require(id == expectedId && items != null)
    return Order(
        id = id, orderNumber = number, dateFa = createdAt.purchaseDate(), status = purchaseStatus(),
        items = items.orEmpty().map { line ->
            require(line.quantity > 0)
            OrderItemLine(line.variantId, line.productTitle, line.variantTitle.orEmpty(), line.quantity, 0, 0,
                exactLinePriceFa = line.lineTotal.purchaseLabel(), sku = line.sku)
        },
        subtotalToman = 0, discountToman = 0, shippingToman = 0, creditUsedToman = 0, totalPaidToman = 0,
        paymentMethodFa = purchasePaymentLabel(payment.latestStatus),
        trackingCode = shipment?.trackingCode?.takeIf(String::isNotBlank),
        trackingPending = shipment == null && pendingTrackingShipment != null,
        shipmentCarrier = (shipment?.carrier ?: pendingTrackingShipment?.carrier)?.takeIf(String::isNotBlank),
        shipmentDispatchedFa = (shipment?.dispatchedAt ?: pendingTrackingShipment?.dispatchedAt)?.purchaseDate(),
        addressSummaryFa = address?.let { listOf(it.city, it.address).filter(String::isNotBlank).joinToString("، ") }.orEmpty(),
        shippingMethodFa = shippingMethod?.title.orEmpty(),
        timelineSteps = timeline.orEmpty().mapNotNull { event ->
            event.label()?.let { "${event.createdAt.purchaseDate()} · $it" to true }
        },
        actualItemCount = itemCount, exactTotalFa = totals.total.purchaseLabel(),
        exactSubtotalFa = totals.subtotal.purchaseLabel(), exactDiscountFa = totals.discount.purchaseLabel(),
        exactShippingFa = totals.shipping.purchaseLabel(), itemsTruncated = truncation?.items == true,
        orderState = status, lastPaymentState = payment.latestStatus, paymentAttemptCount = payment.attemptCount,
        payableRial = totals.total.nonnegativeRial(),
    )
}

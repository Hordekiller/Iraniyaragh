package com.agon.app.data.remote

import com.agon.app.data.toAsciiDigits
import java.net.URI
import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Locale
import kotlinx.serialization.Serializable
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path
import retrofit2.http.Query

internal const val NATIVE_LINE_LIMIT = 999_999
internal val NATIVE_ORDER_ID = Regex("[A-Za-z0-9_-]{1,128}")

interface NativeCheckoutApi {
    @GET("cart")
    suspend fun cart(@Header("Authorization") bearer: String): Envelope<NativeCartData>

    @POST("cart/lines")
    suspend fun add(@Header("Authorization") bearer: String, @Header("Idempotency-Key") key: String,
        @Body line: CartLineInput): Envelope<NativeCartData>

    @PUT("cart/lines/{variant}")
    suspend fun set(@Header("Authorization") bearer: String, @Header("Idempotency-Key") key: String,
        @Path("variant") variant: String, @Body line: CartLineInput): Envelope<NativeCartData>

    @DELETE("cart/lines/{variant}")
    suspend fun remove(@Header("Authorization") bearer: String, @Header("Idempotency-Key") key: String,
        @Path("variant") variant: String): Envelope<NativeCartData>

    @PUT("cart/coupon")
    suspend fun applyCoupon(@Header("Authorization") bearer: String, @Body input: NativeCouponInput): Envelope<NativeCartData>

    @DELETE("cart/coupon")
    suspend fun removeCoupon(@Header("Authorization") bearer: String): Envelope<NativeCartData>

    @GET("loyalty/me/redemption")
    suspend fun redemption(@Header("Authorization") bearer: String, @Query("quoteId") quoteId: String): Envelope<NativeRedemptionOptions>

    @GET("checkout/destinations")
    suspend fun destinations(): Envelope<CheckoutGeography>

    @POST("checkout/preview")
    suspend fun preview(@Header("Authorization") bearer: String,
        @Body input: NativeCheckoutPreviewInput): Envelope<NativeCheckoutPreview>

    @POST("checkout")
    suspend fun checkout(@Header("Authorization") bearer: String, @Header("Idempotency-Key") key: String,
        @Body input: NativeCheckoutInput): Envelope<NativeCheckoutResult>

    @POST("orders/{id}/pay")
    suspend fun pay(@Header("Authorization") bearer: String, @Header("Idempotency-Key") key: String,
        @Path("id") id: String): Envelope<NativePaymentResult>
}

@Serializable data class CartLineInput(val variantId: String, val quantity: Int) {
    init { require(variantId.length in 1..191 && variantId.all { it.isLetterOrDigit() && it.code < 128 || it in "_-" } &&
        quantity in 1..NATIVE_LINE_LIMIT) }
}
@Serializable data class NativeCartData(val cart: NativeCart)
@Serializable data class NativeCart(val id: String? = null, val version: Int, val lines: List<NativeCartLine>,
    val quote: NativeCartQuote, val promotion: NativeCartPromotion? = null)
@Serializable data class NativeCartLine(val variantId: String, val quantity: Int, val title: String, val sku: String,
    val unitPrice: MoneyDto, val lineTotal: MoneyDto, val available: Int)
@Serializable data class NativeCartQuote(val subtotal: MoneyDto, val total: MoneyDto)
@Serializable data class NativeCouponInput(val code: String)
@Serializable data class NativeCouponError(val code: String)
@Serializable data class NativeCartPromotion(val itemDiscount: MoneyDto, val payable: MoneyDto,
    val couponCode: String? = null, val couponError: NativeCouponError? = null)
@Serializable data class NativeRedemptionOptions(val options: List<NativeRedemptionOption>)
@Serializable data class NativeRedemptionOption(val percent: Int, val points: String, val version: Int,
    val discountIrr: String, val payableIrr: String, val key: String)

internal data class QuotedRedemptions(val quoteId: String, val options: List<NativeRedemptionOption>)

private val redemptionKeyPattern = Regex("[a-f0-9]{64}")

internal fun NativeRedemptionOption.matchesPayable(beforePoints: Long): Boolean {
    val discount = MoneyDto(discountIrr, "IRR").nonnegativeRial() ?: return false
    val payable = MoneyDto(payableIrr, "IRR").nonnegativeRial() ?: return false
    return percent in 1..100 && version > 0 && MoneyDto(points, "IRR").nonnegativeRial()?.let { it > 0 } == true &&
        redemptionKeyPattern.matches(key) && discount in 1 until beforePoints && payable == beforePoints - discount
}
@Serializable data class DeliveryCity(val id: String, val name: String, val county: String? = null) {
    internal fun selectionLabel(): String = county?.takeIf { it.isNotBlank() }?.let { "$name، شهرستان $it" } ?: name
}
@Serializable data class DeliveryProvince(val id: String, val name: String, val code: String, val cities: List<DeliveryCity>)
@Serializable data class CheckoutGeography(val version: Int, val provinces: List<DeliveryProvince>)
@Serializable data class CheckoutDestination(val version: Int, val provinceId: String, val cityId: String)
@Serializable data class DeliveryAddress(val provinceCode: String, val city: String, val address: String, val postalCode: String,
    val recipient: String, val mobile: String, val destination: CheckoutDestination)
@Serializable data class NativeCheckoutPreviewInput(val address: DeliveryAddress)
@Serializable data class NativeCheckoutInput(val address: DeliveryAddress, val shippingQuoteId: String,
    val salesSource: String, val redemptionKey: String? = null) {
    init {
        require(salesSource == "ANDROID_APP" && shippingQuoteId.isNotBlank())
        require(redemptionKey == null || redemptionKeyPattern.matches(redemptionKey))
    }
}
@Serializable data class NativeShippingQuote(val quoteId: String, val title: String, val amount: MoneyDto,
    val promotionDiscount: MoneyDto? = null, val shippingDiscount: MoneyDto? = null, val cartVersion: Int, val expiresAt: String)
@Serializable data class NativeCheckoutPreview(val cart: NativeCart, val shipping: List<NativeShippingQuote>)
@Serializable data class NativeCheckoutResult(val order: NativeCreatedOrder)
@Serializable data class NativeCreatedOrder(val id: String, val number: String, val status: String,
    val total: MoneyDto, val items: List<PurchaseLineDto>)
@Serializable data class NativePaymentResult(val payment: NativePaymentSession)
@Serializable data class NativePaymentSession(val paymentId: String, val status: String, val provider: String,
    val amount: MoneyDto, val authority: String, val redirectUrl: String)
@Serializable data class NativeCheckoutAttempt(val key: String, val input: NativeCheckoutInput, val expiresAt: String,
    val lines: Map<String, Int>, val totalRial: Long)

private val deliveryId = Regex("[A-Za-z0-9_-]{1,40}")

/** Legacy address records have only code and city name, not IDs. Never guess when a name is ambiguous. */
internal fun CheckoutGeography.savedDestination(provinceCode: String, cityName: String): CheckoutDestination? {
    if (version < 1) return null
    val province = provinces.singleOrNull { it.code == provinceCode } ?: return null
    val city = province.cities.singleOrNull { it.name == cityName } ?: return null
    if (!deliveryId.matches(province.id) || !deliveryId.matches(city.id)) return null
    return CheckoutDestination(version, province.id, city.id)
}

internal fun CheckoutGeography.deliveryAddress(provinceId: String, cityId: String, address: String,
    postalCode: String, recipient: String, mobile: String): DeliveryAddress? {
    val province = provinces.singleOrNull { it.id == provinceId } ?: return null
    val city = province.cities.singleOrNull { it.id == cityId } ?: return null
    val postal = postalCode.toAsciiDigits().filterNot { it == '-' || it.isWhitespace() }
    val validatedMobile = normalizeCustomerMobile(mobile) ?: return null
    if (version < 1 || !deliveryId.matches(province.id) || !deliveryId.matches(city.id) ||
        !Regex("[A-Z0-9_-]{1,32}").matches(province.code) || city.name.length !in 1..100 ||
        address.trim().length !in 1..500 || recipient.trim().length !in 1..120 ||
        !Regex("(?!0000000000)[0-9]{10}").matches(postal)) return null
    return DeliveryAddress(province.code, city.name, address.trim(), postal, recipient.trim(), validatedMobile,
        CheckoutDestination(version, province.id, city.id))
}

internal fun MoneyDto.nonnegativeRial(): Long? = amount?.takeIf { currency == "IRR" && it.length in 1..19 && it.all { c -> c in '0'..'9' } }?.toLongOrNull()

internal fun NativeShippingQuote.expiryMillis(): Long? {
    val position = ParsePosition(0)
    val expires = runCatching { SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", Locale.ROOT).apply { isLenient = false }
        .parse(expiresAt, position) }.getOrNull() ?: return null
    return expires.time.takeIf { position.index == expiresAt.length }
}

internal fun NativeCheckoutPreview.isQuoteCurrent(quote: NativeShippingQuote, serverCart: NativeCart?, nowMillis: Long): Boolean =
    serverCart != null && !cart.id.isNullOrBlank() && serverCart.id == cart.id &&
        serverCart.version == cart.version && quote.cartVersion == cart.version &&
        quote.expiryMillis()?.let { it > nowMillis } == true

// Recheck only during a live preview; never request new quotes automatically.
internal fun NativeCheckoutPreview.nextExpiryCheckMillis(serverCart: NativeCart?, nowMillis: Long): Long? =
    shipping.asSequence().filter { isQuoteCurrent(it, serverCart, nowMillis) }
        .mapNotNull { it.expiryMillis() }.minOrNull()?.let { (it - nowMillis).coerceIn(1L, 30_000L) }

internal fun NativeCheckoutPreview.totalFor(quote: NativeShippingQuote): MoneyDto? {
    if (quote.cartVersion != cart.version || quote.quoteId.isBlank() || shipping.singleOrNull { it.quoteId == quote.quoteId } != quote ||
        cart.lines.isEmpty() || cart.lines.any { it.quantity !in 1..NATIVE_LINE_LIMIT || it.quantity > it.available } ||
        cart.lines.map { it.variantId }.distinct().size != cart.lines.size) return null
    val items = cart.quote.subtotal.nonnegativeRial() ?: return null
    val shippingCost = quote.amount.nonnegativeRial() ?: return null
    val discount = quote.promotionDiscount?.let { it.nonnegativeRial() ?: return null } ?: 0L
    val shippingDiscount = quote.shippingDiscount?.let { it.nonnegativeRial() ?: return null } ?: 0L
    val sum = runCatching { Math.addExact(items, shippingCost) }.getOrNull() ?: return null
    if (discount > sum || shippingDiscount > minOf(discount, shippingCost)) return null
    return MoneyDto((sum - discount).toString(), "IRR")
}

internal fun NativeCreatedOrder.matchesRequested(attempt: NativeCheckoutAttempt): Boolean =
    NATIVE_ORDER_ID.matches(id) && number.isNotBlank() && status == "PENDING_PAYMENT" &&
        total.nonnegativeRial() == attempt.totalRial && items.size == attempt.lines.size &&
        items.all { attempt.lines[it.variantId] == it.quantity } &&
        items.map { it.variantId }.distinct().size == items.size

internal fun NativePaymentSession.safeGatewayUrl(expectedTotalRial: Long, production: Boolean): String? {
    val target = runCatching { URI(redirectUrl) }.getOrNull() ?: return null
    val expectedHost = if (production) "payment.zarinpal.com" else "sandbox.zarinpal.com"
    if (expectedTotalRial <= 0 || !NATIVE_ORDER_ID.matches(paymentId) || provider != "zarinpal" || status != "PENDING" || amount.nonnegativeRial() != expectedTotalRial ||
        !Regex("[A-Za-z0-9-]{1,128}").matches(authority) || target.scheme != "https" ||
        target.rawAuthority != expectedHost || target.rawPath != "/pg/StartPay/$authority" ||
        target.rawFragment != null || target.rawQuery != null) return null
    return target.toASCIIString()
}

private const val PAYMENT_RETURN_HOST = "iraniyaragh.com"
private const val PAYMENT_RETURN_PATH = "/app/payment-return"

/**
 * Construct both destinations from the same authenticated order. The provider URL
 * is evidence to check, never a browser destination. Keep the authority out of the
 * initial HTTP request and out of the return URI. Do not log the start URI.
 */
internal class MerchantPayment private constructor(val orderId: String, val startHref: String, val returnHref: String) {
    companion object {
        fun from(orderId: String, session: NativePaymentSession, expectedTotalRial: Long): MerchantPayment? {
            val back = paymentReturnHref(orderId) ?: return null
            if (session.safeGatewayUrl(expectedTotalRial, production = true) == null) return null
            return MerchantPayment(orderId, "https://$PAYMENT_RETURN_HOST/app/payment-start#$orderId.${session.authority}", back)
        }
    }
}

/** For the app-controlled browser action, use the known order ID, never the current web URL. */
internal fun paymentReturnHref(orderId: String): String? =
    orderId.takeIf(NATIVE_ORDER_ID::matches)?.let { "https://$PAYMENT_RETURN_HOST$PAYMENT_RETURN_PATH?order=$it" }

/** A deep link is only a navigation hint; the authenticated Orders endpoint determines status. */
internal fun paymentReturnOrderId(raw: String?): String? {
    val uri = raw?.let { runCatching { URI(it) }.getOrNull() } ?: return null
    if (uri.scheme != "https" || uri.rawAuthority != PAYMENT_RETURN_HOST ||
        uri.rawPath != PAYMENT_RETURN_PATH || uri.rawFragment != null) return null
    return uri.rawQuery?.let { Regex("order=([A-Za-z0-9_-]{1,128})").matchEntire(it)?.groupValues?.get(1) }
}

@Serializable private data class CheckoutApiFailure(val code: String, val statusCode: Int)

internal enum class CheckoutRejection { REVIEW_QUOTE, RESELECT_DESTINATION }

/** Only matching, documented transaction rejections can release the exact retry journal. */
internal fun checkoutRejection(raw: String, httpStatus: Int): CheckoutRejection? {
    if (raw.length !in 1..16_384 || httpStatus !in setOf(400, 404, 409, 422)) return null
    val failure = runCatching { NetworkModule.json.decodeFromString<CheckoutApiFailure>(raw) }.getOrNull() ?: return null
    if (failure.statusCode != httpStatus) return null
    return when (httpStatus) {
        400 -> CheckoutRejection.REVIEW_QUOTE.takeIf { failure.code in setOf("INVALID_REQUEST", "VALIDATION_ERROR") }
        404 -> CheckoutRejection.REVIEW_QUOTE.takeIf { failure.code == "SKU_NOT_FOUND" }
        409 -> when (failure.code) {
            "SHIPPING_QUOTE_CHANGED", "SHIPPING_UNAVAILABLE" -> CheckoutRejection.RESELECT_DESTINATION
            "CART_EMPTY", "QUOTE_CHANGED", "INSUFFICIENT_STOCK" -> CheckoutRejection.REVIEW_QUOTE
            else -> null
        }
        422 -> CheckoutRejection.REVIEW_QUOTE.takeIf { failure.code == "INVALID_REQUEST" }
        else -> null
    }
}

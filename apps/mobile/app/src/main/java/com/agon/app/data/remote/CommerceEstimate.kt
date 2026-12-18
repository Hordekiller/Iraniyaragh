package com.agon.app.data.remote

import kotlinx.serialization.Serializable
import retrofit2.http.Body
import retrofit2.http.Header
import retrofit2.http.POST

interface CommerceEstimateApi {
    @POST("commerce/estimate")
    suspend fun guest(@Body request: EstimateRequest): Envelope<EstimateResponse>

    @POST("commerce/estimate/customer")
    suspend fun buyer(@Header("Authorization") bearer: String, @Body request: EstimateRequest): Envelope<EstimateResponse>
}

@Serializable data class EstimateRequest(val basket: EstimateBasket)
@Serializable data class EstimateBasket(val lines: List<CartLineInput>)
@Serializable data class EstimateResponse(val lines: List<EstimatedLine>)
@Serializable data class EstimatedLine(val variantId: String, val quantity: Int, val publicUnitPrice: MoneyDto,
    val current: QuantityPricing? = null, val tiers: List<QuantityPricing>)
@Serializable data class QuantityPricing(val quantity: Int, val lineTotal: MoneyDto,
    val unitPrice: MoneyDto? = null, val tierSaving: MoneyDto, val tradeSaving: MoneyDto, val trade: Boolean)

// Only show exact prices for the same variant + quantity. When no integer unit price
// is available, show the authoritative line total, never a rounded quotient.
internal fun EstimateResponse.matched(input: CartLineInput): EstimatedLine? {
    val line = lines.singleOrNull() ?: return null
    if (line.variantId != input.variantId || line.quantity != input.quantity ||
        line.publicUnitPrice.nonnegativeRial() == null || line.current?.quantity?.let { it != input.quantity } == true ||
        line.tiers.map { it.quantity }.distinct().size != line.tiers.size) return null
    for (point in line.tiers + listOfNotNull(line.current)) {
        if (point.quantity !in 1..NATIVE_LINE_LIMIT || point.tradeSaving.nonnegativeRial() == null ||
            point.tierSaving.nonnegativeRial() == null) return null
        val total = point.lineTotal.nonnegativeRial() ?: return null
        if (point.unitPrice != null && (total % point.quantity != 0L ||
                point.unitPrice.nonnegativeRial() != total / point.quantity)) return null
    }
    return line
}

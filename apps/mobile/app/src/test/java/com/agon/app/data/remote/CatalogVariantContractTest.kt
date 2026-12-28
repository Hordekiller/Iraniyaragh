package com.agon.app.data.remote

import com.agon.app.data.CartItem
import com.agon.app.data.StockStatus
import com.agon.app.data.TechnicalSpec
import com.agon.app.data.variantForSelection
import kotlinx.serialization.json.Json
import org.junit.Assert.*
import org.junit.Test

class CatalogVariantContractTest {
    private fun color(label: String) = AttributeValueDto(
        attributeName = "رنگ", optionLabel = label, isVariantAxis = true,
    )
    private val white = VariantDto(
        id = "white", sku = "TEST-WHITE", title = "سفید", salePrice = MoneyDto("120000", "IRR"),
        previousPrice = MoneyDto("150000", "IRR"), attributeValues = listOf(color("سفید")),
    )
    private val black = VariantDto(
        id = "black", sku = "TEST-BLACK", title = "مشکی", salePrice = MoneyDto("180000", "IRR"),
        attributeValues = listOf(color("مشکی")),
    )
    private val surfaceStock = mapOf("white" to "IN_STOCK", "black" to "IN_STOCK")

    @Test fun discountUsesSelectedSkuAndNeverClaimsAnUnavailablePriceOrOverstatesSavings() {
        val detail = ProductDetailDto(id = "product", variants = listOf(white, black))
            .toProduct(null, null, surfaceStock)
        assertEquals(20, detail.variantForSelection("white").discountPercent)
        assertEquals(0, detail.variantForSelection("black").discountPercent)
        assertEquals(0, detail.variantForSelection("missing").discountPercent)
        val first = detail.variantForSelection("white")
        assertEquals(0, first.copy(priceAvailable = false).discountPercent)
        assertEquals(0, first.copy(priceToman = 0L).discountPercent)
        assertEquals(24, first.copy(priceToman = 751L, previousPriceToman = 1000L).discountPercent)
        assertEquals(0, first.copy(priceToman = 995L, previousPriceToman = 1000L).discountPercent)
        assertEquals(99, first.copy(priceToman = 1L, previousPriceToman = Long.MAX_VALUE).discountPercent)
        val cardWithoutPrice = ProductListItemDto(id = "product", previousPrice = white.previousPrice)
            .toProduct(null, null)
        assertFalse(cardWithoutPrice.isSpecialOffer)
        assertEquals(0, cardWithoutPrice.discountPercent)
        assertNull(cardWithoutPrice.defaultVariant.previousPriceToman)
        val smallDiscount = ProductListItemDto(
            id = "small-discount", startingPrice = MoneyDto("9950", "IRR"),
            previousPrice = MoneyDto("10000", "IRR"),
        ).toProduct(null, null)
        assertTrue(smallDiscount.isSpecialOffer)
        assertEquals(0, smallDiscount.discountPercent)
    }

    @Test fun refreshKeepsSelectedVariantIdentityAndItsOwnPrice() {
        val initial = ProductDetailDto(id = "product", variants = listOf(white, black),
            startingPrice = white.salePrice).toProduct(null, null, surfaceStock)
        val selected = initial.variantForSelection("black")
        assertEquals("black", selected.id)
        assertEquals(18000L, selected.priceToman)
        assertEquals("TEST-BLACK", selected.sku)
        assertEquals("مشکی", selected.labelFa)
        assertEquals("مشکی", selected.colorNameFa)
        assertEquals(listOf(TechnicalSpec("رنگ", "مشکی")), selected.technicalSpecs)
        assertNull(selected.previousPriceToman)
        assertNull(selected.stockQty)
        assertEquals(15000L, initial.variantForSelection("white").previousPriceToman)
        val cart = CartItem(id = "line", product = initial, variant = selected, quantity = 2)
        assertEquals("black", cart.variant.id)
        assertEquals("TEST-BLACK", cart.variant.sku)
        assertEquals(36000L, cart.lineTotalToman)
        assertTrue(selected.canAddToCart)
        val refreshed = ProductDetailDto(id = "product", variants = listOf(white, black.copy(
            salePrice = MoneyDto("200000", "IRR")))).toProduct(null, null, surfaceStock)
        assertEquals(20000L, refreshed.variantForSelection("black").priceToman)
        val gone = ProductDetailDto(id = "product", variants = listOf(white)).toProduct(null, null, surfaceStock)
        val stale = gone.variantForSelection("black")
        assertFalse(stale.canAddToCart)
        assertNotEquals("white", stale.id)
        assertNull(stale.sku)
        assertNull(stale.stockQty)
        assertTrue(stale.colorNameFa.isEmpty())
        assertTrue(stale.sizeSpec.isEmpty())
        assertTrue(stale.technicalSpecs.isEmpty())
        assertFalse(stale.priceAvailable)
    }

    @Test fun missingSelectedPriceNeverBorrowsStartingPriceAndMissingStockNeverBorrowsAggregate() {
        val product = ProductDetailDto(id = "product", startingPrice = white.salePrice, stockStatus = "IN_STOCK",
            variants = listOf(white, black.copy(salePrice = null))).toProduct(null, null, mapOf("white" to "LOW_STOCK"))
        val selected = product.variantForSelection("black")
        assertFalse(selected.priceAvailable)
        assertFalse(selected.canAddToCart)
        assertEquals(StockStatus.UNKNOWN, selected.availabilityStatus)
        assertTrue(product.variantForSelection("white").canAddToCart)
        assertNull(product.variantForSelection("white").stockQty)
    }

    @Test fun cardSummaryDoesNotInventAPurchasableVariantAndMoneyDoesNotRoundSilently() {
        val card = ProductListItemDto(id = "product", stockStatus = "IN_STOCK",
            startingPrice = white.salePrice).toProduct(null, null)
        assertTrue(card.priceAvailable)
        assertEquals(12000L, card.minPrice)
        assertFalse(card.defaultVariant.canAddToCart)
        assertNull(card.defaultVariant.stockQty)
        assertNull(MoneyDto("120001", "IRR").toToman())
        assertNull(MoneyDto("120000", "USD").toToman())
    }

    @Test fun publicWireRowCarriesExactSelectedSizeColorSkuAndVerifiedPreviousPrice() {
        val dto = Json { ignoreUnknownKeys = true }.decodeFromString<ProductDetailData>(
            """
            {"product":{"id":"fixture-pdp","name":"پایه آزمایشی","slug":"fixture-pdp",
              "stockStatus":"IN_STOCK", "startingPrice":{"amount":"120000","currency":"IRR"},
              "variants":[
                {"id":"v-white","sku":"MODEL-W","title":"مدل سفید","isActive":true,
                 "salePrice":{"amount":"120000","currency":"IRR"},
                 "previousPrice":{"amount":"140000","currency":"IRR"},
                 "attributeValues":[{"attributeCode":"color","attributeName":"رنگ","optionCode":"white","optionLabel":"سفید","isVariantAxis":true}]},
                {"id":"v-black","sku":"MODEL-B","title":"مدل مشکی","isActive":true,
                 "salePrice":{"amount":"180000","currency":"IRR"},
                 "attributeValues":[
                  {"attributeCode":"color","attributeName":"رنگ","optionCode":"black","optionLabel":"مشکی","isVariantAxis":true},
                  {"attributeCode":"height","attributeName":"ارتفاع","optionCode":"ten","optionLabel":"۱۰ سانت","isVariantAxis":true}
                 ]}
              ]
            }}
            """.trimIndent(),
        ).product
        val stock = Json { ignoreUnknownKeys = true }.decodeFromString<AvailabilityResponse>(
            """{"items":[{"variantId":"v-white","status":"IN_STOCK"},{"variantId":"v-black","status":"LOW_STOCK"}]}""",
        ).items.associate { it.variantId to it.status }
        val pdp = dto.toProduct(null, null, stock)
        assertEquals("MODEL-W", pdp.variantForSelection(null).sku)
        val chosen = pdp.variantForSelection("v-black")
        assertEquals("MODEL-B", chosen.sku)
        assertEquals("مدل مشکی", chosen.labelFa)
        assertEquals("مشکی", chosen.colorNameFa)
        assertEquals("۱۰ سانت", chosen.sizeSpec)
        assertEquals(18000L, chosen.priceToman)
        assertNull(chosen.previousPriceToman)
        assertEquals("موجود", chosen.availabilityStatus.labelFa)
        assertNull(chosen.stockQty)
        assertTrue(chosen.canAddToCart)
        assertEquals(14000L, pdp.variantForSelection("v-white").previousPriceToman)
    }

    @Test fun unavailableVariantIsInspectableButCannotBecomeAnotherSkuOrAPurchase() {
        val pdp = ProductDetailDto(id = "product", variants = listOf(white, black))
            .toProduct(null, null, mapOf("white" to "IN_STOCK", "black" to "OUT_OF_STOCK"))
        val selected = pdp.variantForSelection("black")
        assertEquals("black", selected.id)
        assertEquals("TEST-BLACK", selected.sku)
        assertEquals(18000L, selected.priceToman)
        assertEquals("ناموجود", selected.availabilityStatus.labelFa)
        assertFalse(selected.canAddToCart)
        assertNull(selected.stockQty)

        val missing = ProductDetailDto(id = "product", stockStatus = "IN_STOCK",
            variants = listOf(black.copy(isActive = false))).toProduct(null, null, surfaceStock)
            .variantForSelection(null)
        assertNull(missing.sku)
        assertEquals(StockStatus.UNKNOWN, missing.availabilityStatus)
        assertFalse(missing.canAddToCart)
    }
}

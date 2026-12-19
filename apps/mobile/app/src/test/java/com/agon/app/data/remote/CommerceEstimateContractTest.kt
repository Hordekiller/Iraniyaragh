package com.agon.app.data.remote

import org.junit.Assert.*
import org.junit.Test

class CommerceEstimateContractTest {
    private val ask = CartLineInput("black", 10)
    private fun money(v: Long) = MoneyDto(v.toString(), "IRR")
    private val point = QuantityPricing(10, money(9900),money(990),money(100),money(0),false)
    private val line = EstimatedLine("black",10,money(1000),point,listOf(point))
    private fun match(item: EstimatedLine) = EstimateResponse(listOf(item)).matched(ask)

    @Test fun noSubstitutionOrStaleQuantity() {
        assertEquals(line,match(line))
        assertNull(match(line.copy(variantId = "white")))
        assertNull(match(line.copy(quantity = 1)))
        assertNull(match(line.copy(current = point.copy(quantity = 2))))
        assertNull(match(line.copy(tiers = listOf(point, point))))
    }

    @Test fun authoritativeTotalsNeverBecomeRoundedUnitPrices() {
        assertNull(match(line.copy(current = point.copy(lineTotal = money(9901)))))
        assertNull(match(line.copy(current = point.copy(unitPrice = money(1200)))))
        val exact = point.copy(lineTotal = money(9901),unitPrice = null)
        assertEquals(exact, match(line.copy(current = exact))?.current)
        assertEquals(emptyList<QuantityPricing>(),match(line.copy(current = null, tiers = emptyList()))?.tiers)
    }
}

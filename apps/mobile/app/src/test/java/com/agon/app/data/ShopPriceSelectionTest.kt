package com.agon.app.data

import org.junit.Assert.*
import org.junit.Test

class ShopPriceSelectionTest {
    @Test fun unboundedSelectionUsesCurrentCatalogMaximumWithoutFiltering() {
        val selection = ShopPriceSelection()
        assertEquals(75_000_000L, selection.sliderCeiling(75_000_000L))
        assertEquals(75_000_000f, selection.sliderRange(75_000_000L).endInclusive, 0f)
        assertTrue(selection.matches(75_000_000L, true))
        assertTrue(selection.matches(0L, false))
        assertFalse(selection.isActive)
    }

    @Test fun explicitPriceFilterSurvivesRefreshAndUnknownPricesAreExcluded() {
        val selection = ShopPriceSelection(5_000_000L, 25_000_000L)
        assertTrue(selection.isActive)
        assertEquals(90_000_000L, selection.sliderCeiling(90_000_000L))
        assertEquals(25_000_000L, selection.sliderCeiling(2_000_000L))
        assertEquals(5_000_000f, selection.sliderRange(2_000_000L).start, 0f)
        assertEquals(25_000_000f, selection.sliderRange(2_000_000L).endInclusive, 0f)
        assertTrue(selection.matches(25_000_000L, true))
        assertFalse(selection.matches(25_000_001L, true))
        assertFalse(selection.matches(0L, false))
    }

    @Test fun resetAndEmptyCatalogHaveNoArtificialMaximum() {
        val selection = ShopPriceSelection.fromSlider(0f..70_000_000f, 70_000_000L)
        assertFalse(selection.isActive)
        assertTrue(selection.matches(80_000_000L, true))
        assertEquals(0L, selection.sliderCeiling(0L))
        assertEquals(ShopPriceSelection(), ShopPriceSelection.fromSlider(0f..0f, 0L))
    }

    @Test fun narrowingEitherSliderHandleCreatesOnlyTheChosenBound() {
        val lowerOnly = ShopPriceSelection.fromSlider(10_000_000f..80_000_000f, 80_000_000L)
        assertEquals(ShopPriceSelection(10_000_000L), lowerOnly)
        val upperOnly = ShopPriceSelection.fromSlider(0f..30_000_000f, 80_000_000L)
        assertEquals(ShopPriceSelection(maximum = 30_000_000L), upperOnly)
    }
}

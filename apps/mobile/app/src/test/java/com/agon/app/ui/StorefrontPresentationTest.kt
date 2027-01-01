package com.agon.app.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import com.agon.app.data.StockStatus
import com.agon.app.data.highlightMatches
import com.agon.app.ui.components.cardAvailabilityLabelFa
import com.agon.app.ui.components.catalogCardAvailability
import com.agon.app.ui.theme.DarkBrandColors
import com.agon.app.ui.theme.LightBrandColors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class StorefrontPresentationTest {
    @Test
    fun unknownStockIsNotShownAsUnavailable() {
        val unknown = catalogCardAvailability(StockStatus.UNKNOWN, availableOnline = false)
        val unavailable = catalogCardAvailability(StockStatus.OUT_OF_STOCK, availableOnline = false)

        assertEquals("موجودی نامشخص", unknown.cardAvailabilityLabelFa)
        assertEquals("ناموجود", unavailable.cardAvailabilityLabelFa)
    }

    @Test
    fun explicitStockIsAuthoritativeWithVariantFallbackOnlyWhenUnknown() {
        assertEquals(StockStatus.OUT_OF_STOCK, catalogCardAvailability(StockStatus.OUT_OF_STOCK, availableOnline = true))
        assertEquals(StockStatus.IN_STOCK, catalogCardAvailability(StockStatus.UNKNOWN, availableOnline = true))
        assertEquals("موجود در انبار", catalogCardAvailability(StockStatus.LOW_STOCK, availableOnline = true).cardAvailabilityLabelFa)
    }

    @Test
    fun smallAccentTextMeetsAaContrastInBothThemes() {
        listOf(LightBrandColors, DarkBrandColors).forEach { theme ->
            val warningContrast = contrast(theme.onWarningContainer, theme.warningContainer)
            val badgeContrast = contrast(theme.onBronze, theme.bronze)
            val successContrast = contrast(theme.success, theme.successContainer)
            assertTrue("warning contrast was $warningContrast", warningContrast >= 4.5f)
            assertTrue("badge contrast was $badgeContrast", badgeContrast >= 4.5f)
            assertTrue("positive order status contrast was $successContrast", successContrast >= 4.5f)
        }
    }

    @Test
    fun searchHighlightsKeepOriginalOffsetsForPersianDigitsAndSpacing() {
        val title = "  ریل ۴۵ آرام‌بند"
        val result = highlightMatches(title, "45 بند", Color.Blue)
        assertEquals(title, result.text)
        assertEquals(listOf("۴۵", "بند"), result.spanStyles.map { title.substring(it.start, it.end) })
        assertTrue(result.spanStyles.all { it.item.background.alpha > 0f })
    }

    @Test
    fun primaryOnSurfaceAndProfileWhiteTextMeetContrastInBothThemes() {
        val dark = com.agon.app.ui.theme.CharcoalSurface
        assertTrue(contrast(DarkBrandColors.deepGreen, dark) >= 4.5f)
        assertTrue(contrast(LightBrandColors.deepGreen, Color.White) >= 4.5f)
        assertTrue(contrast(com.agon.app.ui.theme.DeepGreenDark, Color.White) >= 4.5f)
    }

    private fun contrast(first: Color, second: Color): Float {
        val a = first.luminance()
        val b = second.luminance()
        return (maxOf(a, b) + 0.05f) / (minOf(a, b) + 0.05f)
    }
}

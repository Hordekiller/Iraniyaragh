package com.agon.app.data

/** Unbounded defaults are independent of the catalog's changing visible price range. */
internal data class ShopPriceSelection(val minimum: Long = 0L, val maximum: Long? = null) {
    init {
        require(minimum >= 0L)
        require(maximum == null || maximum >= minimum)
    }

    val isActive: Boolean get() = minimum > 0L || maximum != null

    fun matches(price: Long, priceAvailable: Boolean): Boolean =
        !isActive || (priceAvailable && price >= minimum && (maximum == null || price <= maximum))

    // Keep explicitly selected bounds representable even if a later catalog refresh shrinks.
    fun sliderCeiling(catalogMaximum: Long): Long = maxOf(0L, catalogMaximum, minimum, maximum ?: 0L)

    fun sliderRange(catalogMaximum: Long): ClosedFloatingPointRange<Float> =
        minimum.toFloat()..(maximum ?: sliderCeiling(catalogMaximum)).toFloat()

    companion object {
        fun fromSlider(range: ClosedFloatingPointRange<Float>, ceiling: Long): ShopPriceSelection {
            if (ceiling <= 0L) return ShopPriceSelection()
            val lower = range.start.toLong().coerceIn(0L, ceiling)
            val upper = if (range.endInclusive >= ceiling.toFloat()) null
                else range.endInclusive.toLong().coerceIn(lower, ceiling)
            return ShopPriceSelection(lower, upper)
        }
    }
}

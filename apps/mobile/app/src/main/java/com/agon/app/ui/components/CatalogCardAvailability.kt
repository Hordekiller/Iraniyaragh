package com.agon.app.ui.components

import com.agon.app.data.StockStatus

// A sellable variant is positive evidence only if the product-level status is unknown.
internal fun catalogCardAvailability(stockStatus: StockStatus, availableOnline: Boolean): StockStatus =
    if (stockStatus == StockStatus.UNKNOWN && availableOnline) StockStatus.IN_STOCK else stockStatus

internal val StockStatus.cardAvailabilityLabelFa: String
    get() = when (this) {
        StockStatus.IN_STOCK, StockStatus.LOW_STOCK -> "موجود در انبار"
        StockStatus.OUT_OF_STOCK -> labelFa
        StockStatus.UNKNOWN -> "موجودی نامشخص"
    }

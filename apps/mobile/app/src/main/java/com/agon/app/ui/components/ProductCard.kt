package com.agon.app.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddShoppingCart
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.OfflinePin
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.agon.app.data.Product
import com.agon.app.data.StockStatus
import com.agon.app.data.highlightMatches
import com.agon.app.data.toPersianDigits
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme

enum class ProductCardLayout {
    GRID,
    CAROUSEL,
    LIST,
    SEARCH_PREVIEW,
}

@Composable
fun ProductCard(
    product: Product,
    layout: ProductCardLayout,
    isWishlisted: Boolean,
    isOfflineMode: Boolean = false,
    searchHighlightQuery: String = "",
    onClick: () -> Unit,
    onToggleWishlist: () -> Unit,
    onQuickAdd: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptic = LocalHapticFeedback.current
    val brandColors = IraniyaraghTheme.brandColors
    val defaultVariant = product.defaultVariant
    val isAvailable = product.isAvailableOnline
    val availability = catalogCardAvailability(product.stockStatus, isAvailable)
    val availabilityColor = when (availability) {
        StockStatus.IN_STOCK, StockStatus.LOW_STOCK -> brandColors.success
        StockStatus.OUT_OF_STOCK -> MaterialTheme.colorScheme.error
        StockStatus.UNKNOWN -> MaterialTheme.colorScheme.onSurfaceVariant
    }
    val heartTint by animateColorAsState(
        targetValue = if (isWishlisted) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        label = "wishlistHeart",
    )

    when (layout) {
        ProductCardLayout.GRID, ProductCardLayout.CAROUSEL -> {
            val cardWidthModifier = if (layout == ProductCardLayout.CAROUSEL) {
                modifier.width(184.dp)
            } else {
                modifier.fillMaxWidth()
            }
            Surface(
                modifier = cardWidthModifier.clickable(onClick = onClick),
                shape = MaterialTheme.shapes.medium,
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, brandColors.cardBorder),
            ) {
                Column(modifier = Modifier.padding(IraniyaraghSpacing.sm)) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(1.12f)
                            .clip(MaterialTheme.shapes.small)
                            .background(MaterialTheme.colorScheme.surfaceVariant),
                    ) {
                        CatalogImage(
                            url = product.imageUrls.firstOrNull(),
                            fallbackRes = product.images.firstOrNull(),
                            contentDescription = product.titleFa,
                            modifier = Modifier.matchParentSize(),
                        )
                        // Top-start discount badge
                        if (product.discountPercent > 0) {
                            DiscountBadge(
                                percent = product.discountPercent,
                                modifier = Modifier
                                    .align(Alignment.TopStart)
                                    .padding(6.dp),
                            )
                        }
                        // Wishlist button (48dp touch zone)
                        IconButton(
                            onClick = {
                                haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                onToggleWishlist()
                            },
                            modifier = Modifier.align(Alignment.TopEnd),
                        ) {
                            Surface(
                                shape = CircleShape,
                                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.85f),
                                modifier = Modifier.size(30.dp),
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = if (isWishlisted) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder,
                                        contentDescription = "علاقه‌مندی",
                                        tint = heartTint,
                                        modifier = Modifier.size(17.dp),
                                    )
                                }
                            }
                        }
                        // Offline cached indicator
                        if (isOfflineMode && product.isCachedOffline) {
                            Surface(
                                color = brandColors.cachedBadgeBg.copy(alpha = 0.92f),
                                shape = RoundedCornerShape(4.dp),
                                modifier = Modifier
                                    .align(Alignment.BottomStart)
                                    .padding(6.dp),
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 5.dp, vertical = 2.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                                ) {
                                    Icon(
                                        Icons.Outlined.OfflinePin,
                                        contentDescription = null,
                                        modifier = Modifier.size(11.dp),
                                        tint = brandColors.metallicGray,
                                    )
                                    Text("ذخیره آفلاین", style = MaterialTheme.typography.labelSmall)
                                }
                            }
                        }
                        // Variant color dots
                        val colorDots = product.variants.distinctBy { it.colorHex }
                        if (colorDots.size > 1) {
                            Row(
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .padding(6.dp),
                                horizontalArrangement = Arrangement.spacedBy(3.dp),
                            ) {
                                colorDots.take(3).forEach { v ->
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .clip(CircleShape)
                                            .background(Color(v.colorHex))
                                    )
                                }
                            }
                        }
                    }

                    Spacer(Modifier.height(IraniyaraghSpacing.sm))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = product.brandFa,
                            style = MaterialTheme.typography.labelSmall,
                            color = brandColors.bronze,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (product.reviewCount > 0) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                Icon(Icons.Filled.Star, contentDescription = null, tint = brandColors.bronze, modifier = Modifier.size(12.dp))
                                Text(
                                    text = product.rating.toString().toPersianDigits(),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }

                    Spacer(Modifier.height(4.dp))

                    Text(
                        text = if (searchHighlightQuery.isNotBlank()) {
                            highlightMatches(product.titleFa, searchHighlightQuery, MaterialTheme.colorScheme.primary)
                        } else {
                            androidx.compose.ui.text.AnnotatedString(product.titleFa)
                        },
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.heightIn(min = 40.dp),
                    )

                    Text(
                        text = availability.cardAvailabilityLabelFa,
                        style = MaterialTheme.typography.labelSmall,
                        color = availabilityColor,
                    )

                    Spacer(Modifier.height(IraniyaraghSpacing.sm))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.Bottom,
                    ) {
                        Surface(
                            onClick = {
                                if (isAvailable) {
                                    haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                    onQuickAdd()
                                }
                            },
                            enabled = isAvailable,
                            shape = RoundedCornerShape(8.dp),
                            color = if (isAvailable) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainer,
                            modifier = Modifier.size(36.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(
                                    imageVector = Icons.Filled.AddShoppingCart,
                                    contentDescription = "افزودن سریع به سبد",
                                    tint = if (isAvailable) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }

                        PriceDisplay(
                            priceToman = defaultVariant.priceToman,
                            previousPriceToman = defaultVariant.previousPriceToman,
                            compact = true,
                            priceAvailable = defaultVariant.priceAvailable,
                        )
                    }
                }
            }
        }

        ProductCardLayout.LIST, ProductCardLayout.SEARCH_PREVIEW -> {
            val isPreview = layout == ProductCardLayout.SEARCH_PREVIEW
            Surface(
                modifier = modifier
                    .fillMaxWidth()
                    .clickable(onClick = onClick),
                shape = MaterialTheme.shapes.medium,
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, brandColors.cardBorder),
            ) {
                Row(
                    modifier = Modifier.padding(IraniyaraghSpacing.md),
                    horizontalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        modifier = Modifier
                            .size(if (isPreview) 68.dp else 94.dp)
                            .clip(MaterialTheme.shapes.small)
                            .background(MaterialTheme.colorScheme.surfaceVariant),
                    ) {
                        CatalogImage(
                            url = product.imageUrls.firstOrNull(),
                            fallbackRes = product.images.firstOrNull(),
                            contentDescription = product.titleFa,
                            modifier = Modifier.matchParentSize(),
                        )
                        if (product.discountPercent > 0 && !isPreview) {
                            DiscountBadge(
                                percent = product.discountPercent,
                                modifier = Modifier
                                    .align(Alignment.TopStart)
                                    .padding(4.dp),
                            )
                        }
                    }

                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "${product.brandFa} • ${product.categoryFa}",
                                style = MaterialTheme.typography.labelSmall,
                                color = brandColors.bronze,
                            )
                            if (!isPreview) {
                                Text(
                                    text = product.sku,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        Text(
                            text = if (searchHighlightQuery.isNotBlank()) {
                                highlightMatches(product.titleFa, searchHighlightQuery, MaterialTheme.colorScheme.primary)
                            } else {
                                androidx.compose.ui.text.AnnotatedString(product.titleFa)
                            },
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (!isPreview) {
                            Text(
                                text = product.shortSpecFa,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(
                                    text = availability.cardAvailabilityLabelFa,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = availabilityColor,
                                )
                                if (!isPreview) {
                                    Surface(
                                        onClick = {
                                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                            onQuickAdd()
                                        },
                                        enabled = isAvailable,
                                        shape = RoundedCornerShape(6.dp),
                                        color = MaterialTheme.colorScheme.primaryContainer,
                                    ) {
                                        Text(
                                            text = "+ افزودن",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.primary,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                        )
                                    }
                                }
                            }
                            PriceDisplay(
                                priceToman = defaultVariant.priceToman,
                                previousPriceToman = if (isPreview) null else defaultVariant.previousPriceToman,
                                compact = true,
                                priceAvailable = defaultVariant.priceAvailable,
                            )
                        }
                    }
                }
            }
        }
    }
}

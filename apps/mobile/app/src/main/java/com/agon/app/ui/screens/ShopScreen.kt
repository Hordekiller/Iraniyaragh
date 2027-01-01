package com.agon.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Sort
import androidx.compose.material.icons.automirrored.filled.ViewList
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.GridView
import androidx.compose.material.icons.outlined.FilterAlt
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RangeSlider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.agon.app.data.NetworkStatus
import com.agon.app.data.SortOption
import com.agon.app.data.ShopPriceSelection
import com.agon.app.data.formatToman
import com.agon.app.data.toPersian
import com.agon.app.ui.components.CatalogImage
import com.agon.app.ui.components.EmptyStateCard
import com.agon.app.ui.components.ErrorRecoveryCard
import com.agon.app.ui.components.NetworkStatusBanner
import com.agon.app.ui.components.ProductCard
import com.agon.app.ui.components.ProductCardLayout
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel
import com.agon.app.viewmodel.CatalogLoadState

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ShopScreen(
    vm: AppViewModel,
    onNavigateToProduct: (String) -> Unit,
) {
    var showFilterSheet by remember { mutableStateOf(false) }
    var showSortSheet by remember { mutableStateOf(false) }

    val measuredWidth = androidx.compose.ui.platform.LocalWindowInfo.current.containerSize.width
    val screenWidthDp = with(androidx.compose.ui.platform.LocalDensity.current) { measuredWidth.toDp().value }
    val gridCols = when {
        screenWidthDp >= 900 -> 4
        screenWidthDp >= 600 -> 3
        else -> 2
    }

    val selectedCategory = vm.categories.find { it.id == vm.shopCategoryId }
    val filteredList = vm.filteredShopProducts()
    val visibleList = filteredList.take(vm.shopPageLimit)
    val filterCount = vm.activeShopFilterCount()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        // Top Shop Header
        Surface(
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 1.dp,
        ) {
            Column {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = IraniyaraghSpacing.lg, vertical = IraniyaraghSpacing.md),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column {
                        Text(
                            text = selectedCategory?.nameFa ?: "فروشگاه تخصصی یراق‌آلات",
                            style = MaterialTheme.typography.headlineSmall,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = "${filteredList.size.toPersian()} محصول یافت شد",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { vm.shopIsGridView = !vm.shopIsGridView }) {
                            Icon(
                                imageVector = if (vm.shopIsGridView) Icons.AutoMirrored.Filled.ViewList else Icons.Filled.GridView,
                                contentDescription = "تغییر نمای نمایش",
                            )
                        }
                        IconButton(onClick = { showSortSheet = true }) {
                            Icon(Icons.AutoMirrored.Filled.Sort, contentDescription = "مرتب‌سازی")
                        }
                        IconButton(onClick = { showFilterSheet = true }) {
                            BadgedBox(
                                badge = {
                                    if (filterCount > 0) {
                                        Badge(
                                            containerColor = IraniyaraghTheme.brandColors.bronze,
                                            contentColor = IraniyaraghTheme.brandColors.onBronze,
                                        ) { Text(filterCount.toPersian()) }
                                    }
                                }
                            ) {
                                Icon(Icons.Outlined.FilterAlt, contentDescription = "فیلترها")
                            }
                        }
                    }
                }

                NetworkStatusBanner(
                    status = vm.networkStatus,
                    onRetry = { vm.retryCatalog() },
                )

                // Category Strip with Images
                LazyRow(
                    contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    item {
                        Surface(
                            onClick = { vm.openCategoryInShop(null) },
                            shape = RoundedCornerShape(10.dp),
                            color = if (vm.shopCategoryId == null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant,
                        ) {
                            Text(
                                text = "همه دسته‌ها",
                                style = MaterialTheme.typography.labelLarge,
                                color = if (vm.shopCategoryId == null) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                            )
                        }
                    }
                    items(vm.categories, key = { it.id }) { cat ->
                        val active = vm.shopCategoryId == cat.id
                        Surface(
                            onClick = { vm.openCategoryInShop(cat.id) },
                            shape = RoundedCornerShape(10.dp),
                            color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceVariant,
                            border = if (active) null else BorderStroke(1.dp, IraniyaraghTheme.brandColors.cardBorder),
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                CatalogImage(
                                    url = cat.imageUrl,
                                    fallbackRes = cat.imageRes,
                                    contentDescription = cat.nameFa,
                                    modifier = Modifier
                                        .size(26.dp)
                                        .clip(RoundedCornerShape(6.dp)),
                                )
                                Text(
                                    text = cat.nameFa,
                                    style = MaterialTheme.typography.labelLarge,
                                    color = if (active) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                                )
                            }
                        }
                    }
                }

                // Subcategories row when category selected
                if (selectedCategory != null && selectedCategory.subcategories.isNotEmpty()) {
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg, vertical = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        items(selectedCategory.subcategories) { sub ->
                            val selected = vm.shopSubcategory == sub
                            FilterChip(
                                selected = selected,
                                onClick = { vm.shopSubcategory = sub },
                                label = { Text(sub, style = MaterialTheme.typography.labelMedium) },
                                colors = FilterChipDefaults.filterChipColors(
                                    selectedContainerColor = MaterialTheme.colorScheme.primaryContainer,
                                    selectedLabelColor = MaterialTheme.colorScheme.primary,
                                ),
                            )
                        }
                    }
                }

                // Active filter chips + Sort bar
                if (filterCount > 0) {
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        item {
                            TextButton(onClick = { vm.clearAllShopFilters() }) {
                                Text("پاک کردن همه (${filterCount.toPersian()})", color = MaterialTheme.colorScheme.error)
                            }
                        }
                        if (vm.shopOnlyInStock) {
                            item {
                                ActiveFilterPill("فقط موجود") { vm.shopOnlyInStock = false }
                            }
                        }
                        items(vm.shopSelectedBrandIds.toList()) { bid ->
                            val bName = vm.brands.find { it.id == bid }?.nameFa ?: bid
                            ActiveFilterPill("برند: $bName") { vm.shopSelectedBrandIds = vm.shopSelectedBrandIds - bid }
                        }
                        items(vm.shopSelectedAttributes.toList()) { attr ->
                            ActiveFilterPill(attr) { vm.shopSelectedAttributes = vm.shopSelectedAttributes - attr }
                        }
                    }
                }

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }

        // Products Content
        if (vm.catalogLoadState == CatalogLoadState.LOADING && filteredList.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(IraniyaraghSpacing.lg),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
            }
        } else if (vm.catalogLoadState == CatalogLoadState.ERROR && vm.allProducts.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(IraniyaraghSpacing.lg),
                contentAlignment = Alignment.Center,
            ) {
                ErrorRecoveryCard(
                    title = "دریافت کاتالوگ ناموفق بود",
                    description = vm.catalogErrorFa ?: "اتصال اینترنت را بررسی و دوباره تلاش کنید.",
                    onRetry = { vm.retryCatalog() },
                )
            }
        } else if (filteredList.isEmpty()) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(IraniyaraghSpacing.lg),
                contentAlignment = Alignment.Center,
            ) {
                EmptyStateCard(
                    icon = Icons.Outlined.Inventory2,
                    title = "محصولی با این فیلترها یافت نشد",
                    description = "بازه قیمتی یا ویژگی‌های فنی انتخاب‌شده را تغییر دهید تا همه یراق‌آلات مرتبط نمایش داده شوند.",
                    actionLabel = "حذف همه فیلترها",
                    onAction = { vm.clearAllShopFilters() },
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(IraniyaraghSpacing.lg),
                verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
            ) {
                if (vm.shopIsGridView) {
                    val rows = visibleList.chunked(gridCols)
                    items(rows) { rowItems ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            rowItems.forEach { product ->
                                ProductCard(
                                    product = product,
                                    layout = ProductCardLayout.GRID,
                                    isWishlisted = product.id in vm.wishlistIds,
                                    isOfflineMode = vm.networkStatus == NetworkStatus.OFFLINE,
                                    onClick = { onNavigateToProduct(product.id) },
                                    onToggleWishlist = { vm.toggleWishlist(product.id) },
                                    onQuickAdd = { onNavigateToProduct(product.id) },
                                    modifier = Modifier.weight(1f),
                                )
                            }
                            repeat(gridCols - rowItems.size) {
                                Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                } else {
                    items(visibleList, key = { it.id }) { product ->
                        ProductCard(
                            product = product,
                            layout = ProductCardLayout.LIST,
                            isWishlisted = product.id in vm.wishlistIds,
                            isOfflineMode = vm.networkStatus == NetworkStatus.OFFLINE,
                            onClick = { onNavigateToProduct(product.id) },
                            onToggleWishlist = { vm.toggleWishlist(product.id) },
                            onQuickAdd = { onNavigateToProduct(product.id) },
                        )
                    }
                }

                // Pagination Footer
                if (visibleList.size < filteredList.size) {
                    item {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 8.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (vm.shopIsLoadingMore) {
                                CircularProgressIndicator(modifier = Modifier.size(28.dp))
                            } else {
                                OutlinedButton(onClick = { vm.loadMoreShopProducts() }) {
                                    Text("نمایش محصولات بیشتر (${(filteredList.size - visibleList.size).toPersian()} باقی‌مانده)")
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Sort ModalBottomSheet
    if (showSortSheet) {
        ModalBottomSheet(
            onDismissRequest = { showSortSheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            Column(modifier = Modifier.padding(IraniyaraghSpacing.lg)) {
                Text("مرتب‌سازی محصولات", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(IraniyaraghSpacing.md))
                SortOption.entries.forEach { option ->
                    val selected = vm.shopSortOption == option
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                vm.shopSortOption = option
                                showSortSheet = false
                            }
                            .padding(vertical = 12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = option.labelFa,
                            style = MaterialTheme.typography.bodyLarge,
                            color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                        )
                        if (selected) {
                            Icon(Icons.Filled.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }
    }

    // Technical Filter ModalBottomSheet
    if (showFilterSheet) {
        ModalBottomSheet(
            onDismissRequest = { showFilterSheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            val ceiling = vm.shopPriceSelection.sliderCeiling(vm.shopCatalogMaxPriceToman)
            var priceRange by remember(vm.shopPriceSelection, ceiling) {
                mutableStateOf(vm.shopPriceSelection.sliderRange(vm.shopCatalogMaxPriceToman))
            }
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = IraniyaraghSpacing.lg, vertical = IraniyaraghSpacing.sm),
                verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("فیلترهای تخصصی", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    TextButton(onClick = {
                        vm.clearAllShopFilters()
                        priceRange = 0f..vm.shopCatalogMaxPriceToman.toFloat()
                    }) {
                        Text("بازنشانی")
                    }
                }

                // In stock switch
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("فقط کالاهای موجود در انبار", style = MaterialTheme.typography.titleSmall)
                    Switch(
                        checked = vm.shopOnlyInStock,
                        onCheckedChange = { vm.shopOnlyInStock = it },
                    )
                }

                HorizontalDivider()

                // Brand Filter
                Text("برند سازنده", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    vm.brands.forEach { brand ->
                        val selected = brand.id in vm.shopSelectedBrandIds
                        FilterChip(
                            selected = selected,
                            onClick = {
                                vm.shopSelectedBrandIds = if (selected) {
                                    vm.shopSelectedBrandIds - brand.id
                                } else {
                                    vm.shopSelectedBrandIds + brand.id
                                }
                            },
                            label = { Text(brand.nameFa) },
                        )
                    }
                }

                // Price Range
                Text("محدوده قیمت (تومان)", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("از ${formatToman(priceRange.start.toLong())}", style = MaterialTheme.typography.bodySmall)
                    Text("تا ${formatToman(priceRange.endInclusive.toLong())}", style = MaterialTheme.typography.bodySmall)
                }
                if (ceiling > 0L) {
                    RangeSlider(
                        value = priceRange,
                        onValueChange = { priceRange = it },
                        valueRange = 0f..ceiling.toFloat(),
                        onValueChangeFinished = {
                            vm.shopPriceSelection = ShopPriceSelection.fromSlider(priceRange, ceiling)
                        },
                    )
                }

                Button(
                    onClick = {
                        showFilterSheet = false
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(48.dp),
                    shape = MaterialTheme.shapes.small,
                ) {
                    Text("نمایش ${filteredList.size.toPersian()} محصول")
                }
                Spacer(Modifier.height(12.dp))
            }
        }
    }
}

@Composable
private fun ActiveFilterPill(label: String, onRemove: () -> Unit) {
    Surface(
        onClick = onRemove,
        shape = RoundedCornerShape(8.dp),
        color = MaterialTheme.colorScheme.primaryContainer,
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
            Icon(Icons.Filled.Close, contentDescription = "حذف فیلتر", modifier = Modifier.size(14.dp), tint = MaterialTheme.colorScheme.primary)
        }
    }
}

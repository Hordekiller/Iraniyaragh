package com.agon.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SearchOff
import androidx.compose.material.icons.outlined.TipsAndUpdates
import androidx.compose.material.icons.outlined.TrendingUp
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.material3.CircularProgressIndicator
import com.agon.app.data.CatalogRepository
import com.agon.app.data.NetworkStatus
import com.agon.app.data.SortOption
import com.agon.app.data.toPersian
import com.agon.app.ui.components.EmptyStateCard
import com.agon.app.ui.components.ProductCard
import com.agon.app.ui.components.ProductCardLayout
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SearchScreen(
    vm: AppViewModel,
    onNavigateToProduct: (String) -> Unit,
    onNavigateToShopCategory: (String?) -> Unit,
) {
    val keyboard = LocalSoftwareKeyboardController.current
    val brandColors = IraniyaraghTheme.brandColors
    val results = vm.visibleSearchResults
    val typoSuggestion = vm.suggestedTypoCorrection()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        // Native Search Header
        Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(IraniyaraghSpacing.lg),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = "جستجوی هوشمند یراق‌آلات",
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                )
                OutlinedTextField(
                    value = vm.searchQuery,
                    onValueChange = { vm.onSearchQueryChange(it) },
                    placeholder = { Text("نام کالا، کد فنی، برند یا ابعاد (مثلاً: ریل ساچمه ای ۴۵ سانت)") },
                    leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                    trailingIcon = {
                        if (vm.searchQuery.isNotEmpty()) {
                            IconButton(onClick = { vm.onSearchQueryChange("") }) {
                                Icon(Icons.Filled.Close, contentDescription = "پاک کردن")
                            }
                        }
                    },
                    singleLine = true,
                    shape = MaterialTheme.shapes.medium,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(
                        onSearch = {
                            vm.submitSearchQuery(vm.searchQuery)
                            keyboard?.hide()
                        }
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )

                // Quick inline filters when typing
                if (vm.searchQuery.isNotBlank()) {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item {
                            FilterChip(
                                selected = vm.searchOnlyInStock,
                                onClick = { vm.searchOnlyInStock = !vm.searchOnlyInStock },
                                label = { Text("فقط موجود") },
                            )
                        }
                        items(SortOption.entries) { sort ->
                            FilterChip(
                                selected = vm.searchSortOption == sort,
                                onClick = { vm.searchSortOption = sort },
                                label = { Text(sort.labelFa) },
                            )
                        }
                    }
                }
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(IraniyaraghSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.lg),
        ) {
            if (vm.searchQuery.isBlank()) {
                // Recent Searches
                if (vm.recentSearches.isNotEmpty()) {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Outlined.History, contentDescription = null, modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.primary)
                                Text("جستجوهای اخیر شما", style = MaterialTheme.typography.titleMedium)
                            }
                            FlowRow(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                vm.recentSearches.forEach { q ->
                                    Surface(
                                        onClick = { vm.submitSearchQuery(q) },
                                        shape = RoundedCornerShape(8.dp),
                                        color = MaterialTheme.colorScheme.surface,
                                        border = BorderStroke(1.dp, brandColors.cardBorder),
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(start = 10.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            Text(q, style = MaterialTheme.typography.bodySmall)
                                            IconButton(
                                                onClick = { vm.removeRecentSearch(q) },
                                                modifier = Modifier.size(28.dp),
                                            ) {
                                                Icon(Icons.Filled.Close, contentDescription = "حذف", modifier = Modifier.size(14.dp))
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Popular Searches
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(Icons.Outlined.TrendingUp, contentDescription = null, modifier = Modifier.size(18.dp), tint = brandColors.bronze)
                            Text("جستجوهای پرتکرار مشتریان و نصاب‌ها", style = MaterialTheme.typography.titleMedium)
                        }
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            CatalogRepository.popularSearches.forEach { q ->
                                Surface(
                                    onClick = { vm.submitSearchQuery(q) },
                                    shape = RoundedCornerShape(8.dp),
                                    color = MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.6f),
                                ) {
                                    Text(
                                        text = q,
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                                    )
                                }
                            }
                        }
                    }
                }

                // Suggested Categories & Brands
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("دسته‌ها و برندهای پیشنهادی", style = MaterialTheme.typography.titleMedium)
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            vm.categories.take(4).forEach { cat ->
                                Surface(
                                    onClick = { onNavigateToShopCategory(cat.id) },
                                    shape = RoundedCornerShape(8.dp),
                                    color = MaterialTheme.colorScheme.surface,
                                    border = BorderStroke(1.dp, brandColors.cardBorder),
                                ) {
                                    Text(cat.nameFa, style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
                                }
                            }
                            vm.brands.take(3).forEach { brand ->
                                Surface(
                                    onClick = { vm.submitSearchQuery(brand.nameFa) },
                                    shape = RoundedCornerShape(8.dp),
                                    color = brandColors.bronzeContainer,
                                ) {
                                    Text("${brand.nameFa} (${brand.nameEn})", style = MaterialTheme.typography.labelLarge, color = brandColors.onBronzeContainer, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp))
                                }
                            }
                        }
                    }
                }
            } else {
                // Typo Correction Banner
                if (typoSuggestion != null) {
                    item {
                        Surface(
                            onClick = { vm.submitSearchQuery(typoSuggestion) },
                            shape = MaterialTheme.shapes.small,
                            color = brandColors.infoContainer,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(
                                modifier = Modifier.padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Icon(Icons.Outlined.TipsAndUpdates, contentDescription = null, tint = brandColors.info)
                                Text(
                                    text = "آیا منظور شما «$typoSuggestion» بود؟",
                                    style = MaterialTheme.typography.bodyMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    modifier = Modifier.weight(1f),
                                )
                                Text("اصلاح خودکار", style = MaterialTheme.typography.labelLarge, color = brandColors.info)
                            }
                        }
                    }
                }

                // Autocomplete Suggested Queries while typing
                val matchingCategories = vm.categories.filter { it.nameFa.contains(vm.searchQuery.trim()) }
                if (matchingCategories.isNotEmpty()) {
                    item {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(matchingCategories) { cat ->
                                TextButton(onClick = { onNavigateToShopCategory(cat.id) }) {
                                    Text("مشاهده در دسته «${cat.nameFa}»")
                                }
                            }
                        }
                    }
                }

                val error = vm.searchErrorFa
                if (vm.searchLoading) {
                    item {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 24.dp),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(28.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.primary,
                            )
                        }
                    }
                } else if (error != null) {
                    item {
                        EmptyStateCard(
                            icon = Icons.Outlined.CloudOff,
                            title = "جستجو ناموفق بود",
                            description = error,
                            actionLabel = "تلاش مجدد",
                            onAction = { vm.submitSearchQuery(vm.searchQuery) },
                        )
                    }
                } else if (results.isEmpty()) {
                    item {
                        EmptyStateCard(
                            icon = Icons.Outlined.SearchOff,
                            title = "نتیجه‌ای برای «${vm.searchQuery}» یافت نشد",
                            description = "املای عبارت را بررسی کنید یا از عبارات پیشنهادی زیر استفاده نمایید.",
                            actionLabel = "جستجوی «لولا آرام بند»",
                            onAction = { vm.submitSearchQuery("لولا آرام بند") },
                        )
                    }
                    item {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            CatalogRepository.popularSearches.take(4).forEach { q ->
                                Surface(
                                    onClick = { vm.submitSearchQuery(q) },
                                    shape = RoundedCornerShape(8.dp),
                                    color = MaterialTheme.colorScheme.surfaceVariant,
                                ) {
                                    Text(q, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp), style = MaterialTheme.typography.labelMedium)
                                }
                            }
                        }
                    }
                } else {
                    item {
                        Text(
                            text = "${results.size.toPersian()} نتیجه یافت شد",
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    items(results, key = { it.id }) { product ->
                        ProductCard(
                            product = product,
                            layout = if (results.size <= 3) ProductCardLayout.LIST else ProductCardLayout.SEARCH_PREVIEW,
                            isWishlisted = product.id in vm.wishlistIds,
                            isOfflineMode = vm.networkStatus == NetworkStatus.OFFLINE,
                            searchHighlightQuery = vm.searchQuery,
                            onClick = { onNavigateToProduct(product.id) },
                            onToggleWishlist = { vm.toggleWishlist(product.id) },
                            onQuickAdd = { onNavigateToProduct(product.id) },
                        )
                    }
                }
            }
            item { Spacer(Modifier.height(16.dp)) }
        }
    }
}

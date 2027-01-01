package com.agon.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.outlined.Architecture
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.SupportAgent
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.agon.app.R
import com.agon.app.data.Article
import com.agon.app.data.Category
import com.agon.app.data.NetworkStatus
import com.agon.app.data.toPersian
import com.agon.app.ui.components.CatalogImage
import com.agon.app.ui.components.ErrorRecoveryCard
import com.agon.app.ui.components.IraniyaraghLogo
import com.agon.app.ui.components.NetworkStatusBanner
import com.agon.app.ui.components.ProductCard
import com.agon.app.ui.components.ProductCardLayout
import com.agon.app.ui.components.SectionHeader
import com.agon.app.ui.components.SkeletonBox
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel
import com.agon.app.viewmodel.CatalogLoadState

private data class PromoBanner(
    val titleFa: String,
    val subtitleFa: String,
    val badgeFa: String,
    val imageRes: Int,
    val route: String,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    vm: AppViewModel,
    onChat: () -> Unit,
    onNavigateToSearch: () -> Unit,
    onNavigateToShopCategory: (String?) -> Unit,
    onNavigateToProduct: (String) -> Unit,
    onNavigateToCustomDoor: () -> Unit,
    onNavigateToNotifications: () -> Unit,
    onNavigateToArticle: (String) -> Unit,
    onNavigateToArticlesList: () -> Unit,
) {
    LifecycleResumeEffect(vm) {
        vm.loadHighlights()
        onPauseOrDispose { }
    }
    val browser = LocalUriHandler.current
    val brandColors = IraniyaraghTheme.brandColors
    val byCategory = remember(vm.allProducts) { vm.allProducts.groupBy { it.categoryId } }
    val banners = listOf(
        PromoBanner(
            titleFa = "یراق کابینت و کمد",
            subtitleFa = "مدل‌های موجود و مشخصات کالا را در فروشگاه ببینید",
            badgeFa = "فروشگاه ایرانی یراق",
            imageRes = R.drawable.img_banner_hardware,
            route = "shop",
        ),
        PromoBanner(
            titleFa = "سفارش آنلاین درب فرملکس و دکوفیکس",
            subtitleFa = "مدل‌ها و شرایط سفارش را در فرم رسمی بررسی کنید",
            badgeFa = "سرویس معماری ایرانی یراق",
            imageRes = R.drawable.img_door_framelex,
            route = "custom_door",
        ),
        PromoBanner(
            titleFa = "راهنمای انتخاب یراق مناسب",
            subtitleFa = "اندازه، رنگ و مشخصات مدل‌های موجود را مقایسه کنید",
            badgeFa = "راهنمای خرید",
            imageRes = R.drawable.img_door_decofix,
            route = "shop",
        ),
    )

    val pagerState = rememberPagerState(pageCount = { banners.size })

    PullToRefreshBox(
        isRefreshing = vm.isHomeRefreshing,
        onRefresh = { vm.refreshHome() },
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.lg),
        ) {
            // Top Brand Header + Notification Button
            item {
                Column(modifier = Modifier.padding(top = IraniyaraghSpacing.sm)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = IraniyaraghSpacing.lg),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        IraniyaraghLogo(Modifier.weight(1f))
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                            IconButton(onClick = onChat) {
                                Icon(Icons.Outlined.SupportAgent, "گفت‌وگو با پشتیبانی", tint = MaterialTheme.colorScheme.primary)
                            }
                            IconButton(onClick = onNavigateToNotifications) {
                                BadgedBox(
                                    badge = {
                                        if (vm.unreadNotificationCount > 0) {
                                            Badge(containerColor = brandColors.bronze, contentColor = brandColors.onBronze) {
                                                Text(vm.unreadNotificationCount.toPersian())
                                            }
                                        }
                                    }
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.Notifications,
                                        contentDescription = "اعلان‌ها",
                                        tint = MaterialTheme.colorScheme.onBackground,
                                    )
                                }
                            }
                        }
                    }

                    NetworkStatusBanner(
                        status = vm.networkStatus,
                        onRetry = {
                            vm.updateNetworkStatus(NetworkStatus.ONLINE)
                            vm.refreshHome()
                        },
                    )
                }
            }

            // Prominent Search Bar
            item {
                Surface(
                    onClick = onNavigateToSearch,
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = IraniyaraghSpacing.lg)
                        .height(52.dp),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Search,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary,
                        )
                        Text(
                            text = "جستجو در یراق‌آلات (مثلاً: لولا آرام‌بند، ریل ۴۵ سانت)...",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }

            // Server error recovery or Skeleton demo during refresh
            if (vm.catalogLoadState == CatalogLoadState.ERROR) {
                item {
                    ErrorRecoveryCard(
                        title = "خطا در دریافت تازه‌ترین قیمت‌ها از سرور",
                        description = vm.catalogErrorFa ?: "سرور مرکزی ایرانی یراق پاسخگو نیست. لطفاً دوباره تلاش کنید.",
                        onRetry = { vm.retryCatalog() },
                        modifier = Modifier.padding(horizontal = IraniyaraghSpacing.lg),
                    )
                }
            } else if (vm.isHomeRefreshing) {
                item {
                    Column(
                        modifier = Modifier.padding(horizontal = IraniyaraghSpacing.lg),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        SkeletonBox(modifier = Modifier.fillMaxWidth(), height = 180.dp)
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            SkeletonBox(modifier = Modifier.weight(1f), height = 120.dp)
                            SkeletonBox(modifier = Modifier.weight(1f), height = 120.dp)
                        }
                    }
                }
            }

            // Promotional Banner Carousel
            item {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    HorizontalPager(
                        state = pagerState,
                        contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg),
                        pageSpacing = 12.dp,
                    ) { page ->
                        val b = banners[page]
                        Surface(
                            onClick = {
                                if (b.route == "custom_door") onNavigateToCustomDoor() else onNavigateToShopCategory(null)
                            },
                            shape = MaterialTheme.shapes.large,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 186.dp),
                        ) {
                            Box {
                                Image(
                                    painter = painterResource(b.imageRes),
                                    contentDescription = null,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.matchParentSize(),
                                )
                                Box(
                                    modifier = Modifier
                                        .matchParentSize()
                                        .background(
                                            Brush.horizontalGradient(
                                                colors = listOf(
                                                    Color(0x73101827),
                                                    Color(0xBF101827),
                                                    Color(0xF2003070),
                                                )
                                            )
                                        )
                                )
                                Column(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .heightIn(min = 186.dp)
                                        .padding(IraniyaraghSpacing.lg),
                                    verticalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Surface(
                                        color = brandColors.bronze,
                                        shape = RoundedCornerShape(6.dp),
                                    ) {
                                        Text(
                                            text = b.badgeFa,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = brandColors.onBronze,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                        )
                                    }
                                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Text(
                                            text = b.titleFa,
                                            style = MaterialTheme.typography.titleLarge,
                                            color = Color.White,
                                            fontWeight = FontWeight.Bold,
                                        )
                                        Text(
                                            text = b.subtitleFa,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = Color.White.copy(alpha = 0.88f),
                                            maxLines = 2,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                            }
                        }
                    }

                    // Pager indicators
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        repeat(banners.size) { idx ->
                            val selected = pagerState.currentPage == idx
                            Box(
                                modifier = Modifier
                                    .padding(horizontal = 3.dp)
                                    .width(if (selected) 20.dp else 7.dp)
                                    .height(7.dp)
                                    .clip(CircleShape)
                                    .background(
                                        if (selected) MaterialTheme.colorScheme.primary
                                        else MaterialTheme.colorScheme.outlineVariant
                                    )
                            )
                        }
                    }
                }
            }

            if (vm.highlights.isNotEmpty()) item(key = "highlights") {
                HighlightStrip(vm.highlights) { path ->
                    val slug = path.substringAfterLast('/')
                    val product = vm.allProducts.find { it.slug == slug }
                    val category = vm.categories.find { it.slug == slug }
                    when {
                        path.startsWith("/blog/") && slug.length <= 170 -> onNavigateToArticle(slug)
                        path.startsWith("/products/") && product != null -> onNavigateToProduct(product.id)
                        path.startsWith("/categories/") && category != null -> onNavigateToShopCategory(category.id)
                        else -> runCatching { browser.openUri("https://iraniyaragh.com$path") }
                            .onFailure { vm.showMessage("مرورگر در دسترس نیست.") }
                    }
                }
            }
            if (vm.categories.isNotEmpty()) item {
                Column(verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
                    SectionHeader(
                        title = "دسته‌بندی تخصصی یراق‌آلات",
                        subtitle = "تنوع کامل تجهیزات کابینت، کمد و اتصالات صنعتی",
                        actionLabel = "فروشگاه کامل",
                        onActionClick = { onNavigateToShopCategory(null) },
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        items(vm.categories, key = { it.id }) { cat ->
                            CategoryPillCard(
                                category = cat,
                                onClick = { onNavigateToShopCategory(cat.id) },
                            )
                        }
                    }
                }
            }

            // Dedicated Custom Door Architectural Banner (درب فرملکس و دکوفیکس)
            item {
                Surface(
                    onClick = onNavigateToCustomDoor,
                    shape = MaterialTheme.shapes.large,
                    color = com.agon.app.ui.theme.DeepGreenDark,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = IraniyaraghSpacing.lg),
                ) {
                    Row(
                        modifier = Modifier.padding(IraniyaraghSpacing.lg),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
                    ) {
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Outlined.Architecture, contentDescription = null, tint = Color(0xFFC7E4FF), modifier = Modifier.size(18.dp))
                                Text(
                                    text = "سفارش اختصاصی درب شیشه‌ای",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = Color(0xFFC7E4FF),
                                )
                            }
                            Text(
                                text = "طراحی درب فرملکس و دکوفیکس",
                                style = MaterialTheme.typography.headlineSmall,
                                color = Color.White,
                            )
                            Text(
                                text = "مدل، اندازه به سانتی‌متر و قیمت را از فرم سفارش رسمی بررسی کنید",
                                style = MaterialTheme.typography.bodySmall,
                                color = Color.White.copy(alpha = 0.86f),
                            )
                            Spacer(Modifier.height(4.dp))
                            Button(
                                onClick = onNavigateToCustomDoor,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = Color.White,
                                    contentColor = com.agon.app.ui.theme.DeepGreenDark,
                                ),
                                shape = MaterialTheme.shapes.small,
                            ) {
                                Text("پیکربندی و استعلام قیمت", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.width(6.dp))
                                Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp))
                            }
                        }

                        Image(
                            painter = painterResource(R.drawable.img_door_decofix),
                            contentDescription = "درب فرملکس و دکوفیکس",
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .width(106.dp)
                                .height(138.dp)
                                .clip(MaterialTheme.shapes.medium),
                        )
                    }
                }
            }

            // Featured & New Arrivals Carousel
            val featured = vm.allProducts.filter { it.isFeatured || it.isNewArrival }
            if (featured.isNotEmpty()) item {
                Column(verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
                    SectionHeader(
                        title = "منتخب ویژه و تازه‌های انبار",
                        subtitle = "جدیدترین یراق‌آلات اورجینال آماده ارسال",
                        onActionClick = { onNavigateToShopCategory(null) },
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(featured, key = { it.id }) { product ->
                            ProductCard(
                                product = product,
                                layout = ProductCardLayout.CAROUSEL,
                                isWishlisted = product.id in vm.wishlistIds,
                                isOfflineMode = vm.networkStatus == NetworkStatus.OFFLINE,
                                onClick = { onNavigateToProduct(product.id) },
                                onToggleWishlist = { vm.toggleWishlist(product.id) },
                                onQuickAdd = { onNavigateToProduct(product.id) },
                            )
                        }
                    }
                }
            }

            // Special Offers & Campaigns Grid-like section
            val offers = vm.allProducts.filter { it.isSpecialOffer }
            if (offers.isNotEmpty()) item {
                Column(verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
                    SectionHeader(
                        title = "پیشنهادهای ویژه همکاران و مشتریان",
                        subtitle = "تخفیف‌های محدود روی اقلام پرمصرف کارگاهی",
                        onActionClick = { onNavigateToShopCategory(null) },
                    )
                    Column(
                        modifier = Modifier.padding(horizontal = IraniyaraghSpacing.lg),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        offers.forEach { product ->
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
                }
            }

            // Popular Brands Strip
            if (vm.brands.isNotEmpty()) item {
                Column(verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
                    SectionHeader(
                        title = "برندهای معتبر همکار",
                        actionLabel = null,
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        items(vm.brands.take(12), key = { it.id }) { brand ->
                            Surface(
                                onClick = {
                                    vm.clearAllShopFilters()
                                    vm.shopSelectedBrandIds = setOf(brand.id)
                                    onNavigateToShopCategory(null)
                                },
                                shape = MaterialTheme.shapes.medium,
                                color = MaterialTheme.colorScheme.surface,
                                border = BorderStroke(1.dp, brandColors.cardBorder),
                            ) {
                                Column(
                                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    verticalArrangement = Arrangement.spacedBy(2.dp),
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        Icon(Icons.Outlined.Verified, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(14.dp))
                                        Text(brand.nameFa, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                    }
                                    if (brand.nameEn != brand.nameFa || brand.originFa.isNotBlank()) Text(
                                        text = listOf(brand.nameEn, brand.originFa)
                                            .filter { it.isNotBlank() }
                                            .joinToString(" • "),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Personalized Recommendations
            val recommended = vm.recommendedProducts
            if (recommended.isNotEmpty()) item {
                Column(verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
                    SectionHeader(
                        title = "کالاهای منتخب برای مرور",
                        subtitle = "مروری بر محصولات کاتالوگ",
                        onActionClick = { onNavigateToShopCategory(null) },
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(recommended, key = { it.id }) { product ->
                            ProductCard(
                                product = product,
                                layout = ProductCardLayout.CAROUSEL,
                                isWishlisted = product.id in vm.wishlistIds,
                                isOfflineMode = vm.networkStatus == NetworkStatus.OFFLINE,
                                onClick = { onNavigateToProduct(product.id) },
                                onToggleWishlist = { vm.toggleWishlist(product.id) },
                                onQuickAdd = { onNavigateToProduct(product.id) },
                            )
                        }
                    }
                }
            }

            // Real category rows grow with the server catalogue, not a fixed list of demo categories.
            items(vm.categories.filter { !byCategory[it.id].isNullOrEmpty() }, key = { "category-row:" + it.id }) { category ->
                val products = byCategory[category.id].orEmpty()
                Column(verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
                    SectionHeader(title = category.nameFa, subtitle = "", actionLabel = "مشاهده دسته",
                        onActionClick = { onNavigateToShopCategory(category.id) })
                    if (products.isNotEmpty()) {
                        LazyRow(contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg),
                            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            items(products.take(8), key = { it.id }) { product ->
                                ProductCard(product = product, layout = ProductCardLayout.CAROUSEL,
                                    isWishlisted = product.id in vm.wishlistIds,
                                    isOfflineMode = vm.networkStatus == NetworkStatus.OFFLINE,
                                    onClick = { onNavigateToProduct(product.id) },
                                    onToggleWishlist = { vm.toggleWishlist(product.id) },
                                    onQuickAdd = { onNavigateToProduct(product.id) })
                            }
                        }
                    }
                }
            }

            // Educational Articles Carousel
            if (vm.articles.isNotEmpty()) item {
                Column(verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
                    SectionHeader(
                        title = "مجله فنی و راهنمای نصب",
                        subtitle = "استانداردهای اجرایی برای کابینت‌سازان و خریداران",
                        actionLabel = "همه مقالات",
                        onActionClick = onNavigateToArticlesList,
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(vm.articles, key = { it.id }) { article ->
                            ArticleCarouselCard(
                                article = article,
                                onClick = { onNavigateToArticle(article.id) },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CategoryPillCard(
    category: Category,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, IraniyaraghTheme.brandColors.cardBorder),
        modifier = Modifier.width(122.dp),
    ) {
        Column(
            modifier = Modifier.padding(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            CatalogImage(
                url = category.imageUrl,
                fallbackRes = category.imageRes,
                contentDescription = category.nameFa,
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(1.18f)
                    .clip(MaterialTheme.shapes.small),
            )
            Text(
                text = category.nameFa,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = "${category.productCount.toPersian()} کالا",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun ArticleCarouselCard(
    article: Article,
    onClick: () -> Unit,
) {
    Surface(
        onClick = onClick,
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, IraniyaraghTheme.brandColors.cardBorder),
        modifier = Modifier.width(268.dp),
    ) {
        Column {
            CatalogImage(
                url = article.coverUrl,
                contentDescription = article.coverAlt ?: article.titleFa,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(126.dp),
            )
            Column(
                modifier = Modifier.padding(IraniyaraghSpacing.md),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = article.categoryFa,
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.labelSmall,
                        color = IraniyaraghTheme.brandColors.bronze,
                    )
                    Text(
                        text = "مطالعه ${article.readMinutes.toPersian()} دقیقه",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Text(
                    text = article.titleFa,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.Bold,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    text = article.summaryFa,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

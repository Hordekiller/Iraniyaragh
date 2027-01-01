package com.agon.app.ui.screens

import android.content.Intent
import android.net.Uri

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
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
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material.icons.outlined.ZoomIn
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import com.agon.app.data.remote.EstimatedLine
import com.agon.app.data.remote.purchaseLabel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.agon.app.data.MAX_CART_LINE_QUANTITY
import com.agon.app.data.variantForSelection
import com.agon.app.data.formatToman
import com.agon.app.data.toAsciiDigits
import com.agon.app.data.toPersian
import com.agon.app.data.toPersianDigits
import com.agon.app.ui.components.CatalogImage
import com.agon.app.ui.components.DiscountBadge
import com.agon.app.ui.components.ErrorRecoveryCard
import com.agon.app.ui.components.PriceDisplay
import com.agon.app.ui.components.ProductCard
import com.agon.app.ui.components.ProductCardLayout
import com.agon.app.ui.components.SectionHeader
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ProductDetailScreen(
    productId: String,
    vm: AppViewModel,
    onBack: () -> Unit,
    onNavigateToProduct: (String) -> Unit,
    onNavigateToReviews: (String) -> Unit,
    onOpenComparison: () -> Unit,
    onAddToProject: () -> Unit,
) {
    LaunchedEffect(productId) { vm.loadProductDetail(productId) }

    val liveProduct = vm.detailProduct?.takeIf { it.id == productId || it.slug == productId }
    val product = liveProduct ?: vm.allProducts.find { it.id == productId || it.slug == productId }
    if (product == null) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .padding(IraniyaraghSpacing.lg),
            contentAlignment = Alignment.Center,
        ) {
            when {
                vm.productDetailLoading -> CircularProgressIndicator(color = MaterialTheme.colorScheme.primary)
                vm.productDetailErrorFa != null -> ErrorRecoveryCard(
                    title = "دریافت جزئیات کالا ناموفق بود",
                    description = vm.productDetailErrorFa ?: "دوباره تلاش کنید.",
                    onRetry = { vm.loadProductDetail(productId) },
                )
                else -> ErrorRecoveryCard(
                    title = "کالا یافت نشد",
                    description = "این محصول حذف شده یا هنوز بارگذاری نشده است.",
                    onRetry = onBack,
                )
            }
        }
        return
    }

    val brandColors = IraniyaraghTheme.brandColors
    var selectedVariantId by rememberSaveable(product.id) { mutableStateOf<String?>(null) }
    val selectedVariant = product.variantForSelection(selectedVariantId)
    val selectableVariants = product.variants.filter { it.id.isNotBlank() }
    val selectedSpecs = selectedVariant.technicalSpecs
    val context = LocalContext.current
    var quantityText by rememberSaveable(product.id) { mutableStateOf("1") }
    var showVariantSheet by remember { mutableStateOf(false) }
    var showZoomDialog by remember { mutableStateOf(false) }
    var activeTab by remember { mutableIntStateOf(0) }

    val validatedQuantity = quantityText.toAsciiDigits().toIntOrNull()?.takeIf { it in 1..MAX_CART_LINE_QUANTITY }
    val qtyInt = validatedQuantity ?: 1
    var pricingRetry by remember { mutableIntStateOf(0) }
    var pricing by remember(selectedVariant, validatedQuantity, vm.userProfile.isLoggedIn, pricingRetry) { mutableStateOf<EstimatedLine?>(null) }
    var pricingError by remember(selectedVariant, validatedQuantity, vm.userProfile.isLoggedIn, pricingRetry) { mutableStateOf(false) }
    LaunchedEffect(selectedVariant, validatedQuantity, vm.userProfile.isLoggedIn, pricingRetry) {
        if (validatedQuantity != null && selectedVariant.canAddToCart) {
            delay(450)
            try {
                pricing = vm.estimateQuantity(selectedVariant.id, validatedQuantity)
                pricingError = pricing == null
            } catch (cancelled: CancellationException) { throw cancelled }
              catch (_: Exception) { pricingError = true }
        }
    }
    val currentPrice = pricing?.current
    val isWishlisted = product.id in vm.wishlistIds
    val galleryCount = maxOf(product.imageUrls.size, product.images.size).coerceAtLeast(1)
    val pagerState = rememberPagerState(pageCount = { galleryCount })
    val relatedProducts = vm.detailRelatedProducts.ifEmpty {
        product.relatedProductIds.mapNotNull { rid -> vm.allProducts.find { it.id == rid } }
    }
    val feedback = vm.feedback
    LaunchedEffect(product.slug, vm.userProfile.isLoggedIn) { feedback.load(product.slug) }
    val reviewsPage = feedback.page?.takeIf { feedback.slug == product.slug }
    val tabLabels = buildList {
        if (selectedSpecs.isNotEmpty()) add("مشخصات فنی")
        if (product.descriptionFa.isNotBlank()) add("توضیحات")
        if (product.installationGuideFa.isNotBlank()) add("نصب و کاربرد")
    }
    LaunchedEffect(tabLabels.size) {
        if (activeTab >= tabLabels.size) activeTab = 0
    }

    Scaffold(
        topBar = {
            Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "بازگشت")
                    }
                    Text(
                        text = product.categoryFa,
                        modifier = Modifier.weight(1f),
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                    )
                    Row {
                        IconButton(onClick = { vm.toggleWishlist(product.id) }) {
                            Icon(
                                imageVector = if (isWishlisted) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder,
                                contentDescription = "علاقه‌مندی",
                                tint = if (isWishlisted) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                            )
                        }
                        IconButton(
                            enabled = product.slug.isNotBlank(),
                            onClick = {
                                val link = Uri.Builder().scheme("https").authority("iraniyaragh.com")
                                    .appendPath("products").appendPath(product.slug).build()
                                val share = Intent(Intent.ACTION_SEND).setType("text/plain")
                                    .putExtra(Intent.EXTRA_TEXT, link.toString())
                                context.startActivity(Intent.createChooser(share, null))
                            },
                        ) {
                            Icon(Icons.Outlined.Share, contentDescription = "اشتراک‌گذاری لینک محصول")
                        }
                    }
                }
            }
        },
        bottomBar = {
            Surface(
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 4.dp,
                border = BorderStroke(1.dp, brandColors.cardBorder),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = IraniyaraghSpacing.lg, vertical = IraniyaraghSpacing.md),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column {
                        Text(
                            text = when { validatedQuantity == null -> "تعداد معتبر وارد کنید"; currentPrice != null -> "جمع پس از تخفیف"; else -> "جمع پایه (${qtyInt.toPersian()} عدد)" },
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    Text(
                        text = if (validatedQuantity == null) "—" else currentPrice?.lineTotal?.purchaseLabel()
                            ?: if (selectedVariant.priceAvailable && selectedVariant.priceToman <= Long.MAX_VALUE / qtyInt)
                                formatToman(selectedVariant.priceToman * qtyInt) else "قیمت دریافت نشد",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    }
                    Button(
                        onClick = { vm.addToCart(product, selectedVariant, qtyInt) },
                        enabled = selectedVariant.canAddToCart && validatedQuantity != null && !vm.serverCartBusy,
                        shape = MaterialTheme.shapes.small,
                        modifier = Modifier.height(48.dp),
                    ) {
                        Text(
                            text = if (selectedVariant.canAddToCart) "افزودن به سبد خرید" else "غیرقابل خرید",
                            style = MaterialTheme.typography.labelLarge,
                        )
                    }
                }
            }
        },
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .background(MaterialTheme.colorScheme.background),
            contentPadding = PaddingValues(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.lg),
        ) {
            // Image Gallery with Zoom trigger & pagination
            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(290.dp)
                        .background(MaterialTheme.colorScheme.surfaceVariant),
                ) {
                    HorizontalPager(state = pagerState, modifier = Modifier.fillMaxSize()) { page ->
                        CatalogImage(
                            url = product.imageUrls.getOrNull(page),
                            fallbackRes = product.images.getOrNull(page),
                            contentDescription = product.titleFa,
                            modifier = Modifier
                                .fillMaxSize()
                                .clickable { showZoomDialog = true },
                        )
                    }
                    if (selectedVariant.discountPercent > 0) {
                        DiscountBadge(
                            percent = selectedVariant.discountPercent,
                            modifier = Modifier
                                .align(Alignment.TopStart)
                                .padding(14.dp),
                        )
                    }
                    Surface(
                        onClick = { showZoomDialog = true },
                        shape = CircleShape,
                        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.88f),
                        modifier = Modifier
                            .align(Alignment.BottomEnd)
                            .padding(12.dp),
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Icon(Icons.Outlined.ZoomIn, contentDescription = null, modifier = Modifier.size(16.dp))
                            Text("بزرگ‌نمایی", style = MaterialTheme.typography.labelSmall)
                        }
                    }
                    Surface(
                        shape = RoundedCornerShape(8.dp),
                        color = Color.Black.copy(alpha = 0.55f),
                        modifier = Modifier
                            .align(Alignment.BottomStart)
                            .padding(12.dp),
                    ) {
                        Text(
                            text = "${(pagerState.currentPage + 1).toPersian()} / ${galleryCount.toPersian()}",
                            style = MaterialTheme.typography.labelSmall,
                            color = Color.White,
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        )
                    }
                }
            }

            // Title, Brand, SKU, Rating, Price
            item {
                Column(
                    modifier = Modifier.padding(horizontal = IraniyaraghSpacing.lg),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(product.brandFa, style = MaterialTheme.typography.labelLarge, color = brandColors.bronze)
                        selectedVariant.sku?.let { sku ->
                            Text("کد فنی: $sku", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }

                    Text(
                        text = product.titleFa,
                        style = MaterialTheme.typography.headlineSmall,
                        fontWeight = FontWeight.Bold,
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier.clickable { onNavigateToReviews(product.id) },
                        ) {
                            Icon(Icons.Filled.Star, contentDescription = null, tint = brandColors.bronze, modifier = Modifier.size(18.dp))
                            Text(
                                text = reviewsPage?.summary?.let { stats ->
                                    stats.average?.let { "${it.toString().toPersianDigits()} (${stats.count.toPersian()} دیدگاه)" }
                                        ?: "بدون امتیاز"
                                } ?: "دیدگاه‌ها",
                                style = MaterialTheme.typography.bodySmall,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                        Surface(
                            shape = RoundedCornerShape(6.dp),
                            color = if (selectedVariant.isAvailable) brandColors.successContainer else MaterialTheme.colorScheme.errorContainer,
                        ) {
                            Text(
                                text = selectedVariant.availabilityStatus.labelFa,
                                style = MaterialTheme.typography.labelSmall,
                                color = if (selectedVariant.isAvailable) brandColors.success else MaterialTheme.colorScheme.error,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                    }

                    HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(if (currentPrice != null) "قیمت پایه:" else "قیمت واحد:", style = MaterialTheme.typography.bodyMedium)
                        PriceDisplay(
                            priceToman = selectedVariant.priceToman,
                            previousPriceToman = selectedVariant.previousPriceToman,
                            priceAvailable = selectedVariant.priceAvailable,
                        )
                    }
                }
            }

            // Variant Selector Card (Opens Native Bottom Sheet)
            item {
                Surface(
                    onClick = { showVariantSheet = true },
                    enabled = selectableVariants.isNotEmpty(),
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = IraniyaraghSpacing.lg),
                ) {
                    Row(
                        modifier = Modifier.padding(IraniyaraghSpacing.md),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("سایز / مدل انتخابی: ${selectedVariant.labelFa}", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                            val options = listOf(selectedVariant.colorNameFa, selectedVariant.sizeSpec)
                                .filter(String::isNotBlank).distinct().joinToString(" • ")
                            if (options.isNotBlank()) {
                                Text(options, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                        if (selectableVariants.isNotEmpty()) {
                            Text("تغییر تنوع", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                        }
                    }
                }
            }

            if (pricingError) item {
                TextButton(onClick = { pricingRetry++ }) { Text("بررسی تخفیف انجام نشد • تلاش دوباره") }
            }
            if (currentPrice != null || !pricing?.tiers.isNullOrEmpty()) item {
                Surface(shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.primaryContainer) {
                    Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(if (!pricing?.tiers.isNullOrEmpty()) "تخفیف پلکانی" else "قیمت همکاری", fontWeight = FontWeight.Bold)
                        currentPrice?.let { point ->
                            Text("جمع این تعداد: " + point.lineTotal.purchaseLabel(), fontWeight = FontWeight.Bold)
                            point.unitPrice?.let { Text("هر واحد: " + it.purchaseLabel()) }
                            Text(if (point.trade) "صرفه‌جویی همکاری: " + point.tradeSaving.purchaseLabel()
                                else "صرفه‌جویی پلکانی: " + point.tierSaving.purchaseLabel())
                        }
                        pricing?.tiers.orEmpty().forEach { tier ->
                            OutlinedButton(onClick = { quantityText = tier.quantity.toString() }, modifier = Modifier.fillMaxWidth()) {
                                Text(tier.quantity.toPersian() + " عدد • " +
                                    (tier.unitPrice?.let { "هر واحد " + it.purchaseLabel() } ?: ("جمع " + tier.lineTotal.purchaseLabel())) +
                                    if (tier.quantity == qtyInt) " • انتخاب‌شده" else "")
                            }
                        }
                        Text("مبلغ نهایی با بررسی سبد حساب و روش ارسال مشخص می‌شود.", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            // Direct Numeric Quantity Entry (Retail + Wholesale Installers)
            item {
                Surface(
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = IraniyaraghSpacing.lg),
                ) {
                    Column(
                        modifier = Modifier.padding(IraniyaraghSpacing.md),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text("تعداد سفارش (پشتیبانی از خرید عمده و کارگاهی)", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            OutlinedButton(
                                onClick = {
                                    val next = (qtyInt - 1).coerceAtLeast(1)
                                    quantityText = next.toString()
                                },
                                modifier = Modifier.size(48.dp),
                                contentPadding = PaddingValues(0.dp),
                            ) {
                                Icon(Icons.Filled.Remove, contentDescription = "کاهش")
                            }

                            OutlinedTextField(
                                value = quantityText,
                                onValueChange = { input ->
                                    val clean = input.toAsciiDigits().filter { it in '0'..'9' }.take(6)
                                    quantityText = clean
                                },
                                singleLine = true,
                                textStyle = MaterialTheme.typography.titleMedium.copy(textAlign = TextAlign.Center),
                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                modifier = Modifier.weight(1f),
                                suffix = { Text("عدد") },
                            )

                            OutlinedButton(
                                onClick = {
                                    val max = MAX_CART_LINE_QUANTITY
                                    val next = (qtyInt + 1).coerceAtMost(max)
                                    quantityText = next.toString()
                                },
                                modifier = Modifier.size(48.dp),
                                contentPadding = PaddingValues(0.dp),
                            ) {
                                Icon(Icons.Filled.Add, contentDescription = "افزایش")
                            }
                        }

                        // Quick bulk presets
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf(10, 25, 50, 100).forEach { preset ->
                                val enabled = selectedVariant.canAddToCart
                                Surface(
                                    onClick = { if (enabled) quantityText = preset.toString() },
                                    enabled = enabled,
                                    shape = RoundedCornerShape(8.dp),
                                    color = if (qtyInt == preset) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                                ) {
                                    Text(
                                        text = "${preset.toPersian()} عدد",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = if (enabled) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.45f),
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Warranty Badge
            if (product.warrantyFa != null) {
                item {
                    Surface(
                        shape = MaterialTheme.shapes.medium,
                        color = brandColors.successContainer.copy(alpha = 0.6f),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = IraniyaraghSpacing.lg),
                    ) {
                        Row(
                            modifier = Modifier.padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(Icons.Outlined.VerifiedUser, contentDescription = null, tint = brandColors.success)
                            Text(product.warrantyFa, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }

            // Technical Specs, Description & Installation Tabs
            if (tabLabels.isNotEmpty()) {
                item {
                    Column(modifier = Modifier.padding(horizontal = IraniyaraghSpacing.lg)) {
                        TabRow(selectedTabIndex = activeTab.coerceIn(0, tabLabels.lastIndex)) {
                            tabLabels.forEachIndexed { index, label ->
                                Tab(
                                    selected = activeTab == index,
                                    onClick = { activeTab = index },
                                    text = { Text(label) },
                                )
                            }
                        }
                        Spacer(Modifier.height(12.dp))
                        when (tabLabels.getOrNull(activeTab)) {
                            "مشخصات فنی" -> {
                                Surface(
                                    shape = MaterialTheme.shapes.medium,
                                    color = MaterialTheme.colorScheme.surface,
                                    border = BorderStroke(1.dp, brandColors.cardBorder),
                                ) {
                                    Column {
                                        selectedSpecs.forEachIndexed { idx, spec ->
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .padding(horizontal = 14.dp, vertical = 10.dp),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                            ) {
                                                Text(spec.keyFa, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                                Text(spec.valueFa, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                                            }
                                            if (idx < selectedSpecs.lastIndex) {
                                                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                                            }
                                        }
                                    }
                                }
                            }
                            "توضیحات" -> {
                                Text(product.descriptionFa, style = MaterialTheme.typography.bodyLarge)
                            }
                            "نصب و کاربرد" -> {
                                Surface(
                                    shape = MaterialTheme.shapes.medium,
                                    color = MaterialTheme.colorScheme.surfaceVariant,
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Row(
                                        modifier = Modifier.padding(14.dp),
                                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                                        verticalAlignment = Alignment.Top,
                                    ) {
                                        Icon(Icons.Outlined.Build, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                        Text(product.installationGuideFa, style = MaterialTheme.typography.bodyMedium)
                                    }
                                }
                            }
                        }
                    }
                }
            }

            item {
                Column(Modifier.fillMaxWidth().padding(horizontal = IraniyaraghSpacing.lg),
                    verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (com.agon.app.data.remote.validCompareSlug(product.slug)) {
                        OutlinedButton(onClick = { vm.compare.toggle(product.slug) },modifier = Modifier.fillMaxWidth()) {
                            Text(if(product.slug in vm.compare.slugs) "حذف از مقایسه" else "افزودن به مقایسه")
                        }
                        if (vm.compare.slugs.isNotEmpty()) TextButton(onClick = onOpenComparison) {
                            Text("مشاهدهٔ مقایسه (${vm.compare.slugs.size.toPersian()} کالا)")
                        }
                    }
                    if (vm.userProfile.isLoggedIn && selectedVariant.id.isNotBlank()) OutlinedButton(
                        enabled = validatedQuantity != null && !vm.planner.busy,modifier = Modifier.fillMaxWidth(),onClick = {
                            validatedQuantity?.let {
                                vm.planner.select(product.titleFa + " • " + selectedVariant.labelFa,selectedVariant.id,it)
                                onAddToProject()
                            }
                        }) { Text("ذخیرهٔ مدل و تعداد در لیست پروژه") }
                }
            }

            // Reviews Preview Section
            item {
                Column(
                    modifier = Modifier.padding(horizontal = IraniyaraghSpacing.lg),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("دیدگاه خریداران و نصاب‌ها", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        TextButton(onClick = { onNavigateToReviews(product.id) }) {
                            Text("مشاهده و ثبت دیدگاه")
                        }
                    }
                    if (feedback.loading && reviewsPage == null) androidx.compose.material3.LinearProgressIndicator(Modifier.fillMaxWidth())
                    if (feedback.failed && reviewsPage == null) {
                        TextButton(onClick = { feedback.load(product.slug, force = true) }) { Text("تلاش دوباره برای دریافت دیدگاه‌ها") }
                    }
                    if (reviewsPage?.summary?.count == 0) Text("هنوز دیدگاهی منتشر نشده است.")
                    reviewsPage?.items?.take(2)?.forEach { CustomerComment(it) }
                }
            }

            // Related & Compatible Products
            if (relatedProducts.isNotEmpty()) {
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
                        SectionHeader(title = "محصولات مرتبط و مکمل نصب", actionLabel = null)
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = IraniyaraghSpacing.lg),
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(relatedProducts, key = { it.id }) { rel ->
                                ProductCard(
                                    product = rel,
                                    layout = ProductCardLayout.CAROUSEL,
                                    isWishlisted = rel.id in vm.wishlistIds,
                                    onClick = { onNavigateToProduct(rel.id) },
                                    onToggleWishlist = { vm.toggleWishlist(rel.id) },
                                    onQuickAdd = { onNavigateToProduct(rel.id) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    // Native Variant Selection Bottom Sheet
    if (showVariantSheet && selectableVariants.isNotEmpty()) {
        ModalBottomSheet(
            onDismissRequest = { showVariantSheet = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        ) {
            LazyColumn(
                modifier = Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(IraniyaraghSpacing.lg),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                item {
                    Text("انتخاب مدل، سایز و رنگ", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                }
                items(selectableVariants, key = { it.id }) { variant ->
                    val isSelected = variant.id == selectedVariant.id
                    Surface(
                        onClick = {
                            // Inspect the exact model independently of whether it is purchasable.
                            selectedVariantId = variant.id
                            showVariantSheet = false
                        },
                        modifier = Modifier.fillMaxWidth().semantics { selected = isSelected },
                        shape = MaterialTheme.shapes.medium,
                        color = if (isSelected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface,
                        border = BorderStroke(
                            width = if (isSelected) 1.5.dp else 1.dp,
                            color = if (isSelected) MaterialTheme.colorScheme.primary else brandColors.cardBorder,
                        ),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth().padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(variant.labelFa, style = MaterialTheme.typography.titleSmall)
                                val optionSummary = listOf(variant.colorNameFa, variant.sizeSpec, variant.availabilityStatus.labelFa)
                                    .filter(String::isNotBlank).distinct().joinToString(" • ")
                                Text(optionSummary, style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(
                                    text = if (variant.priceAvailable) formatToman(variant.priceToman) else "قیمت دریافت نشد",
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.Bold,
                                )
                                if (isSelected) {
                                    Icon(Icons.Filled.Check, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Pinch-to-Zoom Fullscreen Gallery Dialog
    if (showZoomDialog) {
        Dialog(
            onDismissRequest = { showZoomDialog = false },
            properties = DialogProperties(usePlatformDefaultWidth = false),
        ) {
            var scale by remember { mutableFloatStateOf(1f) }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black),
            ) {
                CatalogImage(
                    url = product.imageUrls.getOrNull(pagerState.currentPage),
                    fallbackRes = product.images.getOrNull(pagerState.currentPage),
                    contentDescription = product.titleFa,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(Unit) {
                            detectTransformGestures { _, _, zoom, _ ->
                                scale = (scale * zoom).coerceIn(1f, 3.5f)
                            }
                        }
                        .graphicsLayer(scaleX = scale, scaleY = scale),
                )
                IconButton(
                    onClick = { showZoomDialog = false },
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(16.dp),
                ) {
                    Icon(Icons.Filled.Close, contentDescription = "بستن", tint = Color.White)
                }
                Text(
                    text = "برای بزرگ‌نمایی با دو انگشت زوم کنید",
                    style = MaterialTheme.typography.labelMedium,
                    color = Color.White.copy(alpha = 0.8f),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(24.dp),
                )
            }
        }
    }
}

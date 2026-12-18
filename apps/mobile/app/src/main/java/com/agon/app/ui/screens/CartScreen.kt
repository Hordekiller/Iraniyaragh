package com.agon.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.LocalOffer
import androidx.compose.material.icons.outlined.ShoppingBag
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.agon.app.data.CartItem
import com.agon.app.data.NetworkStatus
import com.agon.app.data.formatToman
import com.agon.app.data.remote.NATIVE_LINE_LIMIT
import com.agon.app.data.remote.purchaseLabel
import com.agon.app.data.toAsciiDigits
import com.agon.app.data.toPersian
import com.agon.app.ui.components.CatalogImage
import com.agon.app.ui.components.EmptyStateCard
import com.agon.app.ui.components.NetworkStatusBanner
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

@Composable
fun CartScreen(
    vm: AppViewModel,
    onNavigateToProduct: (String) -> Unit,
    onNavigateToShop: () -> Unit,
    onNavigateToCheckout: () -> Unit,
    onNavigateToProjects: () -> Unit,
) {
    if (vm.userProfile.isLoggedIn) {
        CustomerCartScreen(vm, onNavigateToShop, onNavigateToCheckout, onNavigateToProjects)
        return
    }
    val brandColors = IraniyaraghTheme.brandColors
    var couponInput by remember { mutableStateOf(vm.appliedCouponCode ?: "") }
    val isOffline = vm.networkStatus == NetworkStatus.OFFLINE

    Scaffold(
        topBar = {
            Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
                Column {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = IraniyaraghSpacing.lg, vertical = IraniyaraghSpacing.md),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column {
                            Text("سبد خرید", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                            Text(
                                text = "${vm.cartItems.size.toPersian()} ردیف کالا (${vm.cartItems.sumOf { it.quantity }.toPersian()} عدد)",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }

                    }
                    NetworkStatusBanner(
                        status = vm.networkStatus,
                        onRetry = { vm.updateNetworkStatus(NetworkStatus.ONLINE) },
                    )
                    HorizontalDivider()
                }
            }
        },
        bottomBar = {
            if (vm.cartItems.isNotEmpty()) {
                Surface(
                    color = MaterialTheme.colorScheme.surface,
                    tonalElevation = 4.dp,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = IraniyaraghSpacing.lg, vertical = IraniyaraghSpacing.md),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column {
                            Text("برآورد قیمت کالا:", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(
                                text = formatToman(vm.cartFinalTotal()),
                                style = MaterialTheme.typography.titleLarge,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.primary,
                            )
                        }
                        Button(
                            onClick = onNavigateToCheckout,
                            enabled = !isOffline,
                            shape = MaterialTheme.shapes.small,
                            modifier = Modifier.height(48.dp),
                        ) {
                            Text(if (isOffline) "در حالت آفلاین غیرفعال" else "ادامه و ثبت سفارش")
                        }
                    }
                }
            }
        },
    ) { innerPadding ->
        if (vm.cartItems.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .padding(IraniyaraghSpacing.lg),
                verticalArrangement = Arrangement.Center,
            ) {
                EmptyStateCard(
                    icon = Icons.Outlined.ShoppingBag,
                    title = "سبد خرید شما خالی است",
                    description = "برای شروع خرید یراق‌آلات کابینت، لولا، ریل کشو یا تجهیزات کمد به فروشگاه مراجعه کنید.",
                    actionLabel = "مشاهده محصولات فروشگاه",
                    onAction = onNavigateToShop,
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
                    .background(MaterialTheme.colorScheme.background),
                contentPadding = PaddingValues(IraniyaraghSpacing.lg),
                verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
            ) {
                // Price or Stock Change Banner
                if (vm.cartHasPriceOrStockWarning) {
                    item {
                        Surface(
                            shape = MaterialTheme.shapes.medium,
                            color = brandColors.warningContainer,
                            border = BorderStroke(1.dp, brandColors.warning.copy(alpha = 0.4f)),
                        ) {
                            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                    Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = brandColors.warning)
                                    Text("تغییر قیمت یا موجودی در انبار مرکزی", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                }
                                Text("لطفاً هشدارهای قیمت/موجودی درج‌شده روی کالاها را بررسی و تایید نمایید.", style = MaterialTheme.typography.bodySmall)
                                TextButton(onClick = { vm.acknowledgeCartWarnings() }) {
                                    Text("تایید و به‌روزرسانی سبد")
                                }
                            }
                        }
                    }
                }

                // Cart Items
                items(vm.cartItems, key = { it.id }) { item ->
                    CartItemRow(
                        item = item,
                        onOpenProduct = { onNavigateToProduct(item.product.id) },
                        onQuantityChange = { vm.updateCartQuantity(item.id, it) },
                        onRemove = { vm.removeFromCart(item.id) },
                    )
                }

                // Coupon Entry
                item {
                    Surface(
                        shape = MaterialTheme.shapes.medium,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, brandColors.cardBorder),
                    ) {
                        Column(
                            modifier = Modifier.padding(IraniyaraghSpacing.md),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Outlined.LocalOffer, contentDescription = null, tint = brandColors.bronze, modifier = Modifier.size(18.dp))
                                Text("کد تخفیف", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            }
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                OutlinedTextField(
                                    value = couponInput,
                                    onValueChange = { couponInput = it },
                                    placeholder = { Text("کد تخفیف را وارد کنید") },
                                    singleLine = true,
                                    isError = vm.couponErrorFa != null,
                                    modifier = Modifier.weight(1f),
                                )
                                if (vm.appliedCouponCode != null) {
                                    OutlinedButton(onClick = {
                                        vm.removeCoupon()
                                        couponInput = ""
                                    }) {
                                        Text("حذف")
                                    }
                                } else {
                                    Button(onClick = { vm.applyCoupon(couponInput) }) {
                                        Text("اعمال")
                                    }
                                }
                            }
                            if (vm.couponErrorFa != null) {
                                Text(vm.couponErrorFa!!, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                            }
                            if (vm.appliedCouponCode != null) {
                                Text(
                                    text = "تخفیف ${vm.appliedCouponCode} اعمال شد (${formatToman(vm.cartCouponDiscount())} کسر گردید)",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = brandColors.success,
                                )
                            }
                        }
                    }
                }

                // Financial Summary
                item {
                    Surface(
                        shape = MaterialTheme.shapes.medium,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, brandColors.cardBorder),
                    ) {
                        Column(
                            modifier = Modifier.padding(IraniyaraghSpacing.lg),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text("جزئیات صورت‌حساب", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            HorizontalDivider()
                            CartCostRow("جمع کل کالاها", formatToman(vm.cartSubtotal()))
                            if (vm.cartProductSavings() > 0) {
                                CartCostRow("سود شما از تخفیف کالاها", formatToman(vm.cartProductSavings()), valueColor = brandColors.success)
                            }
                            if (vm.cartCouponDiscount() > 0) {
                                CartCostRow("تخفیف کد (${vm.appliedCouponCode})", "- ${formatToman(vm.cartCouponDiscount())}", valueColor = brandColors.success)
                            }
                            CartCostRow("هزینه ارسال", "پس از مشخص شدن نشانی در سایت")
                            HorizontalDivider()
                            CartCostRow("برآورد اقلام بدون ارسال", formatToman(vm.cartSubtotal()), isTotal = true)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CartItemRow(
    item: CartItem,
    onOpenProduct: () -> Unit,
    onQuantityChange: (Int) -> Unit,
    onRemove: () -> Unit,
) {
    val brandColors = IraniyaraghTheme.brandColors
    var qtyText by remember(item.quantity) { mutableStateOf(item.quantity.toString()) }

    Surface(
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, brandColors.cardBorder),
    ) {
        Column(modifier = Modifier.padding(IraniyaraghSpacing.md), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Surface(onClick = onOpenProduct, shape = MaterialTheme.shapes.small) {
                    CatalogImage(
                        url = item.product.imageUrls.firstOrNull(),
                        fallbackRes = item.product.images.firstOrNull(),
                        contentDescription = item.product.titleFa,
                        modifier = Modifier
                            .size(80.dp)
                            .clip(MaterialTheme.shapes.small),
                    )
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = item.product.titleFa,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = "${item.variant.labelFa} • ${item.variant.colorNameFa}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        text = "قیمت واحد: ${formatToman(item.variant.priceToman)}",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary,
                    )
                }
                IconButton(onClick = onRemove) {
                    Icon(Icons.Outlined.DeleteOutline, contentDescription = "حذف", tint = MaterialTheme.colorScheme.error)
                }
            }

            if (item.priceWarningFa != null || item.stockWarningFa != null) {
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = brandColors.warningContainer,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = listOfNotNull(item.priceWarningFa, item.stockWarningFa).joinToString(" • "),
                        style = MaterialTheme.typography.labelSmall,
                        color = brandColors.onWarningContainer,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(
                        onClick = { onQuantityChange(item.quantity - 1) },
                        modifier = Modifier.size(40.dp),
                        contentPadding = PaddingValues(0.dp),
                    ) {
                        Icon(Icons.Filled.Remove, contentDescription = "کاهش", modifier = Modifier.size(16.dp))
                    }
                    OutlinedTextField(
                        value = qtyText,
                        onValueChange = { raw ->
                            val clean = raw.toAsciiDigits().filter { it.isDigit() }.take(4)
                            qtyText = clean
                            clean.toIntOrNull()?.let { if (it > 0) onQuantityChange(it) }
                        },
                        singleLine = true,
                        textStyle = MaterialTheme.typography.bodyMedium.copy(textAlign = TextAlign.Center),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.width(74.dp),
                    )
                    OutlinedButton(
                        onClick = { onQuantityChange(item.quantity + 1) },
                        modifier = Modifier.size(40.dp),
                        contentPadding = PaddingValues(0.dp),
                    ) {
                        Icon(Icons.Filled.Add, contentDescription = "افزایش", modifier = Modifier.size(16.dp))
                    }
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("جمع ردیف", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(formatToman(item.lineTotalToman), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun CartCostRow(
    label: String,
    value: String,
    valueColor: androidx.compose.ui.graphics.Color = MaterialTheme.colorScheme.onSurface,
    isTotal: Boolean = false,
) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = if (isTotal) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyMedium, fontWeight = if (isTotal) FontWeight.Bold else FontWeight.Normal)
        Text(value, style = if (isTotal) MaterialTheme.typography.titleLarge else MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Bold, color = if (isTotal) MaterialTheme.colorScheme.primary else valueColor)
    }
}


@Composable
internal fun GuestCartTransfer(vm: AppViewModel) {
    Surface(tonalElevation = 2.dp, shape = MaterialTheme.shapes.medium) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("انتقال سبد مهمان به حساب", fontWeight = FontWeight.Bold)
            Text("تعدادهای زیر به اقلام فعلی حساب اضافه می‌شود. قیمت و موجودی را سایت تأیید می‌کند.")
            vm.cartItems.forEach { line ->
                Text(line.product.titleFa + " • " + line.variant.labelFa + " • " + line.quantity.toPersian() + " عدد")
            }
            Button(onClick = vm::mergeGuestCart, enabled = !vm.serverCartBusy && !vm.pendingCheckout &&
                vm.serverCartErrorFa == null && vm.serverCart != null) {
                Text("افزودن اقلام به سبد حساب")
            }
        }
    }
}

@Composable
private fun CustomerCartScreen(vm: AppViewModel, onShop: () -> Unit, onCheckout: () -> Unit, onProjects: () ->Unit) {
    LaunchedEffect(Unit) { vm.refreshOfficialCart() }
    val cart = vm.serverCart
    Scaffold(
        topBar = { Text("سبد خرید", Modifier.padding(16.dp), style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold) },
        bottomBar = {
            if (cart != null && cart.lines.isNotEmpty()) {
                Surface(tonalElevation = 4.dp) {
                    Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically) {
                        Text((cart.promotion?.payable ?: cart.quote.total).purchaseLabel(), fontWeight = FontWeight.Bold)
                        Button(enabled = !vm.serverCartBusy && vm.serverCartErrorFa == null &&
                            cart.lines.none { it.quantity > it.available }, onClick = onCheckout) { Text("ادامه و ثبت سفارش") }
                    }
                }
            }
        },
    ) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding), contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { TextButton(onClick=onProjects) { Text("ذخیرهٔ سبد در لیست پروژه") } }
            if (vm.cartItems.isNotEmpty()) item {
                GuestCartTransfer(vm)
            }
            if (vm.serverCartBusy) item { Text("در حال دریافت سبد سایت…") }
            if (vm.serverCartErrorFa != null) item {
                Text(vm.serverCartErrorFa.orEmpty(), color = MaterialTheme.colorScheme.error)
                TextButton(onClick = { vm.refreshOfficialCart() }, enabled = !vm.serverCartBusy) { Text("دریافت دوباره سبد") }
            }
            if (cart?.lines?.isEmpty() == true && vm.serverCartErrorFa == null) item {
                EmptyStateCard(Icons.Outlined.ShoppingBag, "سبد حساب خالی است", "برای خرید ابتدا کالا اضافه کنید.",
                    actionLabel = "مشاهده فروشگاه", onAction = onShop)
            }
            items(cart?.lines.orEmpty(), key = { it.variantId }) { line ->
                Surface(shape = MaterialTheme.shapes.medium, border = BorderStroke(1.dp, IraniyaraghTheme.brandColors.cardBorder)) {
                    Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        Text(line.title, fontWeight = FontWeight.Bold)
                        Text(line.sku, style = MaterialTheme.typography.labelSmall)
                        Text("قیمت واحد: " + line.unitPrice.purchaseLabel())
                        Text("جمع ردیف: " + line.lineTotal.purchaseLabel())
                        if (line.quantity > line.available) Text("این تعداد موجود نیست.", color = MaterialTheme.colorScheme.error)
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            TextButton(onClick = { vm.setCustomerCartLine(line, line.quantity - 1) },
                                enabled = !vm.serverCartBusy && vm.serverCartErrorFa == null && line.quantity > 1) { Text("کمتر") }
                            Text(line.quantity.toPersian())
                            TextButton(onClick = { vm.setCustomerCartLine(line, line.quantity + 1) },
                                enabled = !vm.serverCartBusy && vm.serverCartErrorFa == null && line.quantity < minOf(line.available, NATIVE_LINE_LIMIT)) { Text("بیشتر") }
                            TextButton(onClick = { vm.setCustomerCartLine(line, 0) },
                                enabled = !vm.serverCartBusy && vm.serverCartErrorFa == null) { Text("حذف") }
                        }
                    }
                }
            }
            if (cart != null && cart.lines.isNotEmpty()) item {
                Text("جمع کالاها: " + cart.quote.subtotal.purchaseLabel())
                if (cart.promotion != null) Text("تخفیف کالا: " + cart.promotion.itemDiscount.purchaseLabel())
                Text("هزینه ارسال با انتخاب نشانی و روش ارسال مشخص می‌شود.", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

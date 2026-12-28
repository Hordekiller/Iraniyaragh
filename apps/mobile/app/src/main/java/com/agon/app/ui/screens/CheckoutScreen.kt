package com.agon.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.agon.app.data.remote.deliveryAddress
import com.agon.app.data.remote.savedDestination
import com.agon.app.data.remote.purchaseLabel
import com.agon.app.data.remote.totalFor
import com.agon.app.data.remote.isQuoteCurrent
import com.agon.app.data.remote.nextExpiryCheckMillis
import com.agon.app.data.remote.MoneyDto
import com.agon.app.data.remote.NativeRedemptionOption
import com.agon.app.data.remote.nonnegativeRial
import com.agon.app.data.toPersian
import com.agon.app.data.toPersianDigits
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel
import kotlinx.coroutines.delay

@Composable
fun CheckoutScreen(vm: AppViewModel, onBack: () -> Unit, onNavigateToAuth: () -> Unit,
    onOrderCreated: (String) -> Unit, onOpenOrders: () -> Unit) {
    val checkoutAccount = vm.userProfile.mobile.takeIf { vm.userProfile.isLoggedIn }
    LaunchedEffect(checkoutAccount) {
        if (checkoutAccount != null) {
            vm.resetOfficialQuote()
            vm.prepareNativeCheckout()
        }
    }
    val current = vm.officialQuote
    val serverCart = vm.serverCart
    var nowMillis by remember(current, serverCart?.id, serverCart?.version) { mutableStateOf(System.currentTimeMillis()) }
    LaunchedEffect(current, serverCart?.id, serverCart?.version) {
        while (current != null) {
            nowMillis = System.currentTimeMillis()
            val wait = current.nextExpiryCheckMillis(serverCart, nowMillis) ?: break
            delay(wait)
        }
    }
    var quoteId by remember(checkoutAccount, current) { mutableStateOf<String?>(null) }
    val geography = vm.deliveryGeography
    var provinceId by remember(checkoutAccount, geography?.version) { mutableStateOf("") }
    var cityId by remember(checkoutAccount, geography?.version) { mutableStateOf("") }
    // Address and recipient drafts are view-local; they must never carry to a different account.
    var address by remember(checkoutAccount) { mutableStateOf("") }
    var postal by remember(checkoutAccount) { mutableStateOf("") }
    var recipient by remember(checkoutAccount) { mutableStateOf("") }
    var mobile by remember(checkoutAccount) { mutableStateOf("") }
    var localError by remember(checkoutAccount) { mutableStateOf<String?>(null) }
    val province = geography?.provinces?.singleOrNull { it.id == provinceId }
    val quote = current?.shipping?.singleOrNull { it.quoteId == quoteId }
    val redemptions = vm.redemptionOptions?.takeIf { it.quoteId == quoteId }?.options
    var selectedRedemption by remember(checkoutAccount, current, quoteId, redemptions) { mutableStateOf<String?>(null) }
    val locked = vm.serverCartBusy || vm.pendingCheckout

    Scaffold(topBar = {
        Surface(tonalElevation = 1.dp) {
            Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowForward, "بازگشت") }
                Text("ثبت سفارش و پرداخت", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
            }
        }
    }) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding), contentPadding = PaddingValues(IraniyaraghSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
            if (!vm.userProfile.isLoggedIn) item {
                Text("برای ثبت و پرداخت سفارش وارد حساب ایرانی یراق شوید. بعد از ورود می‌توانید اقلام سبد مهمان را هم به حساب اضافه کنید.")
                Button(onClick = onNavigateToAuth) { Text("ورود به حساب") }
            } else if (vm.pendingCheckout) item {
                Text("یک درخواست ثبت سفارش در انتظار تأیید است. این دکمه همان درخواست قبلی را پیگیری می‌کند.")
                Button(onClick = { vm.createNativeOrder(null, onOrderCreated) }, enabled = !vm.serverCartBusy) {
                    Text("پیگیری ثبت سفارش قبلی")
                }
                TextButton(onClick = onOpenOrders) { Text("سفارش‌های حساب") }
            } else if (vm.cartItems.isNotEmpty() && vm.serverCart?.lines?.isEmpty() == true) item {
                GuestCartTransfer(vm)
            } else if (vm.serverCart?.lines?.isEmpty() == true) item {
                Text("سبد خرید حساب خالی است. کالاها را بعد از ورود به سبد حساب اضافه کنید.")
                TextButton(onClick = onBack) { Text("بازگشت به سبد") }
            } else if (current == null) {
                item {
                    if (vm.cartItems.isNotEmpty()) GuestCartTransfer(vm)
                    Text("۱. نشانی تحویل", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                    if (geography == null) {
                        Text(if (vm.serverCartBusy) "در حال دریافت مناطق ارسال…" else "مناطق ارسال از سایت دریافت نشد.")
                        TextButton(enabled = !locked, onClick = { vm.prepareNativeCheckout() }) { Text("تلاش دوباره") }
                    }
                }
                if (geography != null) {
                    items(vm.addresses, key = { "address-" + it.id }) { saved ->
                        OutlinedButton(enabled = !locked, onClick = {
                            address = saved.fullAddressFa
                            postal = saved.postalCode
                            recipient = saved.recipientNameFa
                            mobile = saved.mobile
                            val matched = geography.savedDestination(saved.provinceCode, saved.cityFa)
                            provinceId = matched?.provinceId.orEmpty()
                            cityId = matched?.cityId.orEmpty()
                            localError = if (matched == null) "برای این نشانی، استان و شهر را دوباره انتخاب کنید." else null
                        }) { Text("استفاده از نشانی ${saved.titleFa}") }
                    }
                    item {
                        SelectionRow("استان", province?.name, geography.provinces.map { it.id to it.name }, !locked) {
                            provinceId = it
                            cityId = ""
                        }
                    }
                    item {
                        SelectionRow("شهر", province?.cities?.singleOrNull { it.id == cityId }?.selectionLabel(),
                            province?.cities.orEmpty().map { it.id to it.selectionLabel() }, !locked && province != null) {
                            cityId = it
                            localError = null
                        }
                    }
                    item { OutlinedTextField(address, { address = it.take(500) }, Modifier.fillMaxWidth(), enabled = !locked, label = { Text("نشانی کامل") }) }
                    item { OutlinedTextField(postal, { postal = it.take(16) }, Modifier.fillMaxWidth(), enabled = !locked, label = { Text("کد پستی ده رقمی") }) }
                    item { OutlinedTextField(recipient, { recipient = it.take(120) }, Modifier.fillMaxWidth(), enabled = !locked, label = { Text("نام گیرنده") }) }
                    item { OutlinedTextField(mobile, { mobile = it.take(18) }, Modifier.fillMaxWidth(), enabled = !locked, label = { Text("شماره تماس گیرنده") }) }
                    item {
                        Button(enabled = !locked, modifier = Modifier.fillMaxWidth(), onClick = {
                            val checked = geography.deliveryAddress(provinceId, cityId, address, postal, recipient, mobile)
                            if (checked == null) localError = "استان و شهر را انتخاب کنید و نشانی، کد پستی، نام و شماره گیرنده را درست وارد کنید."
                            else { localError = null; vm.previewCheckout(checked) }
                        }) { Text("دریافت روش ارسال و قیمت") }
                    }
                }
            } else {
                item {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically) {
                        Text("۲. روش ارسال و بازبینی", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        TextButton(onClick = { vm.resetOfficialQuote() }, enabled = !locked) { Text("ویرایش نشانی") }
                    }
                    vm.previewAddress?.let { quoted ->
                        val quotedProvince = geography?.provinces?.singleOrNull { it.id == quoted.destination.provinceId }
                        val quotedCity = quotedProvince?.cities?.singleOrNull { it.id == quoted.destination.cityId }
                        Text("مقصد ارسال: " + listOfNotNull(quotedProvince?.name, quotedCity?.selectionLabel() ?: quoted.city).joinToString("، "))
                        Text("نشانی: " + quoted.address, style = MaterialTheme.typography.bodySmall)
                        Text("گیرنده: " + quoted.recipient + " • کد پستی: " + quoted.postalCode.toPersianDigits(),
                            style = MaterialTheme.typography.bodySmall)
                    }
                    if (current.shipping.isEmpty()) Text("برای این نشانی روش ارسال دریافت نشد.")
                    val stale = quote?.let { !current.isQuoteCurrent(it, serverCart, nowMillis) }
                        ?: (current.shipping.isNotEmpty() && current.shipping.none {
                            current.isQuoteCurrent(it, serverCart, nowMillis)
                        })
                    if (stale) {
                        Text("برآورد منقضی یا تغییر کرده است. هزینهٔ ارسال را دوباره بررسی کنید.",
                            color = MaterialTheme.colorScheme.error)
                        Button(enabled = !locked && vm.previewAddress != null, onClick = {
                            vm.previewAddress?.let { vm.previewCheckout(it) }
                        }) { Text("دریافت برآورد تازه") }
                    }
                }
                items(current.shipping, key = { it.quoteId }) { option ->
                    val selectable = current.totalFor(option) != null &&
                        current.isQuoteCurrent(option, serverCart, nowMillis)
                    Row(Modifier.fillMaxWidth().clickable(enabled = selectable && !locked) { quoteId = option.quoteId },
                        verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = quoteId == option.quoteId, enabled = selectable && !locked,
                            onClick = { quoteId = option.quoteId })
                        Text(option.title + " • " + option.amount.purchaseLabel())
                    }
                }
                items(current.cart.lines, key = { it.variantId }) { line ->
                    Column {
                        Text(line.title, fontWeight = FontWeight.SemiBold)
                        Text("${line.sku} · ${line.quantity.toPersian()} عدد · ${line.lineTotal.purchaseLabel()}",
                            style = MaterialTheme.typography.bodySmall)
                        HorizontalDivider(Modifier.padding(top = 8.dp))
                    }
                }
                if (quote != null) item {
                    val currentQuote = current.isQuoteCurrent(quote, serverCart, nowMillis)
                    val beforePoints = current.totalFor(quote)
                    val usePoints = redemptions?.singleOrNull { it.key == selectedRedemption }
                    val exact = usePoints?.let { MoneyDto(it.payableIrr, "IRR") } ?: beforePoints
                    if (currentQuote && beforePoints != null && redemptions == null) {
                        TextButton(enabled = !locked, onClick = { vm.loadRedemptionOptions(quote) }) {
                            Text("بررسی تخفیف با امتیاز باشگاه")
                        }
                    }
                    if (currentQuote && redemptions != null) {
                        CheckoutRedemptionPicker(redemptions, selectedRedemption, !locked) { selectedRedemption = it }
                    }
                    val brand = IraniyaraghTheme.brandColors
                    Surface(shape = MaterialTheme.shapes.medium, border = BorderStroke(1.dp, brand.cardBorder)) {
                        Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("جمع کالاها: " + current.cart.quote.subtotal.purchaseLabel())
                            Text("تعرفه ارسال: " + quote.amount.purchaseLabel())
                            if (quote.promotionDiscount != null) Text("تخفیف کالا و ارسال: " + quote.promotionDiscount.purchaseLabel())
                            if ((quote.shippingDiscount?.nonnegativeRial() ?: 0L) > 0L) {
                                Text("سهم ارسال از تخفیف: " + quote.shippingDiscount?.purchaseLabel())
                            }
                            if (usePoints != null) Text("تخفیف امتیازی: " + MoneyDto(usePoints.discountIrr, "IRR").purchaseLabel())
                            Text("جمع قابل پرداخت: " + (exact?.purchaseLabel() ?: "دریافت نشد"),
                                fontWeight = FontWeight.Bold)
                        }
                    }
                    Button(enabled = !locked && exact != null && currentQuote,
                        modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                        onClick = { vm.createNativeOrder(quote, onOrderCreated, usePoints?.key) }) { Text("تأیید و ثبت سفارش") }
                    Text("در گام بعد، پرداخت را جداگانه از صفحهٔ همین سفارش آغاز می‌کنید.", style = MaterialTheme.typography.bodySmall)
                }
            }
            item {
                if (vm.serverCartBusy) Text("در حال دریافت پاسخ سایت…")
                val error = localError ?: vm.checkoutErrorFa ?: vm.serverCartErrorFa
                if (error != null) Text(error, color = MaterialTheme.colorScheme.error)
            }
        }
    }
}

@Composable
internal fun SelectionRow(label: String, selected: String?, options: List<Pair<String, String>>, enabled: Boolean,
    onSelected: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Column {
        OutlinedButton(enabled = enabled && options.isNotEmpty(), onClick = { open = true }, modifier = Modifier.fillMaxWidth()) {
            Text(selected ?: "انتخاب $label")
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { option ->
                DropdownMenuItem(text = { Text(option.second) }, onClick = { open = false; onSelected(option.first) })
            }
        }
    }
}

@Composable
private fun CheckoutRedemptionPicker(options: List<NativeRedemptionOption>,
    selected: String?, enabled: Boolean, onSelect: (String?) -> Unit) {
    if (options.isEmpty()) {
        Text("برای این برآورد، تخفیف امتیازی در دسترس نیست.")
        return
    }
    SelectionRow("تخفیف امتیازی", options.singleOrNull { it.key == selected }?.let {
        MoneyDto(it.discountIrr, "IRR").purchaseLabel()
    } ?: "بدون مصرف امتیاز", listOf("" to "بدون مصرف امتیاز") + options.map {
        it.key to "${it.points.toPersianDigits()} امتیاز · ${MoneyDto(it.discountIrr, "IRR").purchaseLabel()}"
    }, enabled) { onSelect(it.takeIf(String::isNotEmpty)) }
}

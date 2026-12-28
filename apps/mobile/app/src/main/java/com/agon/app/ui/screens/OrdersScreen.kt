package com.agon.app.ui.screens

import androidx.compose.ui.platform.LocalContext

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.outlined.Architecture
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material.icons.outlined.LocalShipping
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.agon.app.data.CatalogRepository
import com.agon.app.data.OrderStatus
import com.agon.app.data.formatToman
import com.agon.app.data.toPersian
import com.agon.app.ui.components.EmptyStateCard
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

@Composable
fun OrdersScreen(
    vm: AppViewModel,
    initialTab: Int = 0,
    onBack: () -> Unit,
    onNavigateToOrderDetail: (String) -> Unit,
    onNavigateToNewCustomDoor: () -> Unit,
) {
    var activeTab by remember { mutableIntStateOf(initialTab.coerceIn(0, 1)) }
    LaunchedEffect(vm.userProfile.isLoggedIn, activeTab) {
        if (vm.userProfile.isLoggedIn) {
            if (activeTab == 0) vm.loadOrders(reset = true) else vm.doors.loadHistory()
        }
    }
    val brandColors = IraniyaraghTheme.brandColors

    Scaffold(
        topBar = {
            Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
                Column {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        IconButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = "بازگشت")
                        }
                        Text("سفارش‌ها و پیگیری مرسوله", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    }
                    TabRow(selectedTabIndex = activeTab) {
                        Tab(
                            selected = activeTab == 0,
                            onClick = { activeTab = 0 },
                            text = { Text("سفارش‌های کالا" + (vm.orderListTotal?.let { " (${it.toPersian()})" } ?: "")) },
                        )
                        Tab(
                            selected = activeTab == 1,
                            onClick = { activeTab = 1 },
                            text = { Text("درب اختصاصی") },
                        )
                    }
                }
            }
        }
    ) { innerPadding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .background(MaterialTheme.colorScheme.background),
            contentPadding = PaddingValues(IraniyaraghSpacing.lg),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
        ) {
            if (activeTab == 0) {
                if (vm.orders.isEmpty()) {
                    item {
                        when {
                            !vm.userProfile.isLoggedIn -> Text("برای دیدن سفارش‌ها وارد حساب خود شوید.")
                            vm.orderListLoading || vm.orderListTotal == null && vm.orderListErrorFa == null -> Text("در حال دریافت سفارش‌ها…")
                            vm.orderListErrorFa != null -> {
                                Text(vm.orderListErrorFa.orEmpty())
                                TextButton(onClick = { vm.loadOrders(reset = true) }) { Text("تلاش دوباره") }
                            }
                            else -> EmptyStateCard(
                            icon = Icons.Outlined.Inventory2,
                            title = "هنوز سفارشی ثبت نشده است",
                            description = "سفارش‌های یراق‌آلات شما پس از ثبت در این بخش نمایش داده می‌شوند.",
                        )
                        }
                    }
                } else {
                    items(vm.orders, key = { it.id }) { order ->
                        val (statusForeground, statusBackground) = when (order.status) {
                            OrderStatus.DELIVERED -> brandColors.success to brandColors.successContainer
                            OrderStatus.SHIPPED -> MaterialTheme.colorScheme.onPrimaryContainer to MaterialTheme.colorScheme.primaryContainer
                            OrderStatus.CANCELLED -> MaterialTheme.colorScheme.onErrorContainer to MaterialTheme.colorScheme.errorContainer
                            OrderStatus.UNKNOWN -> MaterialTheme.colorScheme.onSurfaceVariant to MaterialTheme.colorScheme.surfaceVariant
                            else -> brandColors.onWarningContainer to brandColors.warningContainer
                        }
                        Surface(
                            onClick = { onNavigateToOrderDetail(order.id) },
                            shape = MaterialTheme.shapes.medium,
                            color = MaterialTheme.colorScheme.surface,
                            border = BorderStroke(1.dp, brandColors.cardBorder),
                        ) {
                            Column(modifier = Modifier.padding(IraniyaraghSpacing.md), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Text(order.orderNumber, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                    Surface(shape = RoundedCornerShape(6.dp), color = statusBackground) {
                                        Text(
                                            text = order.status.labelFa,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = statusForeground,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                        )
                                    }
                                }
                                Text("تاریخ ثبت: ${order.dateFa} • ${order.actualItemCount.toPersian()} قلم کالا", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                HorizontalDivider()
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                    Text("مبلغ کل:", style = MaterialTheme.typography.bodySmall)
                                    Text(order.exactTotalFa, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                                }
                            }
                        }
                    }
                    if (vm.moreOrders || vm.orderListErrorFa != null) {
                        item {
                            if (vm.orderListErrorFa != null) Text(vm.orderListErrorFa.orEmpty())
                            TextButton(onClick = { vm.loadOrders() }, enabled = !vm.orderListLoading) {
                                Text(if (vm.orderListLoading) "در حال دریافت…" else if (vm.orderListErrorFa != null) "تلاش دوباره" else "سفارش‌های بیشتر")
                            }
                        }
                    }
                }
            } else {
                item {
                    OutlinedButton(onClick = onNavigateToNewCustomDoor, modifier = Modifier.fillMaxWidth()) {
                        Text("ثبت سفارش جدید درب فرملکس / دکوفیکس")
                    }
                    if (!vm.userProfile.isLoggedIn) Text("برای پیگیری سفارش‌های درب وارد حساب خود شوید.")
                    else {
                        if (vm.doors.busy) Text("در حال دریافت سفارش‌های درب…")
                        vm.doors.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                        if (vm.doors.count == 0 && !vm.doors.busy) Text("هنوز سفارش دربی ثبت نکرده‌اید.")
                        TextButton(onClick = { vm.doors.loadHistory() }, enabled = !vm.doors.busy) { Text("به‌روزرسانی وضعیت") }
                    }
                }
                if (vm.userProfile.isLoggedIn) {
                    items(vm.doors.orders, key = { it.id }) { record -> DoorHistoryCard(record, vm) }
                    if ((vm.doors.count ?: 0) > vm.doors.orders.size) item {
                        TextButton(onClick = { vm.doors.loadHistory(false) }, enabled = !vm.doors.busy) { Text("سفارش‌های بیشتر") }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun OrderDetailScreen(
    orderId: String,
    vm: AppViewModel,
    onBack: () -> Unit,
    onNavigateToInvoices: () -> Unit,
    onNavigateToCart: () -> Unit,
) {
    val order = vm.orderDetail?.takeIf { it.id == orderId && vm.userProfile.isLoggedIn }
    val brandColors = IraniyaraghTheme.brandColors
    val context = LocalContext.current
    var confirmReorder by remember(orderId) { mutableStateOf(false) }
    LaunchedEffect(orderId, vm.userProfile.isLoggedIn) { vm.loadOrder(orderId) }

    Scaffold(
        topBar = {
            Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = "بازگشت")
                    }
                    Text(
                        text = "جزئیات سفارش ${order?.orderNumber ?: ""}",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        }
    ) { innerPadding ->
        if (order == null) {
            Box(Modifier.fillMaxSize().padding(innerPadding), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(when {
                        !vm.userProfile.isLoggedIn -> "برای دیدن این سفارش وارد حساب خود شوید."
                        vm.orderDetailErrorFa != null -> vm.orderDetailErrorFa.orEmpty()
                        else -> "در حال دریافت جزئیات سفارش…"
                    })
                    if (vm.orderDetailErrorFa != null) TextButton(onClick = { vm.loadOrder(orderId) }) { Text("تلاش دوباره") }
                }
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
                // Visual Order Timeline
                item {
                    Surface(
                        shape = MaterialTheme.shapes.medium,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, brandColors.cardBorder),
                    ) {
                        Column(modifier = Modifier.padding(IraniyaraghSpacing.lg), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("وضعیت و مراحل ارسال", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            if (order.timelineSteps.isEmpty()) Text(order.status.labelFa)
                            order.timelineSteps.forEach { (stepName, done) ->
                                Row(
                                    modifier = Modifier.semantics(mergeDescendants = true) {
                                        stateDescription = if (done) "انجام شده" else "هنوز انجام نشده"
                                    },
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Icon(
                                        imageVector = if (done) Icons.Filled.CheckCircle else Icons.Outlined.RadioButtonUnchecked,
                                        contentDescription = null,
                                        tint = if (done) brandColors.success else MaterialTheme.colorScheme.onSurfaceVariant,
                                        modifier = Modifier.size(20.dp),
                                    )
                                    Text(
                                        text = stepName,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = if (done) FontWeight.SemiBold else FontWeight.Normal,
                                    )
                                }
                            }
                            order.shipmentCarrier?.let { Text("حامل: $it", style = MaterialTheme.typography.labelMedium) }
                            order.shipmentDispatchedFa?.let { Text("زمان ارسال: $it", style = MaterialTheme.typography.labelMedium) }
                            if (order.trackingCode != null) {
                                Surface(shape = RoundedCornerShape(8.dp), color = MaterialTheme.colorScheme.surfaceVariant) {
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .padding(10.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Icon(Icons.Outlined.LocalShipping, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                            Text("کد رهگیری مرسوله:", style = MaterialTheme.typography.labelMedium)
                                        }
                                        Text(order.trackingCode, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                                    }
                                }
                            } else if (order.trackingPending) {
                                Text("کد رهگیری مرسوله هنوز ثبت نشده است.", style = MaterialTheme.typography.labelMedium)
                            }
                        }
                    }
                }

                // Delivery & Payment Info
                item {
                    Surface(
                        shape = MaterialTheme.shapes.medium,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, brandColors.cardBorder),
                    ) {
                        Column(modifier = Modifier.padding(IraniyaraghSpacing.lg), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("اطلاعات تحویل و پرداخت", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                            if (order.addressSummaryFa.isNotBlank()) Text("آدرس: ${order.addressSummaryFa}", style = MaterialTheme.typography.bodySmall)
                            if (order.shippingMethodFa.isNotBlank()) Text("روش ارسال: ${order.shippingMethodFa}", style = MaterialTheme.typography.bodySmall)
                            Text("پرداخت: ${order.paymentMethodFa}", style = MaterialTheme.typography.bodySmall)
                            Text("جمع کالا: ${order.exactSubtotalFa}")
                            Text("تخفیف: ${order.exactDiscountFa}")
                            Text("ارسال: ${order.exactShippingFa}")
                            HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp))
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("مبلغ کل سفارش:")
                                Text(order.exactTotalFa, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = MaterialTheme.colorScheme.primary)
                            }
                        }
                    }
                }

                // Item Breakdown
                item {
                    Text("اقلام سفارش (${order.actualItemCount.toPersian()})", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }
                if (order.itemsTruncated) item { Text("این فهرست بخشی از اقلام را نشان می‌دهد؛ نسخه کامل را در حساب سایت ببینید.") }
                items(order.items) { line ->
                    Surface(
                        shape = MaterialTheme.shapes.medium,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, brandColors.cardBorder),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(12.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(line.titleFa, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                Text(listOfNotNull(line.variantFa.ifBlank { null }, line.sku?.takeIf(String::isNotBlank), "تعداد: ${line.quantity.toPersian()}").joinToString(" • "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            Text(line.exactLinePriceFa ?: "دریافت نشد", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                        }
                    }
                }

                item {
                    if (order.orderState == "PENDING_PAYMENT" &&
                        order.lastPaymentState in setOf(null, "PENDING", "FAILED", "CANCELLED") &&
                        (order.payableRial ?: 0L) > 0L) {
                        Button(enabled = !vm.launchingPayment && !vm.serverCartBusy,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                vm.openOwnedPayment(orderId) { payment ->
                                    if (launchPaymentBrowser(context, payment)) vm.browserReturn.launched(payment)
                                    else vm.showMessage("مرورگر برای باز کردن درگاه پیدا نشد.")
                                }
                            }) {
                            Text(when {
                                vm.launchingPayment -> "در حال دریافت درگاه…"
                                order.lastPaymentState == "PENDING" -> "ادامهٔ همان پرداخت"
                                else -> "پرداخت در درگاه"
                            })
                        }
                        TextButton(onClick = { vm.loadOrder(orderId) }, enabled = !vm.launchingPayment) {
                            Text("بررسی دوباره وضعیت پرداخت")
                        }
                    }
                    if (order.orderState in setOf("PAID","CREDIT_APPROVED","RETURNED")) {
                        OutlinedButton(enabled = !vm.planner.busy && !vm.serverCartBusy && !vm.pendingCheckout,
                            onClick = { confirmReorder=true },modifier = Modifier.fillMaxWidth()) {
                            Text("افزودن اقلام این سفارش به سبد")
                        }
                        if (confirmReorder) androidx.compose.material3.AlertDialog(
                            onDismissRequest={confirmReorder=false},title={Text("خرید دوباره")},
                            text={Text("همهٔ اقلام به سبد فعلی اضافه می‌شوند. قیمت و موجودی با اطلاعات امروز سایت بررسی می‌شود.")},
                            confirmButton={TextButton(onClick={confirmReorder=false; vm.planner.reorder(order.id,onNavigateToCart)}){Text("افزودن")}},
                            dismissButton={TextButton(onClick={confirmReorder=false}){Text("انصراف")}})
                        vm.planner.error?.let { Text(it,color=MaterialTheme.colorScheme.error) }
                    }
                    OutlinedButton(onClick = onNavigateToInvoices, modifier = Modifier.fillMaxWidth()) {
                        Text("فاکتورهای صادرشده")
                    }
                }
            }
        }
    }
}

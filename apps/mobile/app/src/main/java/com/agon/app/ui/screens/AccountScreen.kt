package com.agon.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material.icons.outlined.Business
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.automirrored.outlined.AssignmentReturn
import androidx.compose.material.icons.automirrored.outlined.HelpOutline
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.Architecture
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.SupportAgent
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Badge
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.agon.app.data.formatToman
import com.agon.app.data.toPersian
import com.agon.app.data.toPersianDigits
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

@Composable
fun AccountScreen(
    vm: AppViewModel,
    onNavigateToAuth: () -> Unit,
    onNavigateToOrders: (Int) -> Unit,
    onNavigateToWishlist: () -> Unit,
    onNavigateToCreditInvoices: () -> Unit,
    onNavigateToReturns: () -> Unit,
    onNavigateToNotifications: () -> Unit,
    onNavigateToArticles: () -> Unit,
    onNavigateToSettings: () -> Unit,
    onChat: () -> Unit,
    onNavigateToSupport: () -> Unit,
    onNavigateToProjects: () -> Unit,
    onNavigateToComparison: () -> Unit,
    onNavigateToTrade: () -> Unit,
    onNavigateToStatement: () -> Unit,
) {
    val brandColors = IraniyaraghTheme.brandColors
    androidx.compose.runtime.LaunchedEffect(vm.hub.customer?.id) {
        if (vm.userProfile.isLoggedIn) {
            vm.hub.loadLoyalty()
            vm.loadOrders(reset = true)
            vm.doors.loadHistory()
            vm.loadPublishedInvoices(reset = true)
        }
    }
    var showLogoutDialog by remember { mutableStateOf(false) }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
        contentPadding = PaddingValues(IraniyaraghSpacing.lg),
        verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md),
    ) {
        // Profile Header Card
        item {
            Surface(
                shape = MaterialTheme.shapes.large,
                color = com.agon.app.ui.theme.DeepGreenDark,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.padding(IraniyaraghSpacing.lg), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Surface(
                            shape = CircleShape,
                            color = Color.White.copy(alpha = 0.16f),
                            modifier = Modifier.size(54.dp),
                        ) {
                            Box(contentAlignment = Alignment.Center) {
                                Icon(Icons.Outlined.Person, contentDescription = null, tint = Color.White, modifier = Modifier.size(28.dp))
                            }
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = if (vm.userProfile.isLoggedIn) vm.userProfile.fullNameFa else "کاربر مهمان ایرانی یراق",
                                style = MaterialTheme.typography.titleLarge,
                                fontWeight = FontWeight.Bold,
                                color = Color.White,
                            )
                            Text(
                                text = if (vm.userProfile.isLoggedIn) vm.userProfile.mobile.toPersianDigits() else "برای ثبت و پیگیری سفارش‌ها وارد شوید",
                                style = MaterialTheme.typography.bodySmall,
                                color = Color.White.copy(alpha = 0.85f),
                            )
                        }
                    }

                    if (!vm.userProfile.isLoggedIn) {
                        if (vm.canRetryRestore) {
                            Text("ارتباط با حساب برقرار نشد.", color = Color.White)
                            Button(onClick = vm::restoreCustomerSession, enabled = !vm.authBusy,
                                modifier = Modifier.fillMaxWidth()) { Text("تلاش دوباره برای بازیابی حساب") }
                        }
                        Button(
                            onClick = onNavigateToAuth,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("ورود / ثبت‌نام با شماره موبایل")
                        }
                    } else {
                        // Quick Summary Pills
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            AccountStatBox(
                                label = "سفارش‌ها",
                                value = vm.orderListTotal?.toPersian() ?: "دریافت نشد",
                                onClick = { onNavigateToOrders(0) },
                                modifier = Modifier.weight(1f),
                            )
                            AccountStatBox(
                                label = "درب اختصاصی",
                                value = vm.doors.count?.toPersian() ?: "—",
                                onClick = { onNavigateToOrders(1) },
                                modifier = Modifier.weight(1f),
                            )
                            AccountStatBox(
                                label = "علاقه‌مندی",
                                value = vm.hub.bookmarks?.size?.toPersian() ?: "—",
                                onClick = onNavigateToWishlist,
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
            }
        }

        if (vm.userProfile.isLoggedIn) item {
            androidx.compose.material3.FilledTonalButton(onClick = onNavigateToSettings, modifier = Modifier.fillMaxWidth()) {
                Text("ویرایش مشخصات و نشانی‌ها")
            }
        }

        // Orders & Purchases Section
        vm.hub.loyalty?.let { points ->
            item {
                Text("امتیاز باشگاه: ${points.balance.toPersianDigits()}", style = MaterialTheme.typography.titleSmall)
                points.displayTier?.label?.takeIf(String::isNotBlank)?.let { Text(it) }
            }
        }

        item {
            AccountSectionCard(
                title = "سفارش‌ها و خریدها",
                rows = listOf(
                    AccountRowData(Icons.Outlined.Inventory2, "سفارش‌های یراق‌آلات", (vm.orderListTotal?.let { "${it.toPersian()} سفارش" } ?: "دریافت نشد"), onClick = { onNavigateToOrders(0) }),
                    AccountRowData(Icons.Outlined.Architecture, "سفارش‌های درب فرملکس و دکوفیکس", vm.doors.count?.let { "${it.toPersian()} پروژه" } ?: "دریافت نشد", onClick = { onNavigateToOrders(1) }),
                    AccountRowData(Icons.Outlined.ReceiptLong, "فاکتورهای رسمی و پیش‌فاکتورها", (vm.unfilteredInvoiceCount?.let { "${it.toPersian()} سند" } ?: "دریافت نشد"), onClick = onNavigateToCreditInvoices),
                    AccountRowData(Icons.AutoMirrored.Outlined.AssignmentReturn, "مرجوعی و بازگشت وجه", "هماهنگی با پشتیبانی", onClick = onNavigateToReturns),
                ),
            )
        }

        // Personal & Addresses Section
        item {
            AccountSectionCard(
                title = "حساب شخصی و لیست‌ها",
                rows = listOf(
                    AccountRowData(Icons.Outlined.ShoppingCart, "لیست‌های پروژه", "ساخت لیست و خرید دوباره", onClick = onNavigateToProjects),
                    AccountRowData(Icons.Outlined.Inventory2, "مقایسه کالاها", "مقایسه کنار هم", onClick = onNavigateToComparison),
                    AccountRowData(Icons.Outlined.ReceiptLong, "صورت‌حساب اعتباری", "مانده و اسناد ثبت‌شده", onClick = onNavigateToStatement),
                    AccountRowData(Icons.Outlined.Business, "حساب همکاری", "درخواست و خرید سریع", onClick = onNavigateToTrade),
                    AccountRowData(Icons.Outlined.FavoriteBorder, "لیست علاقه‌مندی‌ها", vm.hub.bookmarks?.let { "${it.size.toPersian()} کالا" } ?: "دریافت نشد", onClick = onNavigateToWishlist),
                    AccountRowData(Icons.Outlined.LocationOn, "آدرس‌های ذخیره‌شده", "${vm.addresses.size.toPersian()} نشانی", onClick = onNavigateToSettings),
                    AccountRowData(
                        Icons.Outlined.Notifications,
                        "مرکز پیام و اعلان‌ها",
                        vm.hub.unread?.let { if (it > 0) "${it.toPersian()} خوانده‌نشده" else "همه خوانده شد" } ?: "دریافت نشد",
                        badgeCount = vm.unreadNotificationCount,
                        onClick = onNavigateToNotifications,
                    ),
                ),
            )
        }

        // Support, Education & App Settings
        item {
            AccountSectionCard(
                title = "پشتیبانی، آموزش و تنظیمات",
                rows = listOf(
                    AccountRowData(Icons.Outlined.Info, "مجله آموزشی و راهنمای نصب", "مطالعه مقاله‌ها", onClick = onNavigateToArticles),
                    AccountRowData(Icons.Outlined.SupportAgent, "گفت‌وگو با پشتیبانی", "راهنمای خرید و نصب", onClick = onChat),
                    AccountRowData(Icons.AutoMirrored.Outlined.HelpOutline, "تماس، دربارهٔ ما و حریم خصوصی", null, onClick = onNavigateToSupport),
                    AccountRowData(Icons.Outlined.Settings, "تنظیمات اپلیکیشن (تم، شبکه، اعلان)", vm.themeMode.labelFa, onClick = onNavigateToSettings),
                    AccountRowData(Icons.Outlined.Devices, "حساب و نشانی‌ها", "تنظیمات", onClick = onNavigateToSettings),
                ),
            )
        }

        // Session actions
        if (vm.userProfile.isLoggedIn) {
            item {
                Surface(
                    onClick = { showLogoutDialog = true },
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.55f),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Row(
                        modifier = Modifier.padding(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.Logout, contentDescription = null, tint = MaterialTheme.colorScheme.error)
                        Text("خروج از حساب کاربری", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.error, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
        item { Spacer(Modifier.height(16.dp)) }
    }

    if (showLogoutDialog) {
        AlertDialog(
            onDismissRequest = { showLogoutDialog = false },
            title = { Text("خروج از حساب کاربری") },
            text = { Text("آیا مطمئن هستید که می‌خواهید از حساب کاربری خود خارج شوید؟") },
            confirmButton = {
                TextButton(onClick = {
                    vm.logout()
                    showLogoutDialog = false
                }) { Text("بله، خروج", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { showLogoutDialog = false }) { Text("انصراف") }
            },
        )
    }
}

@Composable
private fun AccountStatBox(
    label: String,
    value: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(10.dp),
        color = Color.White.copy(alpha = 0.14f),
        modifier = modifier,
    ) {
        Column(
            modifier = Modifier.padding(vertical = 10.dp, horizontal = 6.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(value, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = Color.White)
            Text(label, style = MaterialTheme.typography.labelSmall, color = Color.White.copy(alpha = 0.85f))
        }
    }
}

private data class AccountRowData(
    val icon: ImageVector,
    val title: String,
    val trailing: String?,
    val badgeCount: Int = 0,
    val onClick: () -> Unit,
)

@Composable
private fun AccountSectionCard(title: String, rows: List<AccountRowData>) {
    Surface(
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, IraniyaraghTheme.brandColors.cardBorder),
    ) {
        Column {
            Text(
                text = title,
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
            )
            HorizontalDivider()
            rows.forEachIndexed { idx, row ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(onClick = row.onClick)
                        .padding(horizontal = 14.dp, vertical = 13.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(row.icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(22.dp))
                    Text(row.title, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                    if (row.badgeCount > 0) {
                        Badge(
                            containerColor = IraniyaraghTheme.brandColors.bronze,
                            contentColor = IraniyaraghTheme.brandColors.onBronze,
                        ) { Text(row.badgeCount.toPersian()) }
                    }
                    if (row.trailing != null) {
                        Text(row.trailing, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (idx < rows.lastIndex) {
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }
}

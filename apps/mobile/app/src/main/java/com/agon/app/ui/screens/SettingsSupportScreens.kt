package com.agon.app.ui.screens

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.outlined.Call
import androidx.compose.material.icons.outlined.Devices
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.agon.app.BuildConfig
import androidx.compose.ui.platform.LocalUriHandler
import com.agon.app.data.NetworkStatus
import com.agon.app.data.ThemeMode
import com.agon.app.data.toPersianDigits
import com.agon.app.ui.components.IraniyaraghLogo
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SettingsScreen(
    vm: AppViewModel,
    onBack: () -> Unit,
    onTriggerAuthScreen: () -> Unit,
) {
    val brandColors = IraniyaraghTheme.brandColors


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
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "بازگشت")
                    }
                    Text("تنظیمات و مدیریت نشست", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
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
            // Theme Mode
            item {
                Surface(
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("پوسته و ظاهر اپلیکیشن", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            ThemeMode.entries.forEach { mode ->
                                FilterChip(
                                    selected = vm.themeMode == mode,
                                    onClick = { vm.updateTheme(mode) },
                                    label = { Text(mode.labelFa) },
                                )
                            }
                        }
                    }
                }
            }

            // Notification Preferences
            item {
                Surface(
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("تنظیمات اعلان‌ها", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        Text("تنظیمات اعلان‌ها در حساب کاربری سایت در دسترس است.", style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            vm.hub.customer?.let { customer ->
                item(key = "customer-settings") {
                    androidx.compose.runtime.key(customer.id, customer.version) { AccountEditor(vm, customer) }
                }
            }

            // Active Devices & Session Management
            item {
                Surface(
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(Icons.Outlined.Devices, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                            Text("دستگاه‌ها و نشست‌های فعال", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        }
                        Text("مدیریت نشست‌های دیگر در حساب وب در دسترس است.",
                            style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            // App Update Check
            item {
                Surface(
                    shape = MaterialTheme.shapes.medium,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(14.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Outlined.SystemUpdate, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                            Column {
                                Text("نسخه اپلیکیشن", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                                Text("نسخه فعلی: ${BuildConfig.VERSION_NAME}".toPersianDigits(), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                }
            }
        }
    }

}

@Composable
fun SupportAboutScreen(
    onChat: () -> Unit,
    vm: AppViewModel,
    onBack: () -> Unit,
) {
    val brandColors = IraniyaraghTheme.brandColors
    val uriHandler = LocalUriHandler.current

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
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "بازگشت")
                    }
                    Text("پشتیبانی و دربارهٔ ما", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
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
            item {
                Button(onClick = onChat, modifier = Modifier.fillMaxWidth()) { Text("گفت‌وگو با پشتیبانی") }
            }
            // About Us Card
            item {
                Surface(
                    shape = MaterialTheme.shapes.large,
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, brandColors.cardBorder),
                ) {
                    Column(modifier = Modifier.padding(IraniyaraghSpacing.lg), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        IraniyaraghLogo(wordmark = true)
                        Text(
                            "پلتفرم تخصصی تامین یراق‌آلات کابینت، تجهیزات کمد، اکسسوری آشپزخانه و تولید سفارشی درب‌های فریم آلومینیومی فرملکس و دکوفیکس با تضمین اصالت کالا و ارسال سراسری.",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        HorizontalDivider()
                        Text("شماره تماس، نشانی و روش‌های ارتباط را در صفحه رسمی فروشگاه ببینید.",
                            style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
            item {
                OutlinedButton(onClick = {
                    runCatching { uriHandler.openUri("https://iraniyaragh.com/contact") }.onFailure {
                        vm.showMessage("امکان باز کردن مرورگر فراهم نشد.")
                    }
                }, modifier = Modifier.fillMaxWidth()) { Text("تماس با پشتیبانی در سایت") }
            }
            item {
                TextButton(onClick = {
                    runCatching { uriHandler.openUri("https://iraniyaragh.com/policies/privacy") }.onFailure {
                        vm.showMessage("امکان باز کردن مرورگر فراهم نشد.")
                    }
                }) { Text("سیاست حریم خصوصی سایت") }
            }
        }
    }
}

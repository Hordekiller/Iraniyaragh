package com.agon.app.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.material.icons.outlined.PictureAsPdf
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.agon.app.data.remote.purchaseDate
import com.agon.app.data.remote.purchaseLabel
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel

@Composable
fun CreditInvoicesScreen(vm: AppViewModel, onBack: () -> Unit, orderId: String? = null) {
    val colors = IraniyaraghTheme.brandColors
    val contract = remember { ActivityResultContracts.CreateDocument("application/pdf") }
    val picker = rememberLauncherForActivityResult(contract, vm::saveVerifiedInvoicePdf)
    LaunchedEffect(vm.userProfile.isLoggedIn, orderId) {
        if (vm.userProfile.isLoggedIn) vm.loadPublishedInvoices(reset = true, orderId = orderId)
    }
    Scaffold(
        topBar = {
            Surface(color = MaterialTheme.colorScheme.surface, tonalElevation = 1.dp) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowForward, "بازگشت") }
                    Text("فاکتورهای رسمی", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                }
            }
        },
    ) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding).background(MaterialTheme.colorScheme.background),
            contentPadding = PaddingValues(IraniyaraghSpacing.lg), verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.md)) {
            item {
                Text(if (orderId == null) "فاکتورهای صادرشدهٔ حساب شما" else "فاکتورهای صادرشدهٔ این سفارش",
                    style = MaterialTheme.typography.titleMedium)
                Text("فاکتور فقط پس از صدور و انتشار در سایت نمایش داده می‌شود.",
                    style = MaterialTheme.typography.bodySmall)
            }
            if (!vm.userProfile.isLoggedIn) item { Text("برای دیدن فاکتورها وارد حساب خود شوید.") }
            else if (vm.activeInvoiceOrderId == orderId) {
                if (vm.invoiceListLoading) item { Text("در حال دریافت فاکتورها…") }
                if (vm.invoiceListErrorFa != null) item {
                    Text(vm.invoiceListErrorFa.orEmpty())
                    TextButton(onClick = { vm.loadPublishedInvoices(reset = vm.publishedInvoices.isEmpty(), orderId = orderId) }) {
                        Text("تلاش دوباره")
                    }
                }
                if (vm.invoiceListTotal == 0 && vm.invoiceListErrorFa == null) item {
                    Text("هنوز فاکتوری منتشر نشده است.")
                }
                items(vm.publishedInvoices.filter { orderId == null || it.orderId == orderId }, key = { it.id }) { invoice ->
                    Surface(shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, colors.cardBorder)) {
                        Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(invoice.number, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Bold)
                            Text("تاریخ صدور: ${invoice.issuedAt.purchaseDate()}", style = MaterialTheme.typography.bodySmall)
                            Text(invoice.total.purchaseLabel(), style = MaterialTheme.typography.titleSmall)
                            OutlinedButton(enabled = !vm.invoicePdfBusy,
                                onClick = { vm.prepareInvoicePdf(invoice.id) { name -> picker.launch(name) } }) {
                                Icon(Icons.Outlined.PictureAsPdf, null)
                                Text("دریافت PDF", Modifier.padding(start = 6.dp))
                            }
                        }
                    }
                }
                if (vm.moreInvoices) item {
                    TextButton(onClick = { vm.loadPublishedInvoices(orderId = orderId) }, enabled = !vm.invoiceListLoading) {
                        Text("فاکتورهای بیشتر")
                    }
                }
            }
            item { Text("مانده و گردش اعتبار از حساب کاربری سایت قابل پیگیری است.", style = MaterialTheme.typography.bodySmall) }
        }
    }
}

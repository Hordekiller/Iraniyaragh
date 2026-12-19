package com.agon.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.agon.app.data.remote.*
import com.agon.app.data.toPersian
import com.agon.app.viewmodel.AppViewModel
import kotlinx.coroutines.CancellationException

@Composable
internal fun CreditStatementScreen(vm: AppViewModel,onBack: ()->Unit,onLogin: ()->Unit,onOrder: (String)->Unit) {
    val owner=vm.hub.customer?.id?.takeIf { vm.userProfile.isLoggedIn }
    var page by remember(owner) { mutableStateOf<CreditPage?>(null) }
    var offset by remember(owner) { mutableIntStateOf(0) }
    var retry by remember(owner) { mutableIntStateOf(0) }
    var busy by remember(owner) { mutableStateOf(false) }
    var error by remember(owner) { mutableStateOf(false) }
    LaunchedEffect(owner,offset,retry) {
        if(owner==null) return@LaunchedEffect
        busy=true; error=false; page=null
        try { page=vm.creditStatement(owner,offset) }
        catch(e: CancellationException){throw e}
        catch(_:Exception){error=true}
        finally{busy=false}
    }
    CustomerPanel("صورت‌حساب و بدهی",onBack) {
        if(owner==null) {
            item { Text("برای مشاهده صورت‌حساب وارد حساب شوید.") }
            item { Button(onClick=onLogin){Text("ورود")} }
            return@CustomerPanel
        }
        if(busy) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        if(error) item {
            Text("صورت‌حساب دریافت نشد.",color=MaterialTheme.colorScheme.error)
            TextButton(onClick={retry++}){Text("تلاش دوباره")}
        }
        page?.let { result ->
            item {
                val account=result.account
                if(account==null) Text("حساب اعتباری برای شما ثبت نشده است.")
                else OutlinedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp),Arrangement.spacedBy(6.dp)) {
                        Text(if(account.status=="ACTIVE") "حساب اعتباری فعال" else "حساب اعتباری تعلیق شده")
                        Text("بدهی باز: " + account.outstanding.purchaseLabel())
                        Text("سررسید گذشته: " + account.overdue.purchaseLabel())
                        Text("اعتبار باقی‌مانده: " + account.availableCredit.purchaseLabel())
                        Text("سقف اعتبار: " + account.creditLimit.purchaseLabel())
                        Text("مهلت: ${account.termsDays.toPersian()} روز")
                    }
                }
            }
            if(result.documents.isEmpty() && result.account!=null) item { Text("در این صفحه سند بدهی وجود ندارد.") }
            items(result.documents,key={it.id}) { doc ->
                OutlinedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp),Arrangement.spacedBy(7.dp)) {
                        val status=when(doc.status) {
                            "UNPAID" -> "پرداخت نشده"
                            "PARTIALLY_PAID" -> "پرداخت بخشی از مبلغ"
                            "PAID" -> "تسویه‌شده"
                            "OVERDUE" -> "سررسید گذشته"
                            "CREDITED" -> "اصلاح‌شده"
                            else -> "وضعیت در دسترس نیست"
                        }
                        Text((if(doc.kind=="SALE") "فروش اعتباری" else "ماندهٔ اول دوره") + " • " + status)
                        Text("مبلغ اصل: " + doc.originalAmount.purchaseLabel())
                        Text("مبلغ اصلاح‌شده: " + doc.effectivePrincipal.purchaseLabel())
                        Text("بدهی باز: " + doc.outstanding.purchaseLabel())
                        Text("تاریخ صدور: " + doc.issuedAt.purchaseDate())
                        Text("سررسید: " + doc.dueAt.purchaseDate())
                        doc.orderId?.let { order ->
                            TextButton(onClick={onOrder(order)}) { Text("مشاهدهٔ سفارش مرتبط") }
                            if(doc.kind=="SALE") CreditReturnDetails(vm,owner,order)
                        }
                    }
                }
            }
            item {
                Row {
                    TextButton(enabled=!busy && offset>0,onClick={offset=(offset-25).coerceAtLeast(0)}){Text("صفحه قبل")}
                    TextButton(enabled=!busy && offset+25<result.total,onClick={offset+=25}){Text("صفحه بعد")}
                }
            }
        }
    }
}

@Composable
private fun CreditReturnDetails(vm: AppViewModel,owner:String,id:String) {
    var open by remember(owner,id){mutableStateOf(false)}
    var count by remember(owner,id){mutableIntStateOf(0)}
    var result by remember(owner,id){mutableStateOf<List<CreditReturn>?>(null)}
    var error by remember(owner,id){mutableStateOf(false)}
    LaunchedEffect(open,count) {
        if(!open || result!=null) return@LaunchedEffect
        error=false
        try { result=vm.creditReturns(owner,id) }
        catch(e:CancellationException){throw e}
        catch(_:Exception){error=true}
    }
    TextButton(onClick={open=!open}){Text(if(open)"بستن جزئیات اصلاحات" else "مشاهدهٔ مرجوعی‌ها و اصلاحات ثبت‌شده")}
    if(open) {
        val records=result
        when {
            error -> TextButton(onClick={count++}){Text("دریافت ناموفق بود؛ تلاش دوباره")}
            records==null -> LinearProgressIndicator(Modifier.fillMaxWidth())
            records.isEmpty() -> Text("اصلاح یا مرجوعی ثبت نشده است.")
            else -> records.forEach { row ->
                HorizontalDivider()
                Text((if(row.kind=="CANCEL")"لغو سفارش" else "مرجوعی ثبت‌شده") + " • " + row.createdAt.purchaseDate())
                Text("مبلغ: " + row.amount.purchaseLabel())
                Text("کاهش بدهی: " + row.debtCredit.purchaseLabel())
                Text("قابل استرداد: " + row.refundDue.purchaseLabel())
                Text("استردادشده: " + row.refunded.purchaseLabel())
                Text("ماندهٔ استرداد: " + row.refundRemaining.purchaseLabel())
            }
        }
    }
}

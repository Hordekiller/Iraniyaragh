package com.agon.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.agon.app.data.*
import com.agon.app.data.remote.*
import com.agon.app.ui.components.CatalogImage
import com.agon.app.viewmodel.AppViewModel

internal data class DoorEntry(val model: String = "", val width: String = "", val height: String = "", val quantity: String = "1",
    val chosen: Map<String,String> = emptyMap(), val color: String = "", val handle: String? = null, val handleSide: String = "",
    val hingeSide: String = "", val mode: String = "STANDARD", val holes: List<Pair<String,String>> = List(4) { "" to "TOP" }, val notes: String = "") {
    fun hole(index: Int, updated: Pair<String,String>) = copy(holes = holes.toMutableList().apply { set(index,updated) })
    fun line(): DoorLine? {
        val w = parseDoorCm(width) ?: return null
        val h = parseDoorCm(height) ?: return null
        val count = quantity.toAsciiDigits().toIntOrNull()?.takeIf { it in 1..1000 } ?: return null
        val drilling = if (mode == "CUSTOM") holes.map { DoorHole(parseDoorCm(it.first) ?: 0, it.second) } else emptyList()
        return DoorLine(model,w,h,count,chosen.map { DoorSelection(it.key,it.value) },
            Manufacturing(color,handle,handleSide,hingeSide,mode,drilling),notes)
    }

    companion object {
        fun from(item: DoorLine): DoorEntry {
            val m = checkNotNull(item.manufacturing)
            return DoorEntry(item.modelId,item.widthMm.doorCm(),item.heightMm.doorCm(),item.quantity.toString(),
                item.selections.associate { it.slot to it.materialId },m.profileColor,m.handleModel,m.handleSide,m.hingeSide,
                m.drillingMode, if (m.holes.size == 4) m.holes.map { it.distanceMm.doorCm() to it.reference } else List(4) { "" to "TOP" },
                item.notes)
        }
    }
}

@Composable
internal fun DoorNumber(label: String, value: String, decimal: Boolean = true, change: (String) -> Unit) {
    OutlinedTextField(value, { if (it.length <= 12) change(it) }, modifier = Modifier.fillMaxWidth(),
        keyboardOptions = KeyboardOptions(keyboardType = if (decimal) KeyboardType.Decimal else KeyboardType.Number),
        singleLine = true, label = { Text(label) })
}

@Composable
internal fun DoorSelect(title: String, selected: String, options: Map<String,String>, pick: (String) -> Unit) {
    Column {
        Text(title, fontWeight = FontWeight.SemiBold)
        SelectionRow(title, options[selected],options.toList(),true,pick)
    }
}

@Composable
internal fun DoorPicture(url: String?, name: String) {
    publicBlogImage(url)?.let {
        CatalogImage(it,contentDescription = name,modifier = Modifier.fillMaxWidth().height(164.dp), contentScale = ContentScale.Fit)
    }
}

@Composable
internal fun DoorSummary(row: DoorLine, materials: List<String>) {
    Text("عرض ${row.widthMm.doorCm()} × ارتفاع ${row.heightMm.doorCm()} سانتی‌متر • ${row.quantity.toPersian()} عدد")
    if (materials.isNotEmpty()) Text(materials.joinToString("، "))
    row.manufacturing?.let { m ->
        Text("پروفیل: " + (doorColors[m.profileColor] ?: "—") + " • دستگیره: " + (doorSides[m.handleSide] ?: "—") +
            (m.handleModel?.let { " (" + it.toPersianDigits() + ")" } ?: "") + " • لولا: " + (doorSides[m.hingeSide] ?: "—"))
        if (m.drillingMode == "STANDARD") Text("سوراخ‌کاری استاندارد")
        m.holes.forEachIndexed { i,hole ->
            Text("سوراخ " + (i+1).toPersian() + ": " + hole.distanceMm.doorCm() + " سانتی‌متر از " + (doorSides[hole.reference] ?: "—"))
        }
    }
    if (row.notes.isNotBlank()) Text(row.notes)
}

@Composable
internal fun DoorHistoryCard(record: DoorRecord, vm: AppViewModel, paymentResult: Boolean = false) {
    val state = vm.doors
    val context = LocalContext.current
    var expanded by rememberSaveable(record.id) { mutableStateOf(paymentResult) }
    var returning by rememberSaveable(record.id) { mutableStateOf(false) }
    val reading = state.paymentReadId == record.id && state.paymentResultLoading
    val refresh = { state.refreshPaymentResult(record.id, showInResult = paymentResult) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (returning) { returning = false; refresh() }
    }
    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp),verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("سفارش " + record.number, fontWeight = FontWeight.Bold)
            Text((doorStages[record.status] ?: "نیازمند بررسی") + " • " + record.createdAt.purchaseDate())
            Text("قیمت نسخهٔ " + record.quote.version.toPersian() + ": " + record.quote.snapshot.total.doorAmount())
            TextButton(onClick = { expanded = !expanded }) { Text(if (expanded) "بستن جزئیات" else "جزئیات و ادامه سفارش") }
            if (expanded) {
                record.items.forEachIndexed { index,row ->
                    val quoted = record.quote.snapshot.lines.getOrNull(index)
                    HorizontalDivider()
                    Text(quoted?.model?.title ?: "ردیف " + (index+1).toPersian(),fontWeight = FontWeight.Bold)
                    DoorSummary(row,quoted?.materials.orEmpty().map { it.title })
                }
                record.quote.snapshot.reasons.forEach { Text(it) }
                Text("پرداخت شده: " + record.paid.doorAmount())
                Text("مانده: " + record.remaining.doorAmount())
                if (record.status == "DRAFT") {
                    Button(enabled = !state.busy,onClick = { state.review(record,true) }) { Text("ارسال پیش‌نویس برای ثبت سفارش") }
                } else if (record.status in doorStages && record.status !in listOf("COMPLETED","CANCELLED") &&
                    record.quote.approved && record.customerAcceptedQuoteVersion != record.quote.version &&
                    record.quote.snapshot.matches(DoorInput(record.items))) {
                    Button(enabled = !state.busy,onClick = { state.review(record,false) }) {
                        Text("تأیید مشخصات و قیمت نسخهٔ " + record.quote.version.toPersian())
                    }
                }
                if (record.hasPendingPayment) Text("پرداخت قبلی هنوز در انتظار تأیید است.")
                else if (record.payments.lastOrNull()?.status in setOf("FAILED", "CANCELLED")) {
                    Text("پرداخت قبلی تأیید نشد.")
                }
                if (record.verifiedOutstanding(resumeExisting = true) != null) Button(enabled = !state.busy && !reading,onClick = {
                    state.pay(record) { url ->
                        if (launchPaymentBrowser(context, url, record.id)) returning = true
                        else vm.showMessage("مرورگر برای درگاه پیدا نشد.")
                    }
                }) { Text(if (record.hasPendingPayment) "ادامهٔ همان پرداخت" else "پرداخت مانده در درگاه") }
                TextButton(onClick = refresh, enabled = !state.busy && !reading) {
                    Text(if (reading) "در حال بررسی…" else "بررسی وضعیت همین سفارش")
                }
                if (state.paymentReadId == record.id) state.paymentResultError?.let {
                    Text(it, color = MaterialTheme.colorScheme.error)
                }
                if (paymentResult) state.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        }
    }
}

/** Same door card as order history, with the exact returned order loaded under the active login. */
@Composable
internal fun DoorPaymentResultScreen(orderId: String, vm: AppViewModel, onBack: () -> Unit) {
    val state = vm.doors
    val signedIn = vm.userProfile.isLoggedIn
    val result = state.paymentResult?.takeIf { it.id == orderId && signedIn }
    LaunchedEffect(orderId, signedIn) {
        if (signedIn) state.refreshPaymentResult(orderId, showInResult = true)
    }
    Scaffold { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding)
                .verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            TextButton(onClick = onBack) { Text("بازگشت") }
            Text("وضعیت پرداخت سفارش درب", style = MaterialTheme.typography.titleLarge)
            if (!signedIn) Text("برای بررسی نتیجه، با همان حساب وارد شوید.")
            else if (result != null) DoorHistoryCard(result, vm, paymentResult = true)
            else if (state.paymentResultLoading) Text("در حال دریافت وضعیت از سایت…")
            else {
                Text(state.paymentResultError ?: "نتیجهٔ سفارش هنوز دریافت نشده است.")
                TextButton(onClick = { state.refreshPaymentResult(orderId, showInResult = true) }) { Text("بررسی دوباره") }
            }
        }
    }
}

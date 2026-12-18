package com.agon.app.ui.screens

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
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
import com.agon.app.ui.components.DoorBlueprintCanvas
import com.agon.app.viewmodel.AppViewModel

@Composable
fun CustomDoorScreen(
    vm: AppViewModel,
    onBack: () -> Unit,
    onViewCustomOrders: () -> Unit,
    onLogin: () -> Unit,
) {
    val state = vm.doors
    val catalog = state.catalog
    var step by remember { mutableIntStateOf(if (state.rows.isEmpty()) 0 else 3) }
    var entry by remember { mutableStateOf(DoorEntry()) }
    var editing by remember { mutableStateOf<Int?>(null) }
    var localError by remember { mutableStateOf<String?>(null) }
    val scroll = rememberScrollState()
    val model = catalog?.models?.singleOrNull { it.active && it.id == entry.model }
    val free = !state.busy
    val back: () -> Unit = {
        if (step == 0 || step == 3) onBack()
        else { step--; localError = null }
    }
    BackHandler(enabled = step in 1..2, onBack = back)
    LaunchedEffect(Unit) { if (catalog == null) state.loadCatalog() }
    LaunchedEffect(step) { scroll.scrollTo(0); localError = null }

    Scaffold(topBar = {
        Surface(tonalElevation = 2.dp) {
            Row(Modifier.fillMaxWidth().padding(8.dp),verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = back) { Icon(Icons.AutoMirrored.Filled.ArrowForward, "بازگشت") }
                Text("سفارش درب اختصاصی", Modifier.weight(1f),fontWeight = FontWeight.Bold)
                TextButton(onClick = if (vm.userProfile.isLoggedIn) onViewCustomOrders else onLogin) {
                    Text(if (vm.userProfile.isLoggedIn) "سفارش‌ها" else "ورود")
                }
            }
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).imePadding().verticalScroll(scroll).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("مرحله " + (step + 1).toPersian() + " از ۴ • " +
                listOf("انتخاب مدل", "ابعاد و متریال", "جزئیات ساخت", "بازبینی و قیمت")[step],
                style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
            LinearProgressIndicator(progress = { (step+1)/4f }, modifier = Modifier.fillMaxWidth())
            if (catalog == null || catalog.models.none { it.active }) {
                Text(if (state.busy) "در حال دریافت مدل‌ها…" else "مدل قابل سفارش از فروشگاه دریافت نشد.")
                TextButton(onClick = state::loadCatalog, enabled = free) { Text("تلاش دوباره") }
            } else when (step) {
                0 -> {
                    if (state.rows.isNotEmpty()) TextButton(onClick = { step = 3 }) {
                        Text("بازگشت به فهرست درب‌ها (" + state.rows.size.toPersian() + ")")
                    }
                    catalog.models.filter { it.active }.forEach { option ->
                        OutlinedCard(onClick = {
                            if (entry.model != option.id) entry = DoorEntry(model = option.id)
                            step = 1
                        }, enabled = free, modifier = Modifier.fillMaxWidth()) {
                            DoorPicture(option.imageUrl, option.title)
                            Text(option.title, Modifier.padding(16.dp), fontWeight = FontWeight.Bold)
                        }
                    }
                }
                1 -> if (model != null) {
                    Text(model.title, fontWeight = FontWeight.Bold)
                    Text("اندازهٔ واقعی درب را به سانتی‌متر، با حداکثر یک رقم اعشار وارد کنید. مبنای قیمت را سایت محاسبه می‌کند.")
                    model.configuration.technical?.let {
                        Text("محدودهٔ فنی مدل: عرض ${it.minWidthMm.doorCm()} تا ${it.maxWidthMm.doorCm()}، ارتفاع ${it.minHeightMm.doorCm()} تا ${it.maxHeightMm.doorCm()} سانتی‌متر")
                    }
                    DoorNumber("عرض (سانتی‌متر)", entry.width) { entry = entry.copy(width = it) }
                    DoorNumber("ارتفاع (سانتی‌متر)", entry.height) { entry = entry.copy(height = it) }
                    DoorNumber("تعداد درب", entry.quantity, false) { entry = entry.copy(quantity = it) }
                    model.configuration.slots.forEach { slot ->
                        val choices = catalog.available(slot)
                        val selected = choices.singleOrNull { it.id == entry.chosen[slot.key] }
                        Text(slot.title + if (slot.required) " • الزامی" else " • اختیاری", fontWeight = FontWeight.SemiBold)
                        choices.forEach { material ->
                            OutlinedCard(onClick = { entry = entry.copy(chosen = entry.chosen + (slot.key to material.id)) },
                                modifier = Modifier.fillMaxWidth()) {
                                Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    RadioButton(selected = material == selected, onClick = {
                                        entry = entry.copy(chosen = entry.chosen + (slot.key to material.id))
                                    })
                                    publicBlogImage(material.imageUrl)?.let {
                                        CatalogImage(it, contentDescription = material.title,modifier = Modifier.size(68.dp),contentScale = ContentScale.Fit)
                                    }
                                    Text(material.title, Modifier.weight(1f).padding(8.dp))
                                }
                            }
                        }
                        if (slot.required && choices.isEmpty()) Text("این گزینه در حال حاضر موجود نیست.", color = MaterialTheme.colorScheme.error)
                        if (!slot.required && selected != null) TextButton(onClick = { entry = entry.copy(chosen = entry.chosen - slot.key) }) { Text("حذف انتخاب") }
                    }
                    Button(onClick = {
                        localError = when {
                            entry.line() == null -> "ابعاد باید مثبت و تعداد بین ۱ تا ۱۰۰۰ باشد."
                            model.configuration.slots.any { it.required && it.key !in entry.chosen } -> "همهٔ گزینه‌های الزامی را تکمیل کنید."
                            else -> null
                        }
                        if (localError == null) step = 2
                    }, modifier = Modifier.fillMaxWidth()) { Text("ادامه به مشخصات ساخت") }
                }
                2 -> if (model != null) {
                    Text(model.title + " • " + entry.width.toPersianDigits() + " × " + entry.height.toPersianDigits() + " سانتی‌متر")
                    DoorSelect("رنگ پروفیل", entry.color, doorColors) { entry = entry.copy(color = it) }
                    DoorSelect("مدل دستگیره", entry.handle.orEmpty(), linkedMapOf("" to "بدون انتخاب","L" to "L","45" to "۴۵ درجه")) {
                        entry = entry.copy(handle = it.ifBlank { null })
                    }
                    DoorSelect("سمت دستگیره",entry.handleSide,doorSides) { entry = entry.copy(handleSide = it) }
                    DoorSelect("محل گازور / لولا",entry.hingeSide,doorSides) { entry = entry.copy(hingeSide = it) }
                    DoorSelect("سوراخ‌کاری",entry.mode,linkedMapOf("STANDARD" to "استاندارد","CUSTOM" to "سفارشی")) {
                        entry = entry.copy(mode = it)
                    }
                    if (entry.mode == "CUSTOM") entry.holes.forEachIndexed { index, hole ->
                        DoorSelect("مرجع سوراخ " + (index+1).toPersian(),hole.second,linkedMapOf("TOP" to "بالا","BOTTOM" to "پایین")) {
                            entry = entry.hole(index,hole.first to it)
                        }
                        DoorNumber("فاصله از لبه (سانتی‌متر)",hole.first) { entry = entry.hole(index,it to hole.second) }
                    }
                    OutlinedTextField(entry.notes, { entry = entry.copy(notes = it.take(1000)) }, modifier = Modifier.fillMaxWidth(),
                        label = { Text("توضیحات ساخت (اختیاری)") })
                    entry.line()?.let { line ->
                        val direction = when (entry.hingeSide) {
                            "RIGHT" -> DoorOpeningDirection.RIGHT
                            "LEFT" -> DoorOpeningDirection.LEFT
                            "TOP" -> DoorOpeningDirection.TOP_LIFT
                            else -> null
                        }
                        if (direction != null && line.widthMm.toDouble() / line.heightMm in 0.18..4.0 &&
                            model.type in setOf("FORMLEX","DECOFIX")) {
                            DoorBlueprintCanvas(if (model.type == "FORMLEX") CustomDoorType.FRAMELEX else CustomDoorType.DECOFIX,
                                line.widthMm,line.heightMm,0xFF34425AL,0xFFDFE8EFL,false,direction)
                            Text("طرح شماتیک برای نمایش جهت لولاست؛ رنگ و جنس نمونهٔ واقعی نیست.",style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    Button(enabled = free, onClick = {
                        val row = entry.line()
                        if (row == null) localError = "ابعاد و تعداد را بررسی کنید."
                        else {
                            localError = catalog.validate(row)
                            if (localError == null) {
                                state.saveLine(row, editing)
                                editing = null
                                entry = DoorEntry()
                                step = 3
                            }
                        }
                    },modifier = Modifier.fillMaxWidth()) { Text("بازبینی این ردیف") }
                }
                3 -> {
                    state.rows.forEachIndexed { index, row ->
                        OutlinedCard(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(12.dp)) {
                                Text(catalog.models.firstOrNull { it.id == row.modelId }?.title ?: "مدل غیرفعال", fontWeight = FontWeight.Bold)
                                DoorSummary(row, row.selections.mapNotNull { opt -> catalog.materials.firstOrNull { it.id == opt.materialId }?.title })
                                Row {
                                    TextButton(enabled = free,onClick = { editing = index; entry = DoorEntry.from(row); step = 1 }) { Text("ویرایش") }
                                    TextButton(enabled = free,onClick = { state.remove(index); if (state.rows.isEmpty()) step = 0 }) { Text("حذف") }
                                }
                            }
                        }
                    }
                    OutlinedButton(onClick = { editing = null; entry = DoorEntry(); step = 0 }, enabled = free && state.rows.size < 50) { Text("افزودن یک ردیف دیگر") }
                    Button(onClick = state::fetchQuote, enabled = free && state.rows.isNotEmpty(), modifier = Modifier.fillMaxWidth()) { Text("محاسبه قیمت از سایت") }
                    state.preview?.let { quote ->
                        quote.lines.forEach { Text(it.model.title + " • " + it.total.doorAmount()) }
                        quote.reasons.forEach { Text(it) }
                        Text("جمع پیش‌فاکتور: " + quote.total.doorAmount(), fontWeight = FontWeight.Bold)
                        if (!vm.userProfile.isLoggedIn) Button(onClick = onLogin) { Text("ورود و ادامه ثبت") }
                        else {
                            OutlinedButton(onClick = { state.save(true,onViewCustomOrders) },enabled = free,modifier = Modifier.fillMaxWidth()) { Text("ذخیره پیش‌نویس در حساب") }
                            Button(onClick = { state.save(false,onViewCustomOrders) },enabled = free,modifier = Modifier.fillMaxWidth()) { Text("تأیید و ثبت سفارش ساخت") }
                            Text("در این مرحله پرداختی انجام نمی‌شود. قیمت قطعی و شرایط پرداخت را در سفارش‌های درب بررسی کنید.")
                        }
                    }
                }
            }
            if (state.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            (localError ?: state.error)?.let { Text(it,color = MaterialTheme.colorScheme.error) }
        }
    }
}

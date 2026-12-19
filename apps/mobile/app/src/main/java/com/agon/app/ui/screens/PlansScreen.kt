package com.agon.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.agon.app.data.remote.*
import com.agon.app.data.toAsciiDigits
import com.agon.app.data.toPersian
import com.agon.app.ui.components.CatalogImage
import com.agon.app.viewmodel.AppViewModel

@Composable
internal fun ProjectListsScreen(vm: AppViewModel,onBack: ()->Unit,onLogin: ()->Unit,onCart: ()->Unit,
    onShop: ()->Unit,onProduct: (String)->Unit) {
    val planner = vm.planner
    val signedIn = vm.userProfile.isLoggedIn
    val projects = planner.projects
    val selection = planner.selected
    var creating by remember { mutableStateOf(false) }
    var title by remember { mutableStateOf("") }
    val editable = !planner.busy && !planner.requiresRefresh && projects != null
    LaunchedEffect(signedIn) { if (signedIn) { planner.loadProjects(); vm.refreshOfficialCart() } }
    // Both operations serialize customer mutations; read the cart after the first project load if needed.
    LaunchedEffect(planner.busy,projects != null,signedIn) {
        if (signedIn && !planner.busy && projects != null && vm.serverCart == null && !vm.serverCartBusy && vm.serverCartErrorFa == null) vm.refreshOfficialCart()
    }
    CustomerPanel("لیست‌های پروژه", { planner.discardSelection(); onBack() }) {
        if (!signedIn) {
            item { Text("برای ذخیره و خرید دوبارهٔ لیست پروژه وارد شوید.") }
            item { Button(onClick = onLogin) { Text("ورود") } }
            return@CustomerPanel
        }
        item {
            Text("اقلام هر پروژه را با نام دلخواه ذخیره کنید. موقع افزودن دوباره، قیمت و موجودی از سایت خوانده می‌شود.")
            TextButton(onClick = planner::loadProjects, enabled = !planner.busy) { Text("تازه‌سازی لیست‌ها") }
        }
        if (planner.busy) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        planner.error?.let { problem -> item { Text(problem,color = MaterialTheme.colorScheme.error) } }
        if (projects != null) {
            if (selection != null) item {
                Text("مدل انتخاب‌شده: ${selection.label} • ${selection.line.quantity.toPersian()} عدد")
                Text("به یک لیست موجود اضافه کنید یا لیست تازه بسازید.")
                TextButton(onClick = planner::discardSelection, enabled = !planner.busy) { Text("انصراف از افزودن این کالا") }
            }
            if (projects.isEmpty()) item { Text("هنوز لیست پروژه‌ای ندارید.") }
            if (projects.size < MAX_PROJECTS) item {
                if (!creating) OutlinedButton(enabled = editable,onClick = { creating = true }) { Text("ساخت لیست جدید") }
                else {
                    OutlinedTextField(title,{ title = it.take(100) },Modifier.fillMaxWidth(),
                        singleLine=true,label={ Text("نام پروژه") },enabled=editable)
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Button(enabled=editable && title.isNotBlank(),onClick={
                            planner.save(title.trim(),direct=selection?.line) {
                                planner.discardSelection(); title = ""; creating = false
                            }
                        }) { Text("ذخیره") }
                        TextButton(enabled=!planner.busy,onClick={ creating=false; title="" }) { Text("انصراف") }
                    }
                    val cart = vm.serverCart
                    if (selection == null && cart != null && cart.lines.isNotEmpty()) OutlinedButton(
                        enabled=editable && title.isNotBlank() && !vm.serverCartBusy && vm.serverCartErrorFa == null,
                        onClick={ planner.save(title.trim(),fromCart=cart) { title=""; creating=false } }) {
                        Text("ذخیرهٔ اقلام سبد فعلی در این لیست")
                    }
                }
            } else item { Text("سقف ۲۵ لیست پر است.") }
            items(projects,key={ it.id }) { project ->
                key(project.version) {
                    var expanded by remember { mutableStateOf(false) }
                    var renaming by remember { mutableStateOf(false) }
                    var copying by remember { mutableStateOf(false) }
                    var displayName by remember { mutableStateOf(project.title) }
                    var allQuantities by remember { mutableStateOf(project.items.associate { it.variantId to it.quantity.toString() }) }
                    var deleteConfirm by remember { mutableStateOf(false) }
                    var addConfirm by remember { mutableStateOf(false) }
                    val stored = project.items.map { CartLineInput(it.variantId,it.quantity) }
                    val edited = project.items.filter { it.variantId in allQuantities }.mapNotNull { line ->
                        allQuantities[line.variantId]?.toAsciiDigits()?.toIntOrNull()?.takeIf { it in 1..NATIVE_LINE_LIMIT }
                            ?.let { CartLineInput(line.variantId,it) }
                    }
                    OutlinedCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp),Arrangement.spacedBy(7.dp)) {
                            Text(project.title,style=MaterialTheme.typography.titleMedium)
                            Text("${project.items.size.toPersian()} مدل")
                            TextButton(onClick={ expanded=!expanded }) { Text(if(expanded) "بستن جزئیات" else "مشاهدهٔ اقلام و ویرایش") }
                            if (selection != null) {
                                val existing = stored.singleOrNull { it.variantId==selection.line.variantId }
                                val total = (existing?.quantity ?: 0) + selection.line.quantity
                                val canAppend = total <= NATIVE_LINE_LIMIT && (existing!=null || stored.size < MAX_PROJECT_ENTRIES)
                                OutlinedButton(enabled=editable && canAppend,onClick={
                                    val next = if (existing == null) stored + selection.line
                                        else stored.map { if(it.variantId==existing.variantId) it.copy(quantity=total) else it }
                                    planner.edit(project,project.title,next) { planner.discardSelection() }
                                }) { Text("افزودن مدل انتخاب‌شده به این لیست") }
                            }
                            if (expanded) {
                                if (project.items.isEmpty()) Text("این لیست خالی است؛ از صفحهٔ محصول مدل را اضافه کنید.")
                                project.items.forEach { line ->
                                    Text(line.title)
                                    Text(line.sku,style=MaterialTheme.typography.labelSmall)
                                    if (renaming && !copying) {
                                        Row(horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                                            allQuantities[line.variantId]?.let { qty ->
                                                OutlinedTextField(qty,{ value -> allQuantities=allQuantities+(line.variantId to
                                                    value.toAsciiDigits().filter { it in '0'..'9' }.take(6)) },Modifier.weight(1f),
                                                    label={ Text("تعداد") },enabled=editable,singleLine=true,
                                                    keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Number))
                                                TextButton(enabled=editable,onClick={ allQuantities=allQuantities-line.variantId }) { Text("حذف از لیست") }
                                            } ?: TextButton(enabled=editable,onClick={
                                                allQuantities=allQuantities+(line.variantId to line.quantity.toString())
                                            }) { Text("بازگرداندن ردیف") }
                                        }
                                    } else Text("تعداد: ${line.quantity.toPersian()}")
                                    line.productSlug?.takeIf(::validCompareSlug)?.let { slug ->
                                        TextButton(onClick={onProduct(slug)}) { Text("مشاهده کالا") }
                                    }
                                    HorizontalDivider()
                                }
                                if (renaming) {
                                    OutlinedTextField(displayName,{ displayName=it.take(100) },Modifier.fillMaxWidth(),
                                        enabled=editable,label={ Text("نام پروژه") },singleLine=true)
                                    Row {
                                        Button(enabled=editable && displayName.isNotBlank() && (copying || edited.size==allQuantities.size),
                                            onClick={ planner.edit(project,displayName.trim(),if(copying) stored else edited,duplicate=copying) {
                                                copying=false; renaming=false
                                            } }) { Text(if(copying) "ساخت کپی" else "ذخیره تغییرات") }
                                        TextButton(enabled=!planner.busy,onClick={ renaming=false; copying=false }) { Text("انصراف") }
                                    }
                                } else {
                                    TextButton(enabled=editable,onClick={
                                        displayName=project.title; allQuantities=project.items.associate { it.variantId to it.quantity.toString() }
                                        renaming=true
                                    }) { Text("ویرایش نام و تعداد") }
                                    TextButton(enabled=editable && projects.size<MAX_PROJECTS,onClick={ displayName=""; copying=true; renaming=true }) { Text("ساخت کپی") }
                                    TextButton(enabled=editable,onClick={ deleteConfirm=true }) { Text("حذف لیست",color=MaterialTheme.colorScheme.error) }
                                }
                            }
                            Button(enabled=editable && project.items.isNotEmpty(),onClick={addConfirm=true}) {
                                Text("افزودن همه با قیمت فعلی به سبد")
                            }
                        }
                    }
                    if (deleteConfirm) AlertDialog(onDismissRequest={deleteConfirm=false},title={Text("حذف لیست پروژه")},
                        text={Text("«${project.title}» حذف شود؟ سفارش‌ها و سبد خرید تغییر نمی‌کنند.")},
                        confirmButton={TextButton(onClick={ deleteConfirm=false; planner.remove(project) }) { Text("حذف لیست") }},
                        dismissButton={TextButton(onClick={deleteConfirm=false}){Text("انصراف")}})
                    if (addConfirm) AlertDialog(onDismissRequest={addConfirm=false},title={Text("افزودن به سبد")},
                        text={Text("اقلام به سبد فعلی اضافه می‌شوند؛ قیمت یا موجودی قدیمی ذخیره نمی‌شود.")},
                        confirmButton={TextButton(onClick={addConfirm=false; planner.add(project,onCart)}){Text("افزودن اقلام")}},
                        dismissButton={TextButton(onClick={addConfirm=false}){Text("انصراف")}})
                }
            }
            item { TextButton(onClick=onShop) { Text("انتخاب کالا از فروشگاه") } }
        }
    }
}

@Composable
internal fun TradeScreen(vm: AppViewModel,onBack: ()->Unit,onLogin: ()->Unit,onCart: ()->Unit) {
    val state=vm.planner
    val signedIn=vm.userProfile.isLoggedIn
    LaunchedEffect(signedIn) { if(signedIn) state.loadTrade() }
    var name by remember { mutableStateOf("") }
    var raw by remember { mutableStateOf("") }
    val trade=state.trade
    val enabled=!state.busy && !state.requiresRefresh
    CustomerPanel("خرید همکاری",onBack) {
        if(!signedIn) {
            item { Text("برای درخواست و خرید همکاری وارد حساب شوید.") }
            item { Button(onClick=onLogin){Text("ورود")} }
            return@CustomerPanel
        }
        item { TextButton(enabled=!state.busy,onClick=state::loadTrade){Text("دریافت وضعیت تازه")} }
        if(state.busy) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        state.error?.let { error -> item{Text(error,color=MaterialTheme.colorScheme.error)} }
        if(trade!=null) {
            val current=trade.trade
            item {
                val label=when(current?.status) {
                    "APPROVED" -> "تأییدشده"
                    "PENDING" -> "در انتظار بررسی فروشگاه"
                    "REJECTED" -> "تأیید نشده"
                    "REVOKED" -> "دسترسی لغو شده"
                    else -> "هنوز درخواستی ثبت نشده است"
                }
                Text(label,style=MaterialTheme.typography.titleMedium)
                current?.businessName?.let { Text(it) }
            }
            if(current?.status !in setOf("APPROVED","PENDING")) item {
                OutlinedTextField(name,{name=it.take(120)},Modifier.fillMaxWidth(),label={Text("نام کارگاه یا کسب‌وکار")},
                    enabled=enabled,singleLine=true)
                Button(enabled=enabled && name.isNotBlank(),onClick={state.apply(name.trim())}){Text("درخواست بررسی حساب همکاری")}
            }
            if(current?.status == "APPROVED") {
                item {
                    Text("خرید سریع با کد کالا",style=MaterialTheme.typography.titleMedium)
                    Text("در هر خط یک کد SKU و تعداد را با فاصله وارد کنید.")
                    OutlinedTextField(raw,{ raw=it.take(MAX_QUICK_TEXT); state.clearQuote() },Modifier.fillMaxWidth(),
                        enabled=enabled && !state.pendingQuick,label={Text("کد کالا و تعداد")},minLines=4)
                    Button(enabled=enabled && !state.pendingQuick && raw.isNotBlank(),
                        onClick={state.preview(raw)}) { Text("دریافت قیمت و موجودی") }
                }
                state.quote?.let { (request,result) ->
                    items(result.lines,key={it.sku}) { line ->
                        OutlinedCard(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(10.dp),Arrangement.spacedBy(5.dp)) {
                                Text("${line.sku} • تعداد ${line.quantity.toPersian()}")
                                Text(when(line.status) {
                                    "READY" -> "موجود برای تعداد درخواست‌شده"
                                    "SKU_UNAVAILABLE" -> "این کد در دسترس نیست"
                                    "INSUFFICIENT_STOCK" -> "موجودی برای این تعداد کافی نیست"
                                    else -> "سقف تعداد یا ظرفیت سبد تکمیل است"
                                })
                                line.projectedLineTotal?.let { Text("مبلغ ردیف در سبد: " + it.purchaseLabel()) }
                            }
                        }
                    }
                    item {
                        result.cartPayable?.let { Text("مبلغ کالاهای سبد پس از افزودن: " + it.purchaseLabel()) }
                        if(result.canCommit(request)) Button(enabled=!state.busy,onClick={
                            state.quickCommit { raw=""; onCart() }
                        }) { Text(if(state.pendingQuick)"پیگیری همان درخواست" else "افزودن همه به سبد") }
                    }
                }
            }
        }
    }
}

@Composable
internal fun CompareScreen(vm: AppViewModel,onBack: ()->Unit,onShop: ()->Unit,onProduct: (String)->Unit) {
    val compare=vm.compare
    val slugs=compare.slugs
    val items=compare.items
    var onlyDifferences by remember { mutableStateOf(false) }
    LaunchedEffect(slugs) { compare.load() }
    val rows=remember(items,onlyDifferences) { compareRows(items).filter { !onlyDifferences || it.different } }
    val categoryMismatch=items.map { it.product.categoryId.ifBlank { it.product.id } }.distinct().size>1
    CustomerPanel("مقایسه کالاها",onBack) {
        item {
            TextButton(onClick=onShop) { Text("انتخاب از فروشگاه") }
            if(slugs.size<2) Text("برای مقایسه دست‌کم دو کالا انتخاب کنید.")
            if(compare.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
            else if(compare.unavailable.isNotEmpty()) {
                Text("اطلاعات بعضی از کالاهای انتخاب‌شده دریافت نشد.")
                TextButton(onClick=compare::load) { Text("تلاش دوباره") }
                compare.unavailable.forEach { slug ->
                    TextButton(onClick={compare.toggle(slug)}) { Text("حذف $slug") }
                }
            }
        }
        if(items.isNotEmpty()) item {
            if(items.size>1) {
                Row {
                    Switch(onlyDifferences,{onlyDifferences=it})
                    Text("فقط تفاوت‌های تأییدشده",Modifier.padding(10.dp))
                }
            }
            if(categoryMismatch) Text("مشخصات فنی دسته‌های متفاوت جداگانه نمایش داده می‌شوند.")
            if(onlyDifferences && rows.isEmpty()) Text("تفاوتی بر اساس اطلاعات موجود پیدا نشد.")
            Column(Modifier.horizontalScroll(rememberScrollState()),Arrangement.spacedBy(7.dp)) {
                Row(horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                    Spacer(Modifier.width(108.dp))
                    items.forEach { item ->
                        val product=item.product
                        OutlinedCard(Modifier.width(148.dp)) {
                            Column(Modifier.padding(8.dp)) {
                                CatalogImage(url=product.imageUrls.firstOrNull(),fallbackRes=null,
                                    contentDescription=product.titleFa,modifier=Modifier.fillMaxWidth().height(80.dp))
                                Text(product.titleFa,style=MaterialTheme.typography.titleSmall)
                                TextButton(onClick={onProduct(product.id)}){Text("مشاهده کالا")}
                                TextButton(onClick={compare.toggle(product.slug)}){Text("حذف از مقایسه")}
                            }
                        }
                    }
                }
                rows.forEach { row ->
                    Row(horizontalArrangement=Arrangement.spacedBy(6.dp)) {
                        Text(row.label,Modifier.width(108.dp),style=MaterialTheme.typography.labelMedium)
                        row.values.forEach { value ->
                            Text(value ?: "داده‌ای نیست",Modifier.width(148.dp).padding(horizontal=6.dp),
                                color=if(row.different) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
                        }
                    }
                    HorizontalDivider()
                }
            }
        }
    }
}

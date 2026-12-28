package com.agon.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.agon.app.data.remote.*
import com.agon.app.viewmodel.AppViewModel
import kotlinx.coroutines.CancellationException

@Composable
internal fun AccountEditor(vm: AppViewModel, customer: CustomerAccountDto) {
    val hub = vm.hub
    var first by remember(customer.id) { mutableStateOf(customer.firstName.orEmpty()) }
    var last by remember(customer.id) { mutableStateOf(customer.lastName.orEmpty()) }
    var editing by remember(customer.id) { mutableStateOf<String?>(null) }
    var deleting by remember(customer.id, customer.version) { mutableStateOf<String?>(null) }
    val editable = !hub.profileBusy && !hub.requiresReload
    val hasNameChange = first.trim() != customer.firstName.orEmpty() || last.trim() != customer.lastName.orEmpty()
    deleting?.let { id ->
        customer.addresses.singleOrNull { it.id == id }?.let { addr ->
            DeleteAddressDialog(customer, addr, editable, onClose = { deleting = null }) { book ->
                hub.saveAddresses(book)
                deleting = null
            }
        }
    }
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), Arrangement.spacedBy(10.dp)) {
            Text("مشخصات حساب", style = MaterialTheme.typography.titleMedium)
            Text("شماره تأییدشده: ${customer.mobile}")
            OutlinedTextField(first, { if (it.length <= 100) first = it }, Modifier.fillMaxWidth(),
                label = { Text("نام") }, singleLine = true, enabled = editable && editing == null)
            OutlinedTextField(last, { if (it.length <= 100) last = it }, Modifier.fillMaxWidth(),
                label = { Text("نام خانوادگی") }, singleLine = true, enabled = editable && editing == null)
            Button(enabled = editable && editing == null && first.isNotBlank() && last.isNotBlank() && hasNameChange,
                onClick = { hub.rename(NameChange(customer.version, first.trim(), last.trim())) }) { Text("ذخیره مشخصات") }
            if (hasNameChange) TextButton(enabled = !hub.profileBusy, onClick = {
                first = customer.firstName.orEmpty(); last = customer.lastName.orEmpty()
            }) { Text("انصراف از تغییر نام") }
            HorizontalDivider()
            Text("نشانی‌ها", style = MaterialTheme.typography.titleMedium)
            if (customer.addresses.isEmpty()) Text("هنوز نشانی‌ای ثبت نکرده‌اید.")
            customer.addresses.forEach { addr ->
                Text(addr.label + if (addr.isDefault) " • پیش‌فرض" else "", style = MaterialTheme.typography.titleSmall)
                Text("${addr.receiverName}، ${addr.city}، ${addr.addressLine}")
                TextButton(enabled = editable && !hasNameChange && editing == null,
                    onClick = { editing = addr.id }) { Text("ویرایش ${addr.label}") }
                TextButton(enabled = editable && !hasNameChange && editing == null,
                    onClick = { deleting = addr.id }) { Text("حذف ${addr.label}") }
            }
            if (editing == null && customer.addresses.size < 20) OutlinedButton(
                enabled = editable && !hasNameChange, onClick = { editing = "" }) { Text("افزودن نشانی") }
            editing?.let { id ->
                val old = customer.addresses.singleOrNull { it.id == id }
                key(id) {
                    if (id.isEmpty() || old != null) EditAddress(customer, old, editable, hub::saveAddresses) { editing = null }
                }
            }
            if (hub.profileBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
            hub.profileError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            if (hub.profileError != null || !hasNameChange && editing == null) {
                TextButton(enabled = !hub.profileBusy, onClick = hub::reload) { Text("دریافت آخرین اطلاعات حساب") }
            }
        }
    }
}

@Composable
private fun EditAddress(account: CustomerAccountDto, original: CustomerAddressDto?, enabled: Boolean,
    send: (AddressBook) -> Unit, close: () -> Unit) {
    var label by remember { mutableStateOf(original?.label.orEmpty()) }
    var receiver by remember { mutableStateOf(original?.receiverName ?: listOfNotNull(account.firstName, account.lastName).joinToString(" ")) }
    var mobile by remember { mutableStateOf(original?.mobile ?: account.mobile) }
    var postal by remember { mutableStateOf(original?.postalCode.orEmpty()) }
    var line by remember { mutableStateOf(original?.addressLine.orEmpty()) }
    val requiredDefault = account.addresses.isEmpty() || original?.isDefault == true
    var primary by remember { mutableStateOf(requiredDefault) }
    var geography by remember { mutableStateOf<CheckoutGeography?>(null) }
    var provinceId by remember { mutableStateOf("") }
    var cityId by remember { mutableStateOf("") }
    var error by remember { mutableStateOf(false) }
    var retry by remember { mutableIntStateOf(0) }
    LaunchedEffect(retry) {
        error = false
        try {
            val result = NetworkModule.nativeCheckoutApi.destinations().data
            require(result.version > 0 && result.provinces.isNotEmpty())
            geography = result
            val province = result.provinces.singleOrNull { it.code == original?.provinceCode }
            provinceId = province?.id.orEmpty()
            cityId = province?.cities?.singleOrNull { it.name == original?.city }?.id.orEmpty()
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { error = true }
    }
    val province = geography?.provinces?.singleOrNull { it.id == provinceId }
    val city = province?.cities?.singleOrNull { it.id == cityId }
    val destination = geography?.deliveryAddress(provinceId, cityId, line, postal, receiver, mobile)
    val book = if (destination != null && label.isNotBlank()) runCatching {
        account.replaceAddress(original?.id, SavedAddressInput(label.trim(), destination.recipient,
            destination.mobile, destination.provinceCode, destination.city, destination.address, destination.postalCode, primary))
    }.getOrNull() else null
    Text(if (original == null) "نشانی جدید" else "ویرایش نشانی", style = MaterialTheme.typography.titleMedium)
    if (error) TextButton(onClick = { retry++ }) { Text("دریافت استان‌ها ناموفق بود؛ تلاش دوباره") }
    else if (geography == null) LinearProgressIndicator(Modifier.fillMaxWidth())
    OutlinedTextField(label, { if (it.length <= 60) label = it }, Modifier.fillMaxWidth(),
        label = { Text("عنوان نشانی") }, singleLine = true, enabled = enabled)
    OutlinedTextField(receiver, { if (it.length <= 120) receiver = it }, Modifier.fillMaxWidth(),
        label = { Text("نام گیرنده") }, singleLine = true, enabled = enabled)
    OutlinedTextField(mobile, { if (it.length <= 20) mobile = it }, Modifier.fillMaxWidth(),
        label = { Text("شماره همراه گیرنده") }, singleLine = true, enabled = enabled,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone))
    SelectionRow("استان", province?.name, geography?.provinces.orEmpty().map { it.id to it.name }, enabled) {
        if (provinceId != it) { provinceId = it; cityId = "" }
    }
    SelectionRow("شهر", city?.name, province?.cities.orEmpty().map { it.id to it.name }, enabled) { cityId = it }
    OutlinedTextField(line, { if (it.length <= 400) line = it }, Modifier.fillMaxWidth(),
        label = { Text("نشانی دقیق، پلاک و واحد") }, minLines = 2, enabled = enabled)
    OutlinedTextField(postal, { if (it.length <= 20) postal = it }, Modifier.fillMaxWidth(),
        label = { Text("کد پستی ۱۰ رقمی") }, singleLine = true, enabled = enabled,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
        Switch(primary, { primary = it }, enabled = enabled && !requiredDefault)
        Text("نشانی پیش‌فرض", Modifier.padding(horizontal = 10.dp))
    }
    if (book == null) Text("نام، نشانی، شهر، شماره همراه و کد پستی معتبر را کامل کنید.", style = MaterialTheme.typography.bodySmall)
    Row {
        Button(onClick = { book?.let(send) }, enabled = enabled && book != null) { Text("ذخیره نشانی") }
        TextButton(onClick = close, enabled = enabled) { Text("انصراف") }
    }
}

@Composable
private fun DeleteAddressDialog(account: CustomerAccountDto, address: CustomerAddressDto, enabled: Boolean,
    onClose: () -> Unit, onDelete: (AddressBook) -> Unit) {
    val alternatives = account.addresses.filterNot { it.id == address.id }
    val needsDefault = address.isDefault && alternatives.isNotEmpty()
    var replacement by remember(address.id) { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("حذف نشانی ذخیره‌شده") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("نشانی «${address.label}» از حساب حذف شود؟")
                if (needsDefault) {
                    SelectionRow("نشانی پیش‌فرض جدید", alternatives.singleOrNull { it.id == replacement }?.label,
                        alternatives.map { it.id to it.label }, enabled) { replacement = it }
                }
            }
        },
        confirmButton = {
            TextButton(enabled = enabled && (!needsDefault || replacement != null),
                onClick = { onDelete(account.removeAddress(address.id, replacement)) }) { Text("تأیید حذف") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("انصراف") } },
    )
}

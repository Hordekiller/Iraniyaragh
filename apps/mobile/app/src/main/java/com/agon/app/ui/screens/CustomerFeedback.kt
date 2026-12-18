package com.agon.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.agon.app.data.remote.*
import com.agon.app.data.toPersian
import com.agon.app.data.toPersianDigits
import com.agon.app.viewmodel.AppViewModel

@Composable
internal fun CustomerComment(value: PublicComment) {
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), Arrangement.spacedBy(8.dp)) {
            Text(value.authorName + if (value.verifiedPurchase) " • خریدار تأییدشده" else "",
                style = MaterialTheme.typography.titleSmall)
            Text("${value.rating.toString().toPersianDigits()} از ۵ • ${value.publishedAt.take(10).toPersianDigits()}",
                style = MaterialTheme.typography.labelMedium)
            value.title?.let { Text(it, style = MaterialTheme.typography.titleMedium) }
            Text(value.body)
            value.staffReply?.let { Text("پاسخ فروشگاه: $it", color = MaterialTheme.colorScheme.primary) }
        }
    }
}

@Composable
fun ReviewsScreen(productId: String, vm: AppViewModel, onBack: () -> Unit) {
    val product = vm.detailProduct?.takeIf { it.id == productId } ?: vm.allProducts.singleOrNull { it.id == productId }
    val feedback = vm.feedback
    val slug = product?.slug
    val signedIn = vm.userProfile.isLoggedIn
    LaunchedEffect(slug, signedIn) {
        if (slug != null) {
            feedback.load(slug)
            if (signedIn) feedback.checkOwn(slug)
        }
    }
    CustomerPanel("دیدگاه‌ها", onBack) {
        if (product == null || slug == null || !reviewSlug.matches(slug)) {
            item { Text("اطلاعات محصول در دسترس نیست؛ به صفحه محصول برگردید.") }
            return@CustomerPanel
        }
        item { Text(product.titleFa, style = MaterialTheme.typography.titleMedium) }
        if (feedback.slug != slug) return@CustomerPanel
        val page = feedback.page
        val owner = feedback.owner
        if (page != null) item {
            val stats = page.summary
            Text(stats.average?.let { "میانگین ${it.toString().toPersianDigits()} از ۵ • ${stats.count.toPersian()} دیدگاه" }
                ?: "هنوز امتیازی ثبت نشده است.")
        }
        if (!signedIn) item { Text("برای ثبت دیدگاه، با حسابی که این کالا را تحویل گرفته وارد شوید.") }
        if (feedback.checking || feedback.saving || feedback.loading) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        if (signedIn && feedback.problem != null) item {
            Text(feedback.problem.orEmpty(), color = MaterialTheme.colorScheme.error)
            TextButton(onClick = { feedback.checkOwn(slug) }) { Text("تازه‌سازی وضعیت دیدگاه من") }
        }
        if (signedIn && owner != null) item {
            val previous = owner.review
            if (previous != null) {
                val status = when (previous.status) {
                    "APPROVED" -> "منتشر شده"
                    "PENDING" -> "در انتظار بررسی"
                    "REJECTED" -> "تأیید نشده"
                    "HIDDEN" -> "مخفی شده"
                    else -> "دریافت وضعیت از فروشگاه"
                }
                Text("دیدگاه من • $status", style = MaterialTheme.typography.titleSmall)
                Text(previous.body)
                previous.moderationNote?.let { Text("یادداشت فروشگاه: $it") }
            }
            if (owner.writable) {
                key(slug, previous?.version) {
                    var expanded by remember { mutableStateOf(false) }
                    var stars by remember { mutableStateOf(previous?.rating ?: 0.0) }
                    var title by remember { mutableStateOf(previous?.title.orEmpty()) }
                    var body by remember { mutableStateOf(previous?.body.orEmpty()) }
                    val canEdit = !feedback.saving && !feedback.checking
                    if (!expanded) {
                        OutlinedButton(onClick = { expanded = true }) { Text(if (previous == null) "ثبت دیدگاه" else "ویرایش دیدگاه") }
                    } else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        SelectionRow("امتیاز", stars.takeIf { it > 0 }?.let { "${it.toString().toPersianDigits()} از ۵" },
                            (1..5).map { it.toString() to "${it.toPersian()} از ۵" }, canEdit) { stars = it.toDouble() }
                        OutlinedTextField(title, { if (it.length <= 100) title = it }, Modifier.fillMaxWidth(),
                            label = { Text("عنوان اختیاری") }, singleLine = true, enabled = canEdit)
                        OutlinedTextField(body, { if (it.length <= 2000) body = it }, Modifier.fillMaxWidth(),
                            label = { Text("متن دیدگاه") }, minLines = 3, enabled = canEdit,
                            supportingText = { Text("حداقل ۱۰ نویسه • ${body.trim().length.toPersian()} از ۲۰۰۰") })
                        Text("دیدگاه پس از بررسی فروشگاه نمایش داده می‌شود.", style = MaterialTheme.typography.bodySmall)
                        Button(modifier = Modifier.fillMaxWidth(), enabled = canEdit && stars in 1.0..5.0 &&
                            body.trim().length in 10..2000 && (previous == null || body.trim() != previous.body ||
                                title.trim() != previous.title.orEmpty() || stars != previous.rating),
                            onClick = { feedback.submit(slug, ReviewWrite(stars, title.trim().ifBlank { null },
                                body.trim(), previous?.version)) }) { Text("ارسال برای بررسی") }
                        TextButton(enabled = canEdit, onClick = { expanded = false }) { Text("انصراف") }
                    }
                }
            } else if (owner.reason == "NOT_PURCHASED") Text("ثبت دیدگاه پس از تحویل خرید این کالا فعال می‌شود.")
        }
        if (feedback.failed) item {
            TextButton(onClick = { feedback.load(slug, force = true) }) { Text("دیدگاه‌ها دریافت نشدند؛ تلاش دوباره") }
        }
        if (page != null) {
            items(page.items, key = { it.id }) { CustomerComment(it) }
            if (page.meta.page < page.meta.pages) item {
                OutlinedButton(enabled = !feedback.loading, onClick = { feedback.load(slug, more = true) }) { Text("دیدگاه‌های بیشتر") }
            }
        }
    }
}

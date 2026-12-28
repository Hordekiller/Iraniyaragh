package com.agon.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.agon.app.data.remote.*
import com.agon.app.data.toPersian
import com.agon.app.data.toPersianDigits
import com.agon.app.viewmodel.AppViewModel

@Composable
internal fun CustomerPanel(title: String, onBack: () -> Unit, content: LazyListScope.() -> Unit) {
    Column(Modifier.fillMaxSize().imePadding()) {
        Surface(tonalElevation = 2.dp) {
            Row(Modifier.fillMaxWidth().padding(8.dp), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                TextButton(onClick = onBack) { Text("بازگشت") }
                Text(title, style = MaterialTheme.typography.titleMedium)
            }
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp), content = content)
    }
}

@Composable
fun NotificationsScreen(vm: AppViewModel, onBack: () -> Unit, onDeepLink: (String) -> Unit) {
    val hub = vm.hub
    val current = hub.inbox
    val signedIn = vm.userProfile.isLoggedIn
    LaunchedEffect(hub.customer?.id) {
        if (signedIn) {
            hub.loadInbox()
            hub.loadNewsletter()
        }
    }
    CustomerPanel("اعلان‌های حساب", onBack) {
        if (!signedIn) {
            item { Text("برای مشاهده اعلان‌ها وارد حساب خود شوید.") }
            item { Button(onClick = { onDeepLink("auth") }) { Text("ورود به حساب") } }
            return@CustomerPanel
        }
        item { SmsPreferences(hub) }
        item {
            Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween) {
                TextButton(enabled = !hub.inboxBusy, onClick = { hub.loadInbox() }) { Text("تازه‌سازی") }
                if ((current?.unreadCount ?: 0) > 0) TextButton(enabled = !hub.inboxBusy,
                    onClick = { hub.markRead() }) { Text("خواندن همه (${current!!.unreadCount.toPersian()})") }
            }
        }
        if (hub.inboxBusy) item { LinearProgressIndicator(Modifier.fillMaxWidth()) }
        if (hub.inboxFailed) item { Text("پاسخ سرور دریافت نشد؛ فهرست را تازه کنید.", color = MaterialTheme.colorScheme.error) }
        if (current != null) {
            if (current.items.isEmpty() && !hub.inboxFailed) item { Text("اعلانی برای نمایش ندارید.") }
            items(current.items, key = { it.id }) { row ->
                OutlinedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp), Arrangement.spacedBy(6.dp)) {
                        Text(if (row.read) row.title else "خوانده‌نشده • ${row.title}", style = MaterialTheme.typography.titleMedium)
                        Text(row.body)
                        Text(row.createdAt.take(10).toPersianDigits(), style = MaterialTheme.typography.labelMedium)
                        Row {
                            if (!row.read) TextButton(enabled = !hub.inboxBusy, onClick = { hub.markRead(row.id) }) { Text("خواندم") }
                            row.internalRoute()?.let { route ->
                                TextButton(onClick = { onDeepLink(route) }) { Text("مشاهده جزئیات") }
                            }
                        }
                    }
                }
            }
            if (current.nextCursor != null) item {
                OutlinedButton(enabled = !hub.inboxBusy, onClick = { hub.loadInbox(true) }) { Text("اعلان‌های بیشتر") }
            }
        }
    }
}

@Composable
private fun SmsPreferences(hub: com.agon.app.viewmodel.CustomerHub) {
    val preference = hub.newsletter
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp), Arrangement.spacedBy(6.dp)) {
            Text("تنظیمات پیامک اختیاری", style = MaterialTheme.typography.titleMedium)
            if (hub.newsletterBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
            hub.newsletterError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            if (preference == null) {
                TextButton(enabled = !hub.newsletterBusy, onClick = hub::loadNewsletter) { Text("دریافت تنظیمات پیامک") }
            } else {
                val sms = preference.channels.sms
                Text("عضویت خبرنامه برای دریافت خبر محصولات و پیشنهادهای فروشگاه اختیاری است.")
                if (sms.enabled || sms.available && sms.verified) {
                    TextButton(enabled = !hub.newsletterBusy, onClick = { hub.setNewsletter(!sms.enabled) }) {
                        Text(if (sms.enabled) "لغو عضویت خبرنامه پیامکی" else "عضویت در خبرنامه پیامکی")
                    }
                } else {
                    Text("عضویت پیامکی برای این حساب در دسترس نیست.")
                }
                preference.reviewInvitations?.takeIf { it.enabled || sms.enabled && it.available }?.let { review ->
                    Text("دعوت ثبت نظر پس از تحویل سفارش، اجازه‌ای جداگانه است.")
                    TextButton(enabled = !hub.newsletterBusy, onClick = { hub.setReviewInvitations(!review.enabled) }) {
                        Text(if (review.enabled) "لغو دعوت پیامکی ثبت نظر" else "اجازهٔ دعوت پیامکی ثبت نظر")
                    }
                }
            }
        }
    }
}

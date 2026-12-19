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
    LaunchedEffect(signedIn) { if (signedIn) hub.loadInbox() }
    CustomerPanel("اعلان‌های حساب", onBack) {
        if (!signedIn) {
            item { Text("برای مشاهده اعلان‌ها وارد حساب خود شوید.") }
            item { Button(onClick = { onDeepLink("auth") }) { Text("ورود به حساب") } }
            return@CustomerPanel
        }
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

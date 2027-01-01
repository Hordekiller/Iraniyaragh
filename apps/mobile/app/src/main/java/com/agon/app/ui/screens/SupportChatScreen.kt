package com.agon.app.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.agon.app.data.remote.ChatMessage
import com.agon.app.data.toPersian
import com.agon.app.data.toPersianDigits
import com.agon.app.ui.theme.DeepGreen
import com.agon.app.ui.theme.DeepGreenDark
import com.agon.app.viewmodel.AppViewModel
import com.agon.app.viewmodel.ChatController
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.delay

@Composable
internal fun SupportChatScreen(vm: AppViewModel, topic: String?, onBack: () -> Unit, onLogin: () -> Unit) {
    val chat = vm.chat
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val browser = LocalUriHandler.current
    val website = {
        try {
            browser.openUri("https://iraniyaragh.com/contact")
        } catch (_: Exception) {
            vm.showMessage("مرورگر در دسترس نیست.")
        }
    }
    LaunchedEffect(chat, lifecycle) {
        if (chat != null) lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (!chat.expired) {
                chat.refresh()
                delay(15_000)
            }
        }
    }
    ChatContent(chat, topic, vm.authBusy, onBack, onLogin, vm::logout, website)
}

@Composable
internal fun ChatContent(chat: ChatController?, topic: String?, authBusy: Boolean, onBack: () -> Unit,
    onLogin: () -> Unit, onLogout: () -> Unit, website: () -> Unit) {
    Column(Modifier.fillMaxSize().imePadding()) {
        Row(
            Modifier.fillMaxWidth().background(Brush.horizontalGradient(listOf(DeepGreen, DeepGreenDark)))
                .padding(horizontal = 4.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "بازگشت", tint = Color.White) }
            Surface(shape = CircleShape, color = Color.White.copy(alpha = .15f)) {
                Icon(Icons.Outlined.SupportAgent, null, Modifier.padding(10.dp), tint = Color.White)
            }
            Column(Modifier.weight(1f).padding(horizontal = 10.dp)) {
                Text("پشتیبانی ایرانی یراق", style = MaterialTheme.typography.titleMedium, color = Color.White)
                Text(when {
                    chat == null || chat.expired -> "ورود به حساب"
                    chat.needsContact -> "تأیید مشخصات"
                    else -> "گفت‌وگوی خصوصی"
                }, style = MaterialTheme.typography.bodySmall, color = Color(0xFFD5E7FF))
            }
            if (chat != null && !chat.expired) {
                IconButton(onClick = chat::refresh, enabled = !chat.reading && !chat.sending) {
                    Icon(Icons.Outlined.Refresh, "دریافت پیام‌های تازه", tint = Color.White)
                }
            }
        }
        Box(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
            val dot = MaterialTheme.colorScheme.primary.copy(alpha = .12f)
            Canvas(Modifier.matchParentSize()) {
                val step = 20.dp.toPx()
                for (x in 1..(size.width / step).toInt()) {
                    for (y in 1..(size.height / step).toInt()) {
                        drawCircle(dot, 1.dp.toPx(), Offset(x * step, y * step))
                    }
                }
            }
            when {
                authBusy && chat == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                chat == null -> ChatIntro("چه کمکی از دستمان برمی‌آید؟", website) {
                    Text("برای پرسیدن سؤال و دیدن پاسخ‌ها در دستگاه‌های دیگر، با شمارهٔ همراه خود وارد شوید.")
                    Button(onClick = onLogin, modifier = Modifier.fillMaxWidth()) { Text("ورود و شروع گفت‌وگو") }
                }
                chat.expired -> ChatIntro("ورود دوباره", website) {
                    Text("نشست شما معتبر نیست. برای ادامه از حساب فعلی خارج شوید و دوباره وارد شوید.")
                    Button(onClick = onLogout) { Text("خروج از حساب") }
                }
                chat.thread == null && chat.readError == null -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                chat.thread == null -> ChatIntro("اتصال به پشتیبانی", website) {
                    Text(chat.readError.orEmpty())
                    OutlinedButton(onClick = chat::refresh, enabled = !chat.reading) { Text("تلاش دوباره") }
                }
                chat.needsContact -> ContactStep(chat, website)
                else -> ChatTimeline(chat, topic, website)
            }
        }
    }
}

@Composable
private fun ChatIntro(title: String, website: () -> Unit, body: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Surface(shape = MaterialTheme.shapes.large, tonalElevation = 2.dp, modifier = Modifier.widthIn(max = 460.dp)) {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                ConversationMark(Modifier.align(Alignment.CenterHorizontally))
                Text(title, style = MaterialTheme.typography.headlineSmall)
                body()
            }
        }
        TextButton(onClick = website) { Text("راه‌های دیگر تماس") }
    }
}

@Composable
private fun ContactStep(chat: ChatController, website: () -> Unit) {
    val mobile = chat.thread?.contact?.verifiedMobile
    var name by remember(chat, mobile) { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    ChatIntro("با چه نامی صدایتان کنیم؟", website) {
        if (mobile.isNullOrBlank()) {
            Text("برای شروع، شمارهٔ همراه حسابتان را تأیید کنید.")
        } else {
            Text("نام و شمارهٔ تأییدشدهٔ شما با اولین پیام در اختیار پشتیبانی قرار می‌گیرد.")
            Text(mobile.toPersianDigits(), style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(name, { if (it.length <= 100) name = it; invalid = false },
                label = { Text("نام و نام خانوادگی") }, singleLine = true, isError = invalid,
                modifier = Modifier.fillMaxWidth())
            if (invalid) Text("نام را با دست‌کم دو حرف بنویسید.", color = MaterialTheme.colorScheme.error)
            Button({ chat.confirm(name); invalid = chat.needsContact }, Modifier.fillMaxWidth()) {
                Text("تأیید و ادامه")
            }
        }
    }
}

@Composable
private fun ConversationMark(modifier: Modifier = Modifier) {
    val ink = MaterialTheme.colorScheme.primary
    val paper = MaterialTheme.colorScheme.surface
    val accent = Color(0xFF16A5B6)
    Canvas(modifier.size(136.dp, 96.dp)) {
        val u = size.width / 136f
        val guides = ink.copy(alpha = .3f)
        drawCircle(ink.copy(alpha = .07f), 46 * u)
        for (x in listOf(16f, 120f)) {
            for (y in listOf(16f, 80f)) {
                drawLine(guides, Offset((x - 4) * u, y * u), Offset((x + 4) * u, y * u), u)
                drawLine(guides, Offset(x * u, (y - 4) * u), Offset(x * u, (y + 4) * u), u)
            }
        }
        drawRoundRect(accent, Offset(29 * u, 15 * u), Size(58 * u, 43 * u), CornerRadius(13 * u))
        drawPath(Path().apply {
            moveTo(37 * u, 51 * u)
            lineTo(37 * u, 68 * u)
            lineTo(58 * u, 51 * u)
            close()
        }, accent)
        for (i in 0..1) drawLine(Color.White, Offset(42 * u, (29 + i * 9) * u),
            Offset((70 - i * 13) * u, (29 + i * 9) * u), 3 * u, StrokeCap.Round)
        val bubble = Path().apply {
            moveTo(65 * u, 35 * u)
            lineTo(95 * u, 35 * u)
            quadraticTo(108 * u, 35 * u, 108 * u, 48 * u)
            lineTo(108 * u, 80 * u)
            lineTo(94 * u, 71 * u)
            lineTo(65 * u, 71 * u)
            quadraticTo(52 * u, 71 * u, 52 * u, 58 * u)
            lineTo(52 * u, 48 * u)
            quadraticTo(52 * u, 35 * u, 65 * u, 35 * u)
            close()
        }
        drawPath(bubble, paper)
        drawPath(bubble, ink, style = Stroke(3 * u))
        for (i in -1..1) drawCircle(ink, 3 * u, Offset((80 + i * 11) * u, 53 * u))
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ChatTimeline(chat: ChatController, topic: String?, website: () -> Unit) {
    val messages = chat.thread?.messages.orEmpty()
    val scroll = rememberLazyListState()
    LaunchedEffect(messages.lastOrNull()?.id) {
        if (messages.lastOrNull()?.sender == "CUSTOMER" || scroll.firstVisibleItemIndex == 0) scroll.scrollToItem(0)
    }
    Column(Modifier.fillMaxSize()) {
        chat.readError?.let { error ->
            Surface(color = MaterialTheme.colorScheme.errorContainer, modifier = Modifier.fillMaxWidth()) {
                Text(error, Modifier.padding(10.dp))
            }
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = scroll, reverseLayout = true,
            verticalArrangement = Arrangement.spacedBy(10.dp, if (messages.isEmpty()) Alignment.CenterVertically else Alignment.Bottom),
            contentPadding = PaddingValues(16.dp)) {
            items(messages.asReversed(), key = { it.id }) { message -> Bubble(message, website) }
            if (messages.isEmpty()) item {
                Column(Modifier.fillMaxWidth().padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    ConversationMark()
                    Text(topic ?: "از کجا شروع کنیم؟", style = MaterialTheme.typography.headlineSmall,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center, color = MaterialTheme.colorScheme.onBackground)
                    Text("نام قطعه، مدل یا اندازه‌اش را بنویسید تا بهتر راهنمایی‌تان کنیم.",
                        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                    Surface(shape = MaterialTheme.shapes.medium, color = MaterialTheme.colorScheme.primaryContainer) {
                        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Outlined.Lock, null, Modifier.size(18.dp))
                            Text("کد ورود و اطلاعات بانکی را نفرستید.", style = MaterialTheme.typography.labelMedium)
                        }
                    }
                }
            }
        }
        Surface(shadowElevation = 4.dp, shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
                if (chat.draft.isEmpty() && (topic != null || messages.isEmpty())) {
                    if (topic != null) {
                        FilledTonalButton({ chat.edit("دربارهٔ «$topic» سؤال دارم. ") }, Modifier.fillMaxWidth()) {
                            Icon(Icons.Outlined.School, null)
                            Text("پرسش دربارهٔ این آموزش", Modifier.padding(horizontal = 8.dp))
                        }
                    } else {
                        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally)) {
                            listOf("انتخاب یراق", "نصب", "پیگیری سفارش").forEach { label ->
                                AssistChip({ chat.edit("برای $label راهنمایی می‌خواهم. ") }, { Text(label) })
                            }
                        }
                    }
                }
                if (chat.contact != null) {
                    TextButton(onClick = chat::changeName, enabled = !chat.sending) { Text("ویرایش نام") }
                }
                chat.sendError?.let {
                    Text(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(chat.draft, chat::edit, Modifier.weight(1f),
                        enabled = !chat.sending, placeholder = { Text("پیامتان را بنویسید…") },
                        shape = RoundedCornerShape(22.dp), maxLines = 4)
                    FilledIconButton(onClick = chat::send, enabled = chat.canSend, modifier = Modifier.size(48.dp)) {
                        if (chat.sending) CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
                        else Icon(Icons.AutoMirrored.Filled.Send, "ارسال پیام")
                    }
                }
                if (chat.draft.length >= 1800) Text("${chat.draft.length.toPersian()} از ۲۰۰۰", style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

@Composable
private fun Bubble(message: ChatMessage, website: () -> Unit) {
    val mine = message.sender == "CUSTOMER"
    val time = remember(message.createdAt) {
        val utc = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }
        runCatching { utc.parse(message.createdAt)?.let { SimpleDateFormat("MM/dd • HH:mm", Locale.US).format(it) } }
            .getOrNull().orEmpty().toPersianDigits()
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = if (mine) Arrangement.Start else Arrangement.End) {
        Surface(
            modifier = Modifier.widthIn(max = 420.dp).fillMaxWidth(.86f),
            shape = RoundedCornerShape(20.dp, 20.dp, if (mine) 20.dp else 4.dp, if (mine) 4.dp else 20.dp),
            color = if (mine) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surface,
            shadowElevation = 1.dp,
        ) {
            Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(if (mine) "شما" else "پشتیبانی", style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                if (message.content.isNotBlank()) Text(message.content, style = MaterialTheme.typography.bodyLarge)
                if (message.hasImage) FilledTonalButton(onClick = website) { Text("مشاهدهٔ تصویر در سایت") }
                Text(time, Modifier.align(Alignment.End), style = MaterialTheme.typography.labelSmall)
            }
        }
    }
}

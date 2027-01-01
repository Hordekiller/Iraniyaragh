package com.agon.app.ui.screens

import android.widget.VideoView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.LifecycleResumeEffect
import coil3.compose.AsyncImage
import com.agon.app.data.remote.HighlightGroup
import com.agon.app.data.remote.HighlightSlide
import com.agon.app.data.toPersian
import com.agon.app.ui.components.CatalogImage
import com.agon.app.ui.theme.Charcoal
import kotlinx.coroutines.delay

@Composable
internal fun HighlightStrip(groups: List<HighlightGroup>, onLink: (String) -> Unit) {
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    val ring = Brush.sweepGradient(listOf(MaterialTheme.colorScheme.primary, Color(0xFF31CADD),
        Color(0xFF7775ED), MaterialTheme.colorScheme.primary))
    LazyRow(contentPadding = PaddingValues(horizontal = 14.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        items(groups, key = { it.id }) { group ->
            Column(Modifier.width(86.dp).clip(MaterialTheme.shapes.medium)
                .clickable(onClickLabel = "نمایش هایلایت") { selected = group.id }.padding(vertical = 4.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                CatalogImage(group.coverUrl, contentDescription = null, modifier = Modifier.size(72.dp)
                    .border(3.dp, ring, CircleShape).padding(6.dp).clip(CircleShape))
                Text(group.title, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
                    style = MaterialTheme.typography.labelLarge)
            }
        }
    }
    groups.find { it.id == selected }?.let { group ->
        val close = { selected = null }
        Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            key(group.id) {
                HighlightViewer(group, close) { path -> close(); onLink(path) }
            }
        }
    }
}

@Composable
private fun HighlightViewer(group: HighlightGroup, close: () -> Unit, onLink: (String) -> Unit) {
    var index by rememberSaveable { mutableIntStateOf(0) }
    val slide = group.slides.getOrNull(index)
    if (slide == null) {
        LaunchedEffect(Unit) { close() }
        return
    }
    val next: () -> Unit = { if (index == group.slides.lastIndex) close() else index++ }
    var visible by remember { mutableStateOf(false) }
    LifecycleResumeEffect(Unit) {
        visible = true
        onPauseOrDispose { visible = false }
    }
    key(slide) {
        var retry by remember { mutableIntStateOf(0) }
        var paused by rememberSaveable { mutableStateOf(slide.kind == "VIDEO") }
        var failed by remember { mutableStateOf(false) }
        var progress by rememberSaveable { mutableFloatStateOf(0f) }
        Surface(Modifier.fillMaxSize(), color = Charcoal, contentColor = Color.White) {
            Column(Modifier.safeDrawingPadding().padding(12.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    group.slides.indices.forEach { i ->
                        LinearProgressIndicator(
                            progress = { if (i < index) 1f else if (i == index) progress else 0f },
                            modifier = Modifier.weight(1f), color = Color.White, trackColor = Color.White.copy(.25f),
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(group.title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${(index + 1).toPersian()} از ${group.slides.size.toPersian()}", style = MaterialTheme.typography.labelMedium)
                    IconButton(close) { Icon(Icons.Filled.Close, "بستن هایلایت") }
                }
                Box(Modifier.fillMaxWidth().weight(1f).clip(MaterialTheme.shapes.large)
                    .background(Color.Black), contentAlignment = Alignment.Center) {
                    if (failed) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("نمایش این بخش ممکن نشد.")
                            FilledTonalButton(onClick = { retry++; failed = false }) { Text("تلاش دوباره") }
                        }
                    } else key(retry) {
                        val playing = visible && !paused
                        if (slide.kind == "IMAGE") {
                            var loaded by remember { mutableStateOf(false) }
                            AsyncImage(slide.url, slide.alt, Modifier.fillMaxSize(), contentScale = ContentScale.Fit,
                                onSuccess = { loaded = true }, onError = { failed = true })
                            if (!loaded) CircularProgressIndicator(color = Color.White)
                            LaunchedEffect(playing, loaded) {
                                if (playing && loaded) {
                                    var previous = withFrameMillis { it }
                                    while (progress < 1f) {
                                        val now = withFrameMillis { it }
                                        progress = (progress + (now - previous) / 6000f).coerceAtMost(1f)
                                        previous = now
                                    }
                                    next()
                                }
                            }
                        } else {
                            StoryVideo(slide, playing, { paused = false }, { progress = it },
                                { failed = true; paused = true }, next)
                        }
                    }
                }
                Column(Modifier.heightIn(max = 140.dp).verticalScroll(rememberScrollState())) {
                    slide.caption?.let { Text(it, Modifier.padding(top = 10.dp), style = MaterialTheme.typography.bodyMedium) }
                    slide.href?.let { path ->
                        FilledTonalButton({ onLink(path) }, Modifier.fillMaxWidth()) { Text(slide.ctaLabel ?: "مشاهده") }
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly,
                    verticalAlignment = Alignment.CenterVertically) {
                    IconButton({ index-- }, enabled = index > 0) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "قبلی") }
                    IconButton({ paused = !paused }, enabled = !failed) {
                        if (paused) Icon(Icons.Filled.PlayArrow, "پخش") else Icon(Icons.Filled.Pause, "مکث")
                    }
                    IconButton(next) {
                        Icon(Icons.AutoMirrored.Filled.ArrowForward, if (index == group.slides.lastIndex) "پایان" else "بعدی")
                    }
                }
            }
        }
    }
}

@Composable
private fun StoryVideo(slide: HighlightSlide, playing: Boolean, play: () -> Unit,
    progress: (Float) -> Unit, error: () -> Unit, complete: () -> Unit) {
    var player by remember { mutableStateOf<VideoView?>(null) }
    var prepared by remember { mutableStateOf(false) }
    val onComplete by rememberUpdatedState(complete)
    if (!playing && player == null) {
        CatalogImage(slide.posterUrl, contentDescription = slide.alt, modifier = Modifier.fillMaxSize(),
            contentScale = ContentScale.Fit)
        FilledIconButton(play, Modifier.size(64.dp)) { Icon(Icons.Filled.PlayArrow, "پخش ویدئو") }
        return
    }
    AndroidView(
        modifier = Modifier.fillMaxSize().semantics { contentDescription = slide.alt },
        factory = { context ->
            VideoView(context).apply {
                setOnPreparedListener { prepared = true }
                setOnErrorListener { _, _, _ -> error(); true }
                setOnCompletionListener { onComplete() }
                setVideoPath(slide.url)
                player = this
            }
        },
        onRelease = { it.stopPlayback() },
        update = { video -> if (playing) video.start() else video.pause() },
    )
    if (!prepared) CircularProgressIndicator(color = Color.White)
    LaunchedEffect(playing, prepared) {
        val video = player ?: return@LaunchedEffect
        if (playing && prepared) while (true) {
            if (video.duration > 0) progress((video.currentPosition.toFloat() / video.duration).coerceIn(0f, 1f))
            delay(100)
        }
    }
}

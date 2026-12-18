package com.agon.app.ui.screens

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import com.agon.app.ui.theme.IraniyaraghSpacing

internal enum class VerifiedWebsitePath(val path: String) {
    STORE("/shop"), CUSTOM_DOORS("/custom-doors")
}

@Composable
internal fun WebsiteFallbackPanel(title: String, description: String, destination: VerifiedWebsitePath, onBack: () -> Unit) {
    val context = LocalContext.current
    var linkError by remember { mutableStateOf(false) }
    Scaffold(topBar = {
        IconButton(onClick = onBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = "بازگشت")
        }
    }) { padding ->
        Column(Modifier.fillMaxSize().padding(padding).padding(IraniyaraghSpacing.xl),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.lg)) {
            Text(title, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text(description, style = MaterialTheme.typography.bodyMedium)
            Button(modifier = Modifier.fillMaxWidth(), onClick = {
                try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://iraniyaragh.com" + destination.path)))
                    linkError = false
                } catch (_: ActivityNotFoundException) {
                    linkError = true
                }
            }) { Text("باز کردن سایت رسمی") }
            if (linkError) Text("مرورگر برای باز کردن سایت در دسترس نیست.", color = MaterialTheme.colorScheme.error)
        }
    }
}

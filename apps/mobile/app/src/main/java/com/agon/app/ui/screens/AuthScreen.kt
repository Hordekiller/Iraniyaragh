package com.agon.app.ui.screens

import android.os.SystemClock
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import com.agon.app.data.remote.normalizeCustomerMobile
import com.agon.app.data.toAsciiDigits
import com.agon.app.data.toPersianDigits
import com.agon.app.ui.components.IraniyaraghLogo
import com.agon.app.ui.theme.IraniyaraghSpacing
import com.agon.app.ui.theme.IraniyaraghTheme
import com.agon.app.viewmodel.AppViewModel
import kotlinx.coroutines.delay

@Composable
fun AuthScreen(
    vm: AppViewModel,
    onBack: () -> Unit,
    onAuthSuccess: () -> Unit,
) {
    val brandColors = IraniyaraghTheme.brandColors
    val challenge = vm.otpChallenge
    var mobileInput by remember { mutableStateOf("") }
    var otpInput by remember(challenge?.challengeId) { mutableStateOf("") }
    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(challenge, vm.otpResendAtElapsed) {
        now = SystemClock.elapsedRealtime()
        val deadline = maxOf(vm.otpExpiresAtElapsed, vm.otpResendAtElapsed)
        while (now < deadline) {
            delay(250)
            now = SystemClock.elapsedRealtime()
        }
    }
    LaunchedEffect(vm.userProfile.isLoggedIn) {
        if (vm.userProfile.isLoggedIn) onAuthSuccess()
    }
    val resendSeconds = ((vm.otpResendAtElapsed - now).coerceAtLeast(0) + 999) / 1000
    val expired = challenge != null && now >= vm.otpExpiresAtElapsed

    Scaffold(
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                IconButton(onClick = onBack) {
                    Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = "بازگشت")
                }
                TextButton(onClick = onBack) {
                    Text("ادامه به‌عنوان مهمان")
                }
            }
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .consumeWindowInsets(innerPadding)
                .background(MaterialTheme.colorScheme.background)
                .imePadding()
                .verticalScroll(rememberScrollState())
                .padding(IraniyaraghSpacing.xl),
            verticalArrangement = Arrangement.spacedBy(IraniyaraghSpacing.lg),
        ) {
            IraniyaraghLogo(showSubtitle = true)

            if (vm.authExpiredPrompt) {
                Surface(
                    shape = MaterialTheme.shapes.small,
                    color = brandColors.warningContainer,
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = brandColors.onWarningContainer)
                        Text(
                            "نشست قبلی شما منقضی شده است. برای بازیابی سبد و سفارش‌ها مجدداً با شماره موبایل وارد شوید.",
                            style = MaterialTheme.typography.bodySmall,
                            color = brandColors.onWarningContainer,
                        )
                    }
                }
            }

            if (challenge == null) {
                if (vm.canRetryRestore) OutlinedButton(onClick = vm::restoreCustomerSession, enabled = !vm.authBusy,
                    modifier = Modifier.fillMaxWidth()) { Text("تلاش دوباره برای بازیابی حساب") }
                Text("ورود یا عضویت در ایرانی یراق", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text("شمارهٔ همراه خود را وارد کنید. برای مرور محصولات نیازی به ورود نیست.",
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                OutlinedTextField(
                    value = mobileInput,
                    onValueChange = { mobileInput = it.toAsciiDigits().filter { c -> c == '+' || c in '0'..'9' }.take(13) },
                    label = { Text("شمارهٔ همراه") },
                    textStyle = MaterialTheme.typography.bodyLarge.copy(textDirection = TextDirection.Ltr),
                    leadingIcon = { Icon(Icons.Outlined.PhoneAndroid, contentDescription = null) },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    singleLine = true, enabled = !vm.authBusy, modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { vm.requestNativeOtp(mobileInput) },
                    enabled = !vm.authBusy && resendSeconds == 0L && normalizeCustomerMobile(mobileInput) != null,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
                ) { Text(if (vm.authBusy) "در حال بررسی" else "دریافت کد پیامکی") }
                if (resendSeconds > 0) Text("درخواست بعدی تا ${resendSeconds.toString().toPersianDigits()} ثانیهٔ دیگر")
            } else {
                Text("تأیید کد پیامکی", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Text(
                    if (challenge.deliveryStatus == "accepted")
                        "درخواست ارسال کد ۶ رقمی برای ${vm.otpMobile.toPersianDigits()} پذیرفته شد."
                    else "وضعیت تحویل پیامک مشخص نیست. اگر کد را دریافت کردید وارد کنید.",
                    style = MaterialTheme.typography.bodyMedium,
                )
                OutlinedTextField(
                    value = otpInput,
                    onValueChange = { otpInput = it.toAsciiDigits().filter { c -> c in '0'..'9' }.take(6) },
                    label = { Text("کد ۶ رقمی") },
                    textStyle = MaterialTheme.typography.headlineSmall.copy(textAlign = TextAlign.Center, textDirection = TextDirection.Ltr),
                    isError = expired,
                    supportingText = { if (expired) Text("زمان استفاده از این کد به پایان رسید.") },
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                    singleLine = true, enabled = !vm.authBusy && !expired, modifier = Modifier.fillMaxWidth(),
                )
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically) {
                    if (resendSeconds > 0) {
                        Text(
                            text = "ارسال مجدد تا ${resendSeconds.toString().toPersianDigits()} ثانیه",
                            modifier = Modifier.weight(1f, fill = false).padding(end = 8.dp),
                        )
                    }
                    TextButton(onClick = { vm.requestNativeOtp(vm.otpMobile) }, enabled = !vm.authBusy && resendSeconds == 0L) {
                        Text("ارسال مجدد کد")
                    }
                }
                Button(
                    onClick = { vm.confirmNativeOtp(otpInput) },
                    enabled = otpInput.length == 6 && !expired && !vm.authBusy,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
                ) { Text(if (vm.authBusy) "در حال بررسی" else "تأیید و ادامه") }
                OutlinedButton(onClick = { vm.resetNativeOtpChallenge() }, enabled = !vm.authBusy,
                    modifier = Modifier.fillMaxWidth()) { Text("تغییر شمارهٔ همراه") }
            }
            vm.authErrorFa?.let { message ->
                Text(
                    text = message,
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            }
        }
    }
}

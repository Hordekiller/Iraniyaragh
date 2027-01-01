package com.agon.app.data

import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.graphics.Color
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.util.Locale

private val persianDigits = charArrayOf('۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹')
private val arabicDigits = charArrayOf('٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩')

fun String.toPersianDigits(): String {
    val sb = StringBuilder(length)
    for (ch in this) {
        when (ch) {
            in '0'..'9' -> sb.append(persianDigits[ch - '0'])
            in '٠'..'٩' -> sb.append(persianDigits[ch - '٠'])
            else -> sb.append(ch)
        }
    }
    return sb.toString()
}

fun String.toAsciiDigits(): String {
    val sb = StringBuilder(length)
    for (ch in this) {
        val pIdx = persianDigits.indexOf(ch)
        val aIdx = arabicDigits.indexOf(ch)
        when {
            pIdx >= 0 -> sb.append(('0'.code + pIdx).toChar())
            aIdx >= 0 -> sb.append(('0'.code + aIdx).toChar())
            else -> sb.append(ch)
        }
    }
    return sb.toString()
}

fun Int.toPersian(): String = this.toString().toPersianDigits()

fun Long.toPersian(): String = this.toString().toPersianDigits()

private val commaFormat = DecimalFormat("#,###", DecimalFormatSymbols(Locale.US))

fun formatToman(amount: Long, includeSuffix: Boolean = true): String {
    val formatted = commaFormat.format(amount).replace(',', '٬').toPersianDigits()
    return if (includeSuffix) "$formatted تومان" else formatted
}

fun formatMillimeters(mm: Int): String = "${mm.toPersian()} میلی‌متر"

fun isValidIranianMobile(input: String): Boolean {
    val ascii = input.toAsciiDigits().trim()
    return Regex("^09\\d{9}$").matches(ascii)
}

fun normalizeSearchText(text: String): String {
    return text.toAsciiDigits()
        .replace('ي', 'ی')
        .replace('ك', 'ک')
        .replace('\u200c', ' ') // ZWNJ to space for tolerant matching
        .trim()
        .lowercase()
}

fun highlightMatches(
    text: String,
    query: String,
    highlightColor: Color,
): AnnotatedString {
    val trimmed = query.trim()
    if (trimmed.isEmpty()) return AnnotatedString(text)
    val tokens = normalizeSearchText(trimmed).split(" ").filter { it.length >= 2 }
    if (tokens.isEmpty()) return AnnotatedString(text)

    // Normalization trims leading whitespace. Restore its offset in the displayed title.
    val offset = text.indexOfFirst { !it.isWhitespace() && it != '\u200c' }.coerceAtLeast(0)
    val normText = normalizeSearchText(text)
    return buildAnnotatedString {
        append(text)
        tokens.forEach { token ->
            var idx = normText.indexOf(token)
            while (idx >= 0 && offset + idx + token.length <= text.length) {
                addStyle(
                    style = SpanStyle(
                        color = highlightColor,
                        background = highlightColor.copy(alpha = 0.10f),
                        fontWeight = FontWeight.Bold,
                    ),
                    start = offset + idx,
                    end = offset + idx + token.length,
                )
                idx = normText.indexOf(token, idx + token.length)
            }
        }
    }
}

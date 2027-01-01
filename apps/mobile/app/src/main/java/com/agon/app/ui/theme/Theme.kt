package com.agon.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.ui.graphics.Color

private val LightColorScheme = lightColorScheme(
    primary = DeepGreen,
    onPrimary = Color.White,
    primaryContainer = DeepGreenContainer,
    onPrimaryContainer = OnDeepGreenContainer,
    secondary = Emerald,
    onSecondary = Color.White,
    secondaryContainer = EmeraldContainer,
    onSecondaryContainer = OnEmeraldContainer,
    tertiary = BronzeAccent,
    onTertiary = Color.White,
    tertiaryContainer = BronzeContainer,
    onTertiaryContainer = OnBronzeContainer,
    background = Ivory,
    onBackground = Charcoal,
    surface = IvorySurface,
    onSurface = Charcoal,
    surfaceVariant = IvorySurfaceLow,
    onSurfaceVariant = MetallicGrayDark,
    surfaceContainerLowest = IvorySurface,
    surfaceContainerLow = IvorySurfaceLow,
    surfaceContainer = IvorySurfaceHigh,
    surfaceContainerHigh = IvorySurfaceHighest,
    outline = MetallicGrayDark,
    outlineVariant = Color(0xFFDCE2EA),
    error = ErrorCrimson,
    onError = Color.White,
    errorContainer = ErrorContainerLight,
    onErrorContainer = Color(0xFF4F130F),
)

private val DarkColorScheme = darkColorScheme(
    primary = EmeraldLight,
    onPrimary = Color(0xFF0B111B),
    primaryContainer = Color(0xFF203E62),
    onPrimaryContainer = Color(0xFFD5E7FF),
    secondary = BronzeLight,
    onSecondary = Color(0xFF101827),
    secondaryContainer = Color(0xFF29394C),
    onSecondaryContainer = Color(0xFFF2F5FA),
    tertiary = BronzeLight,
    onTertiary = Color(0xFF101827),
    tertiaryContainer = Color(0xFF29394C),
    onTertiaryContainer = Color(0xFFF2F5FA),
    background = Color(0xFF0B111B),
    onBackground = Color(0xFFF2F5FA),
    surface = CharcoalSurface,
    onSurface = Color(0xFFF2F5FA),
    surfaceVariant = CharcoalSurfaceHigh,
    onSurfaceVariant = MetallicGrayLight,
    surfaceContainerLowest = Color(0xFF0B111B),
    surfaceContainerLow = CharcoalSurface,
    surfaceContainer = Color(0xFF203044),
    surfaceContainerHigh = CharcoalSurfaceHighest,
    outline = MetallicGrayLight,
    outlineVariant = Color(0xFF2A394C),
    error = Color(0xFFEF8A83),
    onError = Color(0xFF47100C),
    errorContainer = ErrorContainerDark,
    onErrorContainer = Color(0xFFFCDAD7),
)

object IraniyaraghTheme {
    val brandColors: BrandSemanticColors
        @Composable
        @ReadOnlyComposable
        get() = LocalBrandColors.current
}

@Composable
fun IraniyaraghAppTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    val colorScheme = if (darkTheme) DarkColorScheme else LightColorScheme
    val brandColors = if (darkTheme) DarkBrandColors else LightBrandColors

    CompositionLocalProvider(LocalBrandColors provides brandColors) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = IraniyaraghTypography,
            shapes = IraniyaraghShapes,
            content = content,
        )
    }
}

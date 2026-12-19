package com.agon.app.ui.theme

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color

// Brand Core Palette - ایرانی یراق (Iraniyaragh)
val DeepGreen = Color(0xFF0054B8)
val DeepGreenDark = Color(0xFF003070)
val DeepGreenContainer = Color(0xFFE8F1FF)
val OnDeepGreenContainer = Color(0xFF003070)

val Emerald = Color(0xFF5D6878)
val EmeraldLight = Color(0xFF318CFF)
val EmeraldContainer = Color(0xFFE8EDF3)
val OnEmeraldContainer = Color(0xFF101827)

val Ivory = Color(0xFFF4F6F9)
val IvorySurfaceLow = Color(0xFFEEF2F6)
val IvorySurface = Color(0xFFFFFFFF)
val IvorySurfaceHigh = Color(0xFFE8EDF3)
val IvorySurfaceHighest = Color(0xFFDFE8F3)

val Charcoal = Color(0xFF101827)
val CharcoalSurface = Color(0xFF131D2B)
val CharcoalSurfaceHigh = Color(0xFF1B293B)
val CharcoalSurfaceHighest = Color(0xFF26374B)

val MetallicGray = Color(0xFF87919F)
val MetallicGrayLight = Color(0xFFA8B5C6)
val MetallicGrayDark = Color(0xFF5D6878)
val OutlineIvory = Color(0xFFDCE2EA)
val OutlineCharcoal = Color(0xFF2A394C)

val BronzeAccent = Color(0xFF52647A)
val BronzeLight = Color(0xFFC4CAD3)
val BronzeContainer = Color(0xFFE8EDF3)
val OnBronzeContainer = Color(0xFF203044)

// Semantic Status Colors
val SuccessGreen = Color(0xFF1F7A4C)
val SuccessContainerLight = Color(0xFFD9F3E4)
val SuccessContainerDark = Color(0xFF123C27)

val WarningAmber = Color(0xFFC77D1A)
val WarningContainerLight = Color(0xFFFEF0D6)
val WarningContainerDark = Color(0xFF3D2708)

val ErrorCrimson = Color(0xFFB8332A)
val ErrorContainerLight = Color(0xFFFBE2DF)
val ErrorContainerDark = Color(0xFF451410)

val InfoSteel = Color(0xFF0054B8)
val InfoContainerLight = Color(0xFFE8F1FF)
val InfoContainerDark = Color(0xFF203E62)

@Immutable
data class BrandSemanticColors(
    val deepGreen: Color,
    val emerald: Color,
    val bronze: Color,
    val onBronze: Color,
    val bronzeContainer: Color,
    val onBronzeContainer: Color,
    val metallicGray: Color,
    val success: Color,
    val successContainer: Color,
    val warning: Color,
    val warningContainer: Color,
    val onWarningContainer: Color,
    val info: Color,
    val infoContainer: Color,
    val cardBorder: Color,
    val subtleSurface: Color,
    val cachedBadgeBg: Color,
)

val LightBrandColors = BrandSemanticColors(
    deepGreen = DeepGreen,
    emerald = Emerald,
    bronze = BronzeAccent,
    onBronze = Color.White,
    bronzeContainer = BronzeContainer,
    onBronzeContainer = OnBronzeContainer,
    metallicGray = MetallicGray,
    success = SuccessGreen,
    successContainer = SuccessContainerLight,
    warning = WarningAmber,
    warningContainer = WarningContainerLight,
    onWarningContainer = Color(0xFF704000),
    info = InfoSteel,
    infoContainer = InfoContainerLight,
    cardBorder = OutlineIvory,
    subtleSurface = IvorySurfaceLow,
    cachedBadgeBg = Color(0xFFE8EDF3),
)

val DarkBrandColors = BrandSemanticColors(
    deepGreen = EmeraldLight,
    emerald = EmeraldLight,
    bronze = BronzeLight,
    onBronze = Charcoal,
    bronzeContainer = Color(0xFF29394C),
    onBronzeContainer = Color(0xFFF2F5FA),
    metallicGray = MetallicGrayLight,
    success = Color(0xFF56C288),
    successContainer = SuccessContainerDark,
    warning = Color(0xFFF2B04D),
    warningContainer = WarningContainerDark,
    onWarningContainer = Color(0xFFFFD188),
    info = Color(0xFF75B6FF),
    infoContainer = InfoContainerDark,
    cardBorder = OutlineCharcoal,
    subtleSurface = CharcoalSurface,
    cachedBadgeBg = Color(0xFF203044),
)

val LocalBrandColors = staticCompositionLocalOf { LightBrandColors }

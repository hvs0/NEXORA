package com.nexora.mobile.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// NEXORA palette (matches the desktop app).
val WarmIvory = Color(0xFFF7F3ED)
val SoftCream = Color(0xFFEFE7DC)
val Champagne = Color(0xFFD8C2A4)
val Taupe = Color(0xFFB5A18C)
val Espresso = Color(0xFF34271F)
val DeepBrown = Color(0xFF211914)
val MutedBronze = Color(0xFF987552)
val SoftWhite = Color(0xFFFFFEFC)

private val LightColors = lightColorScheme(
    primary = Espresso,
    onPrimary = SoftWhite,
    primaryContainer = Champagne,
    onPrimaryContainer = DeepBrown,
    secondary = MutedBronze,
    onSecondary = SoftWhite,
    secondaryContainer = SoftCream,
    onSecondaryContainer = Espresso,
    tertiary = Taupe,
    onTertiary = DeepBrown,
    background = WarmIvory,
    onBackground = DeepBrown,
    surface = SoftWhite,
    onSurface = DeepBrown,
    surfaceVariant = SoftCream,
    onSurfaceVariant = Espresso,
    outline = Taupe,
    error = Color(0xFF9B3B2E),
    onError = SoftWhite,
)

private val DarkColors = darkColorScheme(
    primary = Champagne,
    onPrimary = DeepBrown,
    primaryContainer = Espresso,
    onPrimaryContainer = Champagne,
    secondary = MutedBronze,
    onSecondary = SoftWhite,
    secondaryContainer = Espresso,
    onSecondaryContainer = SoftCream,
    tertiary = Taupe,
    onTertiary = DeepBrown,
    background = DeepBrown,
    onBackground = WarmIvory,
    surface = Espresso,
    onSurface = WarmIvory,
    surfaceVariant = Espresso,
    onSurfaceVariant = Champagne,
    outline = Taupe,
    error = Color(0xFFE0A48F),
    onError = DeepBrown,
)

/** Serif for display and headings (system serif), sans-serif for body text. */
private val NexoraTypography = Typography(
    displaySmall = TextStyle(fontFamily = FontFamily.Serif, fontWeight = FontWeight.Normal, fontSize = 36.sp),
    headlineMedium = TextStyle(fontFamily = FontFamily.Serif, fontWeight = FontWeight.Normal, fontSize = 28.sp),
    headlineSmall = TextStyle(fontFamily = FontFamily.Serif, fontWeight = FontWeight.Normal, fontSize = 24.sp),
    titleLarge = TextStyle(fontFamily = FontFamily.Serif, fontWeight = FontWeight.Normal, fontSize = 22.sp),
    titleMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = 16.sp),
    bodyLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 16.sp),
    bodyMedium = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 14.sp),
    bodySmall = TextStyle(fontFamily = FontFamily.SansSerif, fontSize = 12.sp),
    labelLarge = TextStyle(fontFamily = FontFamily.SansSerif, fontWeight = FontWeight.Medium, fontSize = 14.sp),
)

@Composable
fun NexoraTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        typography = NexoraTypography,
        content = content,
    )
}

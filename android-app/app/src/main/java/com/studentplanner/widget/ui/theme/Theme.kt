package com.studentplanner.widget.ui.theme

import android.os.Build
import androidx.annotation.ChecksSdkIntAtLeast
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Dp

/** Where the colours come from. */
enum class ColorSource {
    /** Android 12+ wallpaper colours (Monet); falls back to [Brand] on older devices. */
    Dynamic,

    /** The current View theme (style + accent + OLED), so Compose matches XML screens. */
    ViewTheme,

    /** The fixed brand palette (previews, tests). */
    Brand
}

@ChecksSdkIntAtLeast(api = Build.VERSION_CODES.S)
fun isDynamicColorAvailable(): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

@Composable
fun StudentPlannerTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    colorSource: ColorSource = ColorSource.Brand,
    cardRadius: Dp = Dimens.RadiusL,
    /** The app's OLED theme: true-black page behind near-black cards, also with Dynamic Color. */
    oled: Boolean = false,
    content: @Composable () -> Unit
) {
    val context = LocalContext.current
    val brand = if (darkTheme) BrandDarkColors else BrandLightColors
    val colors: ColorScheme = remember(context, darkTheme, colorSource, oled) {
        val base = when {
            colorSource == ColorSource.Dynamic && isDynamicColorAvailable() ->
                if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
            colorSource == ColorSource.ViewTheme -> colorSchemeFromViewTheme(context, brand)
            else -> brand
        }
        val scheme = if (oled && darkTheme) {
            base.copy(background = Color.Black, surface = Color(0xFF0E0E0E), surfaceContainer = Color(0xFF121212))
        } else base
        scheme.withAccessibleContrast()
    }
    MaterialTheme(
        colorScheme = colors,
        typography = AppTypography,
        shapes = appShapes(cardRadius),
        content = content
    )
}

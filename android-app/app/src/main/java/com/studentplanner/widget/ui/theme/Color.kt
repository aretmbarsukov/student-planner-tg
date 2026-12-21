package com.studentplanner.widget.ui.theme

import android.content.Context
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.google.android.material.color.MaterialColors
import com.google.android.material.R as MR

/*
 * Brand palette (fallback when Dynamic Color is off or unavailable, and in previews).
 * Built from the Telegram blue used by the Mini App, tuned so every on-colour pair
 * reaches WCAG AA (4.5:1). "Changed" lessons use the amber tertiary, cancelled ones
 * the error container.
 */
val BrandLightColors: ColorScheme = lightColorScheme(
    primary = Color(0xFF2072B4),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFD3E4FF),
    onPrimaryContainer = Color(0xFF001C38),
    secondary = Color(0xFF535F70),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFD7E3F7),
    onSecondaryContainer = Color(0xFF101C2B),
    tertiary = Color(0xFF7D5700),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFFFDEA6),
    onTertiaryContainer = Color(0xFF271900),
    error = Color(0xFFBA1A1A),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFFFDAD6),
    onErrorContainer = Color(0xFF410002),
    background = Color(0xFFF2F2F7),
    onBackground = Color(0xFF111111),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF111111),
    surfaceVariant = Color(0xFFE1E2EC),
    onSurfaceVariant = Color(0xFF44474E),
    outline = Color(0xFF74777F),
    outlineVariant = Color(0xFFC4C6D0),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF7F7FB),
    surfaceContainer = Color(0xFFF1F1F6),
    surfaceContainerHigh = Color(0xFFEBEBF0),
    surfaceContainerHighest = Color(0xFFE5E5EA)
)

val BrandDarkColors: ColorScheme = darkColorScheme(
    primary = Color(0xFFA0CAFD),
    onPrimary = Color(0xFF003258),
    primaryContainer = Color(0xFF00497D),
    onPrimaryContainer = Color(0xFFD1E4FF),
    secondary = Color(0xFFBBC7DB),
    onSecondary = Color(0xFF253140),
    secondaryContainer = Color(0xFF3B4858),
    onSecondaryContainer = Color(0xFFD7E3F7),
    tertiary = Color(0xFFF8BD49),
    onTertiary = Color(0xFF422C00),
    tertiaryContainer = Color(0xFF5F4100),
    onTertiaryContainer = Color(0xFFFFDEA6),
    error = Color(0xFFFFB4AB),
    onError = Color(0xFF690005),
    errorContainer = Color(0xFF93000A),
    onErrorContainer = Color(0xFFFFDAD6),
    background = Color(0xFF000000),
    onBackground = Color(0xFFF2F2F7),
    surface = Color(0xFF1C1C1E),
    onSurface = Color(0xFFF2F2F7),
    surfaceVariant = Color(0xFF2C2C2E),
    onSurfaceVariant = Color(0xFFC4C6D0),
    outline = Color(0xFF8E9099),
    outlineVariant = Color(0xFF44474E),
    surfaceContainerLowest = Color(0xFF0E0E10),
    surfaceContainerLow = Color(0xFF161618),
    surfaceContainer = Color(0xFF1C1C1E),
    surfaceContainerHigh = Color(0xFF262628),
    surfaceContainerHighest = Color(0xFF313133)
)

/**
 * Makes every text/background pair of [scheme] reach WCAG AA. Translucent tokens
 * (e.g. the Apple style's 12% accent container) are flattened onto the surface first.
 */
fun ColorScheme.withAccessibleContrast(): ColorScheme {
    val surfaceArgb = Contrast.composite(surface.toArgb(), 0xFFFFFFFF.toInt())
    val backgroundArgb = Contrast.composite(background.toArgb(), surfaceArgb)
    fun flat(c: Color) = Color(Contrast.composite(c.toArgb(), surfaceArgb))
    fun on(fg: Color, bg: Color, ratio: Double = Contrast.TEXT) =
        Color(Contrast.ensure(fg.toArgb(), bg.toArgb(), ratio))

    val primaryContainerFlat = flat(primaryContainer)
    val secondaryContainerFlat = flat(secondaryContainer)
    val surfaceVariantFlat = flat(surfaceVariant)
    val surfaceFlat = Color(surfaceArgb)
    return copy(
        background = Color(backgroundArgb),
        surface = surfaceFlat,
        primary = on(primary, surfaceFlat),
        onPrimary = on(onPrimary, on(primary, surfaceFlat)),
        primaryContainer = primaryContainerFlat,
        onPrimaryContainer = on(onPrimaryContainer, primaryContainerFlat),
        secondaryContainer = secondaryContainerFlat,
        onSecondaryContainer = on(onSecondaryContainer, secondaryContainerFlat),
        surfaceVariant = surfaceVariantFlat,
        onSurface = on(onSurface, surfaceFlat),
        onBackground = on(onBackground, Color(backgroundArgb)),
        onSurfaceVariant = on(onSurfaceVariant, surfaceFlat),
        error = on(error, surfaceFlat),
        onErrorContainer = on(onErrorContainer, errorContainer),
        onTertiaryContainer = on(onTertiaryContainer, tertiaryContainer),
        // Component boundaries need 3:1; the hairline outlineVariant stays decorative.
        outline = on(outline, surfaceFlat, Contrast.LARGE)
    )
}

/**
 * Reads the colours of the current View theme (Apple/Classic style, accent overlay,
 * OLED, Dynamic Color overlay) so Compose screens match the rest of the app.
 * Roles the View themes do not define come from the brand [fallback].
 */
fun colorSchemeFromViewTheme(context: Context, fallback: ColorScheme): ColorScheme {
    fun attr(id: Int, default: Color) = Color(MaterialColors.getColor(context, id, default.toArgb()))
    return fallback.copy(
        primary = attr(MR.attr.colorPrimary, fallback.primary),
        onPrimary = attr(MR.attr.colorOnPrimary, fallback.onPrimary),
        primaryContainer = attr(MR.attr.colorPrimaryContainer, fallback.primaryContainer),
        onPrimaryContainer = attr(MR.attr.colorOnPrimaryContainer, fallback.onPrimaryContainer),
        secondaryContainer = attr(MR.attr.colorSecondaryContainer, fallback.secondaryContainer),
        onSecondaryContainer = attr(MR.attr.colorOnSecondaryContainer, fallback.onSecondaryContainer),
        background = attr(android.R.attr.colorBackground, fallback.background),
        onBackground = attr(MR.attr.colorOnBackground, fallback.onBackground),
        surface = attr(MR.attr.colorSurface, fallback.surface),
        onSurface = attr(MR.attr.colorOnSurface, fallback.onSurface),
        surfaceVariant = attr(MR.attr.colorSurfaceVariant, fallback.surfaceVariant),
        onSurfaceVariant = attr(MR.attr.colorOnSurfaceVariant, fallback.onSurfaceVariant),
        outlineVariant = attr(MR.attr.colorOutline, fallback.outlineVariant),
        error = attr(MR.attr.colorError, fallback.error)
    )
}

package com.studentplanner.widget.ui

import androidx.compose.material3.ColorScheme
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.studentplanner.widget.ui.theme.BrandDarkColors
import com.studentplanner.widget.ui.theme.BrandLightColors
import com.studentplanner.widget.ui.theme.Contrast
import com.studentplanner.widget.ui.theme.withAccessibleContrast
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ContrastTest {

    @Test
    fun ratioMatchesWcagReferenceValues() {
        assertEquals(21.0, Contrast.ratio(0xFF000000.toInt(), 0xFFFFFFFF.toInt()), 0.01)
        assertEquals(1.0, Contrast.ratio(0xFF777777.toInt(), 0xFF777777.toInt()), 0.001)
        // Old Apple-style hint grey on white: below AA.
        assertEquals(3.26, Contrast.ratio(0xFF8E8E93.toInt(), 0xFFFFFFFF.toInt()), 0.01)
    }

    @Test
    fun ensureLeavesPassingColoursUntouched() {
        val ink = 0xFF111111.toInt()
        assertEquals(ink, Contrast.ensure(ink, 0xFFFFFFFF.toInt()))
    }

    @Test
    fun ensureFixesFailingPairsOnLightAndDark() {
        val lightHint = Contrast.ensure(0xFF8E8E93.toInt(), 0xFFF2F2F7.toInt())
        assertTrue(Contrast.ratio(lightHint, 0xFFF2F2F7.toInt()) >= Contrast.TEXT)
        val darkAccent = Contrast.ensure(0xFF1D3359.toInt(), 0xFF000000.toInt())
        assertTrue(Contrast.ratio(darkAccent, 0xFF000000.toInt()) >= Contrast.TEXT)
    }

    @Test
    fun translucentColoursAreFlattenedBeforeMeasuring() {
        // Apple style primaryContainer: 12% accent over white.
        val flat = Contrast.composite(0x1F2481CC, 0xFFFFFFFF.toInt())
        assertEquals(0xFF, flat ushr 24)
        assertTrue(Contrast.ratio(flat, 0xFFFFFFFF.toInt()) < 1.5)
    }

    @Test
    fun brandSchemesMeetAaForEveryTextPair() {
        listOf(BrandLightColors, BrandDarkColors).forEach { assertAa(it) }
    }

    @Test
    fun accessibleContrastRepairsAWeakScheme() {
        // The pre-redesign Apple light tokens: hint #8E8E93, destructive #FF3B30, accent #2481CC.
        val weak = BrandLightColors.copy(
            primary = Color(0xFF2481CC),
            onSurfaceVariant = Color(0xFF8E8E93),
            error = Color(0xFFFF3B30),
            primaryContainer = Color(0x1F2481CC),
            onPrimaryContainer = Color(0xFF2481CC)
        )
        assertAa(weak.withAccessibleContrast())
    }

    private fun assertAa(scheme: ColorScheme) {
        val pairs = mapOf(
            "onSurface/surface" to (scheme.onSurface to scheme.surface),
            "onSurfaceVariant/surface" to (scheme.onSurfaceVariant to scheme.surface),
            "onBackground/background" to (scheme.onBackground to scheme.background),
            "primary/surface" to (scheme.primary to scheme.surface),
            "onPrimary/primary" to (scheme.onPrimary to scheme.primary),
            "onPrimaryContainer/primaryContainer" to (scheme.onPrimaryContainer to scheme.primaryContainer),
            "onTertiaryContainer/tertiaryContainer" to (scheme.onTertiaryContainer to scheme.tertiaryContainer),
            "onErrorContainer/errorContainer" to (scheme.onErrorContainer to scheme.errorContainer),
            "onSecondaryContainer/secondaryContainer" to (scheme.onSecondaryContainer to scheme.secondaryContainer),
            "error/surface" to (scheme.error to scheme.surface)
        )
        pairs.forEach { (name, pair) ->
            val ratio = Contrast.ratio(pair.first.toArgb(), pair.second.toArgb())
            assertTrue("$name = ${"%.2f".format(ratio)}:1 < 4.5:1", ratio >= Contrast.TEXT)
        }
    }
}

package com.studentplanner.widget

import android.graphics.Color
import androidx.core.graphics.ColorUtils

data class ThemePalette(
    val id: String,
    val name: String,
    val background: String,
    val card: String,
    val border: String,
    val primaryText: String,
    val secondaryText: String,
    val accent: String
)

object ThemePalettes {
    /** Same accent palette as the iOS widget and the Mini App builder. */
    val ACCENTS: Map<String, String> = linkedMapOf(
        "blue" to "#0A84FF",
        "indigo" to "#5E5CE6",
        "emerald" to "#30D158",
        "amber" to "#FF9F0A",
        "rose" to "#FF375F",
        "teal" to "#64D2FF"
    )

    val ALL = listOf(
        ThemePalette("minimal_light", "Apple Clean White", "#FFFFFF", "#F5F5F7", "#E1E1E6", "#111214", "#8E8E93", "#0A84FF"),
        ThemePalette("minimal_dark", "Matte Graphite", "#111214", "#1A1C1F", "#33363C", "#F5F5F7", "#8E8E93", "#5E5CE6"),
        ThemePalette("oled", "Pure Pitch Black", "#000000", "#0D0E12", "#2A2D36", "#FFFFFF", "#7C7C82", "#30D158"),
        ThemePalette("swiss_grid", "Swiss Grid", "#F7F7F5", "#FFFFFF", "#252525", "#171717", "#777777", "#E53935"),
        ThemePalette("paper", "Warm Notebook Cream", "#FBF7F0", "#FCF8F2", "#D8C7AE", "#2B2118", "#8B7A66", "#F59E0B"),
        ThemePalette("latte", "Espresso & Sand", "#F6EFEA", "#EFE4DC", "#D9C4B5", "#3A2A22", "#8C7568", "#D9A066"),
        ThemePalette("sakura", "Soft Pastel Pink", "#FFF0F5", "#FBEAF0", "#E9B8C9", "#3E1F2C", "#A17888", "#F472B6"),
        ThemePalette("mint", "Fresh Mint Breeze", "#EAFBF4", "#FFFFFF", "#B7D8D0", "#0F2A2A", "#6B8A87", "#2DD4BF"),
        ThemePalette("cyber", "Cyberpunk Neon Violet", "#090614", "#130B26", "#5B2EFF", "#F2E9FF", "#8B7BB8", "#FF00E5"),
        ThemePalette("matrix", "Matrix Terminal", "#020805", "#0A1710", "#1C6335", "#E4FFE8", "#61956E", "#39FF14"),
        ThemePalette("rgb_gamer", "RGB Gamer", "#0A0B12", "#171824", "#6B36A8", "#F5F3FF", "#89869E", "#00E5FF"),
        ThemePalette("nord", "Nordic Slate Blue", "#1E2430", "#272F3F", "#4C5D7A", "#ECEFF4", "#9AA7BD", "#88C0D0"),
        ThemePalette("aurora", "Aurora Glass", "#070B1A", "#111A34", "#46527F", "#F7F8FF", "#8B94B8", "#6EE7FF"),
        ThemePalette("sunset", "Warm Burgundy Sunset", "#170A12", "#2A1422", "#7A3B5A", "#FFF5F8", "#B58CA0", "#FFB86B"),
        ThemePalette("ocean", "Deep Ocean Blue", "#071827", "#10334A", "#286783", "#F0FCFF", "#7EA8B8", "#22D3EE"),
        ThemePalette("solaris", "Warm Amber & Gold", "#FFF8E8", "#F8EED8", "#D8BE85", "#392A10", "#998052", "#F0A72F")
    )

    fun byId(id: String): ThemePalette {
        val resolved = when (id) {
            "system" -> "minimal_light"
            "light" -> "minimal_light"
            "dark", "graphite" -> "minimal_dark"
            else -> id
        }
        return ALL.find { it.id == resolved } ?: ALL.first()
    }

    fun accentColor(accentId: String): String = ACCENTS[accentId] ?: ACCENTS.getValue("blue")

    fun accentName(accentId: String): String = when (accentId) {
        "indigo" -> "Індиго"
        "emerald" -> "Смарагдовий"
        "amber" -> "Бурштиновий"
        "rose" -> "Рожевий"
        "teal" -> "Бірюзовий"
        else -> "Синій"
    }

    /** Applies the user-selected accent on top of the theme palette. */
    fun withAccent(palette: ThemePalette, accentId: String): ThemePalette =
        palette.copy(accent = accentColor(accentId))

    /**
     * Darker palette used by the widget at night. Keeps the accent readable and
     * flips dark text on light themes to a light tone.
     */
    fun night(palette: ThemePalette): ThemePalette {
        val darkBackground = isDark(palette.background)
        val amount = if (darkBackground) 0.35f else 0.72f
        val background = blend(palette.background, "#050609", amount)
        val card = blend(palette.card, "#0B0D12", amount)
        val border = blend(palette.border, "#1B2030", amount * 0.8f)
        val text = if (isDark(palette.primaryText)) palette.primaryText else "#EFF2F8"
        val secondary = if (isDark(palette.secondaryText)) palette.secondaryText else "#A6AEC2"
        return palette.copy(
            background = background,
            card = card,
            border = border,
            primaryText = text,
            secondaryText = secondary,
            accent = lighten(palette.accent)
        )
    }

    fun isDark(hex: String): Boolean = try {
        ColorUtils.calculateLuminance(Color.parseColor(hex)) < 0.42
    } catch (_: Exception) {
        false
    }

    fun blend(from: String, to: String, amount: Float): String = try {
        toHex(ColorUtils.blendARGB(Color.parseColor(from), Color.parseColor(to), amount.coerceIn(0f, 1f)))
    } catch (_: Exception) {
        from
    }

    fun lighten(hex: String): String = blend(hex, "#FFFFFF", 0.15f)

    fun toHex(color: Int): String = String.format("#%06X", 0xFFFFFF and color)
}

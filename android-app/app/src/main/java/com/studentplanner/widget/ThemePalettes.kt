package com.studentplanner.widget

import android.graphics.Color
import androidx.core.graphics.ColorUtils

data class ThemePalette(
    val id: String,
    val name: String,
    val background: String,
    val bg2: String,
    val card: String,
    val cardAlt: String,
    val cardStrong: String,
    val pill: String,
    val border: String,
    val glassLine: String,
    val primaryText: String,
    val secondaryText: String,
    val textMuted: String,
    val trackBg: String,
    val accent: String,
    val success: String,
    val warning: String,
    val danger: String,
    val night: String,
    val glow: String,
    val isDark: Boolean,
    val isMinimal: Boolean = false,
    /** Set for the 12 catalog styles: the widget then uses CatalogWidget. */
    val catalog: ThemeEngine.Theme? = null
)

object ThemePalettes {
    val ACCENTS: Map<String, String> = linkedMapOf(
        "blue" to "#0A84FF",
        "indigo" to "#5E5CE6",
        "emerald" to "#30D158",
        "amber" to "#FF9F0A",
        "rose" to "#FF375F",
        "teal" to "#64D2FF"
    )

    private fun rgba(hex: String, alpha: Float = 1f): String {
        val color = ColorUtils.setAlphaComponent(Color.parseColor(hex), (alpha * 255).toInt().coerceIn(0, 255))
        return String.format("#%08X", color)
    }

    val ALL = listOf(
        ThemePalette(
            "minimal_light", "Apple Clean White", "#FFFFFF", "#F5F5F7",
            rgba("#FFFFFF", .96f), rgba("#F5F5F7", .95f), rgba("#FFFFFF", .98f), rgba("#ECECF0", .92f),
            rgba("#E1E1E6", .90f), rgba("#FFFFFF", .80f), "#111214", rgba("#3A3A3C", .92f), "#8E8E93",
            "#E5E5EA", "#0A84FF", "#0F9D6E", "#D97706", "#E11D48", "#5E5CE6", "#0A84FF", false, true
        ),
        ThemePalette(
            "minimal_dark", "Matte Graphite", "#111214", "#1A1C1F",
            rgba("#1A1C1F", .96f), rgba("#202226", .94f), rgba("#24262B", .98f), rgba("#2A2C31", .92f),
            rgba("#33363C", .80f), rgba("#FFFFFF", .06f), "#F5F5F7", rgba("#C7C7CC", .92f), "#8E8E93",
            "#2C2F35", "#5E5CE6", "#30D158", "#FF9F0A", "#FF453A", "#64D2FF", "#5E5CE6", true, true
        ),
        ThemePalette(
            "oled", "Pure Pitch Black", "#000000", "#05060A",
            rgba("#0D0E12", .98f), rgba("#08090D", .96f), rgba("#15171D", .98f), rgba("#1A1C22", .92f),
            rgba("#2A2D36", .70f), rgba("#FFFFFF", .06f), "#FFFFFF", rgba("#D1D1D6", .92f), "#7C7C82",
            "#202228", "#5E5CE6", "#30D158", "#FFD60A", "#FF453A", "#64D2FF", "#5E5CE6", true, true
        ),
        ThemePalette(
            "aurora", "Aurora Glass", "#070B1A", "#150A2A",
            rgba("#111A34", .82f), rgba("#0B1226", .78f), rgba("#1A2547", .92f), rgba("#1E2A4D", .78f),
            rgba("#46527F", .50f), rgba("#FFFFFF", .10f), "#F7F8FF", rgba("#C9D0EE", .90f), "#8B94B8",
            rgba("#2A3358", .80f), "#0A84FF", "#3DDC97", "#FFC857", "#FF6B81", "#B39DFF", "#6EE7FF", true
        ),
        ThemePalette(
            "sunset", "Warm Burgundy Sunset", "#170A12", "#2A0F20",
            rgba("#2A1422", .82f), rgba("#1E0D19", .80f), rgba("#3A1B2E", .92f), rgba("#3B1D30", .78f),
            rgba("#7A3B5A", .50f), rgba("#FFFFFF", .10f), "#FFF5F8", rgba("#F3C7D8", .90f), "#B58CA0",
            rgba("#4A2438", .80f), "#0A84FF", "#7EE787", "#FFD166", "#FF5C7A", "#FF9EBB", "#FFB86B", true
        ),
        ThemePalette(
            "mint", "Fresh Mint Breeze", "#EAFBF4", "#DDF2FF",
            rgba("#FFFFFF", .86f), rgba("#F4FFFB", .90f), rgba("#FFFFFF", .95f), rgba("#D8EEE8", .90f),
            rgba("#B7D8D0", .80f), rgba("#FFFFFF", .70f), "#0F2A2A", rgba("#2F4F4F", .92f), "#6B8A87",
            "#CBE6DF", "#0A84FF", "#0F9D6E", "#D97706", "#E11D48", "#6D5BD0", "#2DD4BF", false
        ),
        ThemePalette(
            "paper", "Warm Notebook Cream", "#FBF7F0", "#F3E9DA",
            rgba("#FFFFFF", .90f), rgba("#FCF8F2", .92f), rgba("#FFFFFF", .96f), rgba("#EDE3D3", .90f),
            rgba("#D8C7AE", .80f), rgba("#FFFFFF", .70f), "#2B2118", rgba("#5A4A3A", .92f), "#8B7A66",
            "#E6D9C6", "#0A84FF", "#2E7D32", "#C2410C", "#B91C1C", "#6D5BD0", "#F59E0B", false
        ),
        ThemePalette(
            "nord", "Nordic Slate Blue", "#1E2430", "#272F3F",
            rgba("#2A3342", .90f), rgba("#232B38", .88f), rgba("#33405A", .94f), rgba("#35415A", .84f),
            rgba("#4C5D7A", .60f), rgba("#FFFFFF", .08f), "#ECEFF4", rgba("#D8DEE9", .92f), "#9AA7BD",
            "#3B4A63", "#0A84FF", "#A3BE8C", "#EBCB8B", "#BF616A", "#88C0D0", "#8FBCBB", true
        ),
        ThemePalette(
            "cyber", "Cyberpunk Neon Violet", "#090614", "#140A2E",
            rgba("#130B26", .90f), rgba("#0C0718", .88f), rgba("#1C1038", .94f), rgba("#22134A", .84f),
            rgba("#5B2EFF", .55f), rgba("#00F0FF", .10f), "#F2E9FF", rgba("#C9B8FF", .92f), "#8B7BB8",
            "#2A1A55", "#0A84FF", "#39FF14", "#FFE600", "#FF2E97", "#00F0FF", "#FF00E5", true
        ),
        ThemePalette(
            "latte", "Espresso & Sand", "#F6EFEA", "#EFE4DC",
            rgba("#FFFDFB", .92f), rgba("#F7EEE7", .92f), rgba("#FFFFFF", .96f), rgba("#EADDD3", .90f),
            rgba("#D9C4B5", .80f), rgba("#FFFFFF", .70f), "#3A2A22", rgba("#5C463B", .92f), "#8C7568",
            "#E3D2C6", "#0A84FF", "#4F8A5B", "#B26A2E", "#B33939", "#7A5AA6", "#D9A066", false
        ),
        ThemePalette(
            "swiss_grid", "Swiss Grid", "#F7F7F5", "#FFFFFF",
            rgba("#FFFFFF", .98f), rgba("#F0F0EE", .96f), "#FFFFFF", "#E7E7E4",
            rgba("#252525", .24f), rgba("#FFFFFF", .90f), "#171717", "#444444", "#777777",
            "#DCDCD8", "#0A84FF", "#16734B", "#A15C00", "#C1262D", "#222222", "#E53935", false, true
        ),
        ThemePalette(
            "sakura", "Soft Pastel Pink", "#FFF0F5", "#FCE4EC",
            rgba("#FFF9FB", .92f), rgba("#FBEAF0", .94f), rgba("#FFFFFF", .97f), "#F6D7E2",
            rgba("#E9B8C9", .78f), rgba("#FFFFFF", .75f), "#3E1F2C", "#704858", "#A17888",
            "#F0CCD9", "#0A84FF", "#42855C", "#B26A2E", "#BD3458", "#9B5B86", "#F472B6", false
        ),
        ThemePalette(
            "matrix", "Matrix Terminal", "#020805", "#06120A",
            rgba("#0A1710", .96f), rgba("#06110B", .94f), rgba("#102317", .98f), "#183221",
            rgba("#1C6335", .72f), rgba("#39FF14", .12f), "#E4FFE8", "#A3D9AF", "#61956E",
            "#173222", "#0A84FF", "#39FF14", "#D8FF3E", "#FF4D6D", "#80FF9A", "#39FF14", true
        ),
        ThemePalette(
            "rgb_gamer", "RGB Gamer", "#0A0B12", "#15111F",
            rgba("#171824", .94f), rgba("#10121D", .92f), rgba("#222136", .98f), "#28223D",
            rgba("#6B36A8", .58f), rgba("#00F0FF", .16f), "#F5F3FF", "#C7C4DB", "#89869E",
            "#302A43", "#0A84FF", "#00F5A0", "#FFE45E", "#FF3D81", "#00E5FF", "#FF36C7", true
        ),
        ThemePalette(
            "ocean", "Deep Ocean Blue", "#071827", "#0B2B43",
            rgba("#10334A", .91f), rgba("#0A2639", .90f), rgba("#17445D", .96f), "#1A4B64",
            rgba("#286783", .62f), rgba("#8CEBFF", .12f), "#F0FCFF", "#B9DCE8", "#7EA8B8",
            "#1D4B63", "#0A84FF", "#5EE0B5", "#FFC857", "#FF718A", "#7DD3FC", "#22D3EE", true
        ),
        ThemePalette(
            "solaris", "Warm Amber & Gold", "#FFF8E8", "#F9E8C5",
            rgba("#FFFCF4", .94f), rgba("#F8EED8", .94f), rgba("#FFFFFF", .98f), "#F0DFB9",
            rgba("#D8BE85", .76f), rgba("#FFFFFF", .80f), "#392A10", "#67522B", "#998052",
            "#E8D6AB", "#0A84FF", "#4F8A5B", "#B26A2E", "#B33939", "#8061A8", "#F0A72F", false
        ),
        ThemePalette(
            "graphite", "Graphite", "#181B20", "#0E1014",
            rgba("#23272F", .90f), rgba("#1B1E25", .88f), rgba("#2B303A", .94f), rgba("#2E333D", .84f),
            rgba("#424854", .60f), rgba("#FFFFFF", .08f), "#F5F7FA", rgba("#D1D5DB", .92f), "#9CA3AF",
            "#374151", "#0A84FF", "#34D399", "#FBBF24", "#F87171", "#818CF8", "#60A5FA", true
        )
    )

    /** A catalog style as a palette, so every screen that reads palettes can show it. */
    fun fromCatalog(theme: ThemeEngine.Theme): ThemePalette {
        val p = theme.palette
        fun hex(key: String) = ThemeEngine.argb(p.getValue(key))
        val card = p.getValue("innerCard")
        val glow = if (theme.frame.style == "none") p.getValue("accent").c else theme.frame.colors[0]
        return ThemePalette(
            id = theme.id,
            name = theme.name("en"),
            background = theme.bgColors.first(),
            bg2 = theme.bgColors.last(),
            card = ThemeEngine.argb(card),
            cardAlt = ThemeEngine.argb(ThemeEngine.TColor(card.c, ThemeEngine.round2(card.a * 0.75))),
            cardStrong = ThemeEngine.argb(ThemeEngine.TColor(card.c, ThemeEngine.round2(minOf(1.0, card.a * 1.3)))),
            pill = hex("iconTile"),
            border = hex("border"),
            glassLine = ThemeEngine.argb(theme.highlight),
            primaryText = hex("textPrimary"),
            secondaryText = hex("textSecondary"),
            textMuted = hex("textMuted"),
            trackBg = hex("indicatorInactive"),
            accent = p.getValue("accent").c,
            success = theme.success.c,
            warning = theme.warning.c,
            danger = theme.danger.c,
            night = p.getValue("label").c,
            glow = glow,
            isDark = !theme.isLight,
            isMinimal = true,
            catalog = theme
        )
    }

    /** The catalog styles in the pack's order, with [tweaks] applied. */
    fun catalog(tweaks: com.google.gson.JsonElement? = null): List<ThemePalette> =
        ThemePack.ids().mapNotNull { id -> ThemePack.resolve(id, tweaks)?.let(::fromCatalog) }

    fun byId(id: String, systemDark: Boolean = false, tweaks: com.google.gson.JsonElement? = null): ThemePalette {
        ThemePack.resolve(id, tweaks)?.let { return fromCatalog(it) }
        val resolved = when (id) {
            "system" -> if (systemDark) "minimal_dark" else "minimal_light"
            "light" -> "minimal_light"
            "dark" -> "minimal_dark"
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

    // A catalog style takes its accent from its own tweaks (ThemeEngine.resolve).
    fun withAccent(palette: ThemePalette, accentId: String): ThemePalette =
        if (palette.catalog != null) palette else palette.copy(accent = accentColor(accentId))

    fun isDark(hex: String): Boolean = try {
        ColorUtils.calculateLuminance(Color.parseColor(hex)) < 0.42
    } catch (_: Exception) {
        false
    }

    fun toHex(color: Int): String = String.format("#%06X", 0xFFFFFF and color)
}

package com.studentplanner.widget

data class ThemePalette(
    val id: String,
    val name: String,
    val background: String,
    val bg2: String,
    val card: String,
    val border: String,
    val primaryText: String,
    val secondaryText: String,
    val accent: String,
    val isDark: Boolean
)

object ThemePalettes {
    val ALL = listOf(
        ThemePalette("aurora", "Aurora Glass", "#080D1F", "#141D3D", "#182348", "#3B4A78", "#F7F8FF", "#9AA6CC", "#5EEAD4", true),
        ThemePalette("minimal_light", "Apple Clean White", "#F6F8FC", "#EAEFF8", "#FFFFFF", "#DCE3EE", "#111827", "#6B7280", "#2563EB", false),
        ThemePalette("minimal_dark", "Matte Graphite", "#12141A", "#1B1E28", "#202430", "#323848", "#F3F4F6", "#9CA3AF", "#818CF8", true),
        ThemePalette("nord", "Nordic Slate Blue", "#1D2433", "#273147", "#2C374E", "#435272", "#ECEFF4", "#A5B4CF", "#88C0D0", true),
        ThemePalette("ocean", "Deep Ocean Blue", "#071828", "#0E2D46", "#133956", "#275E82", "#F0FCFF", "#8DBAD0", "#38BDF8", true),
        ThemePalette("sunset", "Warm Burgundy Sunset", "#190B16", "#2E1529", "#351A30", "#6B365A", "#FFF5F8", "#CFA8BE", "#FB923C", true),
        ThemePalette("sakura", "Soft Pastel Pink", "#FFF1F6", "#FCE4EE", "#FFFFFF", "#F1C6D8", "#3B1D2C", "#9C7185", "#EC4899", false),
        ThemePalette("mint", "Fresh Mint Breeze", "#ECFDF6", "#DCF7ED", "#FFFFFF", "#B7E4D4", "#0F2A28", "#5C857E", "#10B981", false),
        ThemePalette("paper", "Warm Notebook Cream", "#FCF8F1", "#F5ECDF", "#FFFFFF", "#DFCFB8", "#2C2117", "#857360", "#D97706", false),
        ThemePalette("latte", "Espresso & Sand", "#F7F0E9", "#ECE0D5", "#FFFFFF", "#DAC6B5", "#3A2A20", "#8A7363", "#B45309", false),
        ThemePalette("solaris", "Warm Amber & Gold", "#FFF8E7", "#FCECC8", "#FFFFFF", "#E6CA8E", "#3B290E", "#8F7448", "#D97706", false),
        ThemePalette("swiss_grid", "Swiss Grid", "#F5F5F2", "#EAEAE4", "#FFFFFF", "#D1D5DB", "#111827", "#6B7280", "#DC2626", false),
        ThemePalette("oled", "Pure Pitch Black", "#000000", "#090B10", "#12151E", "#282D3B", "#FFFFFF", "#8C93A6", "#34D399", true),
        ThemePalette("cyber", "Cyberpunk Neon Violet", "#0A0718", "#180E36", "#1D1240", "#5B2EFF", "#F5EEFF", "#A794D9", "#E879F9", true),
        ThemePalette("matrix", "Matrix Terminal", "#030A06", "#08170F", "#0D2316", "#1D5E38", "#E2FFE8", "#6CA87C", "#4ADE80", true),
        ThemePalette("rgb_gamer", "RGB Gamer", "#0B0C16", "#17142B", "#1C1B33", "#6D35B5", "#F5F3FF", "#9792B8", "#22D3EE", true)
    )

    fun byId(id: String): ThemePalette = ALL.find { it.id == id } ?: ALL.first()
}

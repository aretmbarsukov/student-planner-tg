package com.studentplanner.widget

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

    fun byId(id: String): ThemePalette = ALL.find { it.id == id } ?: ALL.first()
}

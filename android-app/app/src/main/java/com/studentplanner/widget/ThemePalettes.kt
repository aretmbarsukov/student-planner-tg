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
        ThemePalette("minimal_light", "Minimal Light", "#FFFFFF", "#F7F7F8", "#E5E5EA", "#111111", "#8E8E93", "#2481CC"),
        ThemePalette("minimal_dark", "Minimal Dark", "#0F0F10", "#1C1C1E", "#2C2C2E", "#F5F5F7", "#8E8E93", "#0A84FF"),
        ThemePalette("oled", "OLED", "#000000", "#0A0A0A", "#1A1A1A", "#FFFFFF", "#A1A1A6", "#30D158"),
        ThemePalette("swiss_grid", "Swiss Grid", "#F4F1EA", "#FFFFFF", "#D9D2C5", "#1A1A1A", "#6B6B6B", "#C41E3A"),
        ThemePalette("paper", "Paper", "#FBF7F0", "#FFFFFF", "#E8DFD0", "#2C2416", "#8A7A64", "#B45309"),
        ThemePalette("latte", "Latte", "#F5EDE4", "#FFF8F0", "#E6D5C3", "#3E2723", "#8D6E63", "#A1887F"),
        ThemePalette("sakura", "Sakura", "#FFF5F7", "#FFFFFF", "#F8D7E0", "#4A1C2F", "#C48B9F", "#E91E8C"),
        ThemePalette("mint", "Mint", "#F0FAF5", "#FFFFFF", "#C8E6D5", "#0D3B2E", "#5A8F7B", "#10B981"),
        ThemePalette("cyber", "Cyber", "#0A0E17", "#121826", "#1E293B", "#E0F2FE", "#94A3B8", "#22D3EE"),
        ThemePalette("matrix", "Matrix", "#000000", "#001A00", "#003300", "#00FF41", "#00AA2A", "#00FF41"),
        ThemePalette("rgb_gamer", "RGB Gamer", "#0D0D12", "#16161F", "#2A2A3A", "#F0F0FF", "#A0A0C0", "#FF00AA"),
        ThemePalette("nord", "Nord", "#2E3440", "#3B4252", "#4C566A", "#ECEFF4", "#D8DEE9", "#88C0D0"),
        ThemePalette("aurora", "Aurora", "#0B1320", "#1C2541", "#3A506B", "#E8F1F8", "#A8C5D8", "#5BC0BE"),
        ThemePalette("sunset", "Sunset", "#1A0A0F", "#2A1520", "#4A2030", "#FFE8E0", "#D4A0A0", "#FF6B35"),
        ThemePalette("ocean", "Ocean", "#0A1628", "#12243A", "#1E3A5F", "#E0F0FF", "#8BB4D9", "#3B82F6"),
        ThemePalette("solaris", "Solaris", "#FFF8E7", "#FFFFFF", "#F0E0C0", "#3D2B00", "#9A7B3C", "#F59E0B")
    )

    fun byId(id: String): ThemePalette = ALL.find { it.id == id } ?: ALL.first()
}

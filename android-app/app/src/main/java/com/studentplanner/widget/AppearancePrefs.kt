package com.studentplanner.widget

import android.content.Context
import android.content.SharedPreferences
import androidx.appcompat.app.AppCompatDelegate

/**
 * User appearance settings for the app UI (not the home-screen widget).
 * Mirrors the Mini App model in public/js/appearance-core.js. Every read is
 * validated, so a stale or tampered value falls back to the default.
 */
class AppearancePrefs(context: Context) {

    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var accent: String
        get() = readOption(KEY_ACCENT, ACCENTS.keys.toList(), DEFAULT_ACCENT)
        set(value) = writeOption(KEY_ACCENT, value, ACCENTS.keys.toList())

    var theme: String
        get() = readOption(KEY_THEME, THEMES, "auto")
        set(value) = writeOption(KEY_THEME, value, THEMES)

    var cardStyle: String
        get() = readOption(KEY_CARD_STYLE, CARD_STYLES, "outline")
        set(value) = writeOption(KEY_CARD_STYLE, value, CARD_STYLES)

    var radius: String
        get() = readOption(KEY_RADIUS, RADII, "16")
        set(value) = writeOption(KEY_RADIUS, value, RADII)

    var density: String
        get() = readOption(KEY_DENSITY, DENSITIES, "normal")
        set(value) = writeOption(KEY_DENSITY, value, DENSITIES)

    var textSize: String
        get() = readOption(KEY_TEXT_SIZE, TEXT_SIZES, "normal")
        set(value) = writeOption(KEY_TEXT_SIZE, value, TEXT_SIZES)

    var showHints: Boolean
        get() = prefs.getBoolean(KEY_SHOW_HINTS, true)
        set(value) = writeBoolean(KEY_SHOW_HINTS, value)

    var showLessonTimes: Boolean
        get() = prefs.getBoolean(KEY_SHOW_TIMES, true)
        set(value) = writeBoolean(KEY_SHOW_TIMES, value)

    /** Android 12+ wallpaper colours (Material You) instead of the chosen accent. */
    var dynamicColor: Boolean
        get() = prefs.getBoolean(KEY_DYNAMIC_COLOR, false)
        set(value) = writeBoolean(KEY_DYNAMIC_COLOR, value)

    var animations: Boolean
        get() = prefs.getBoolean(KEY_ANIMATIONS, true)
        set(value) = writeBoolean(KEY_ANIMATIONS, value)

    /** Bumped on every change so open screens know they must rebuild. */
    val version: Int
        get() = prefs.getInt(KEY_VERSION, 0)

    val accentColor: Int get() = ACCENTS.getValue(accent)
    val radiusDp: Float get() = radius.toFloat()
    val densityScale: Float get() = DENSITY_SCALE.getValue(density)
    val textScale: Float get() = TEXT_SCALE.getValue(textSize)

    /**
     * Tells open screens to rebuild after appearance-related data changed outside
     * these setters (dev tools prefs inspector, mock data rewriting app_style).
     */
    fun markChanged() {
        // The in-memory counter still changes when the inspector wiped the stored version.
        generation++
        prefs.edit().putInt(KEY_VERSION, version + 1).apply()
    }

    /** Stored version plus the in-memory generation: changes on every edit. */
    val changeToken: Long
        get() = (generation.toLong() shl 32) or (version.toLong() and 0xFFFFFFFFL)

    fun reset() {
        prefs.edit()
            .remove(KEY_ACCENT).remove(KEY_THEME).remove(KEY_CARD_STYLE).remove(KEY_RADIUS)
            .remove(KEY_DENSITY).remove(KEY_TEXT_SIZE).remove(KEY_SHOW_HINTS)
            .remove(KEY_SHOW_TIMES).remove(KEY_ANIMATIONS).remove(KEY_DYNAMIC_COLOR)
            .putInt(KEY_VERSION, version + 1)
            .apply()
    }

    /** AppCompat night mode for the chosen theme. OLED is a dark theme with a black overlay. */
    fun nightMode(): Int = when (theme) {
        "light" -> AppCompatDelegate.MODE_NIGHT_NO
        "dark", "oled" -> AppCompatDelegate.MODE_NIGHT_YES
        else -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
    }

    fun applyNightMode() {
        val mode = nightMode()
        if (AppCompatDelegate.getDefaultNightMode() != mode) AppCompatDelegate.setDefaultNightMode(mode)
    }

    /** Theme overlays to stack on the base theme, in order. */
    fun themeOverlays(isApple: Boolean): List<Int> {
        val overlays = mutableListOf<Int>()
        ACCENT_OVERLAYS[accent]?.let(overlays::add)
        if (theme == "oled") overlays.add(R.style.ThemeOverlay_SP_Oled)
        if (isApple) {
            when (cardStyle) {
                "shadow" -> overlays.add(R.style.ThemeOverlay_SP_Card_Shadow)
                "flat" -> overlays.add(R.style.ThemeOverlay_SP_Card_Flat)
            }
            RADIUS_OVERLAYS[radius]?.let(overlays::add)
            if (!showHints) overlays.add(R.style.ThemeOverlay_SP_NoHints)
        }
        return overlays
    }

    private fun readOption(key: String, allowed: List<String>, def: String): String {
        val value = prefs.getString(key, def) ?: def
        return if (value in allowed) value else def
    }

    private fun writeOption(key: String, value: String, allowed: List<String>) {
        if (value !in allowed) return
        prefs.edit().putString(key, value).putInt(KEY_VERSION, version + 1).apply()
    }

    private fun writeBoolean(key: String, value: Boolean) {
        prefs.edit().putBoolean(key, value).putInt(KEY_VERSION, version + 1).apply()
    }

    companion object {
        const val PREFS_NAME = "student_planner_appearance"
        private const val KEY_ACCENT = "accent"
        private const val KEY_THEME = "theme"
        private const val KEY_CARD_STYLE = "card_style"
        private const val KEY_RADIUS = "radius"
        private const val KEY_DENSITY = "density"
        private const val KEY_TEXT_SIZE = "text_size"
        private const val KEY_SHOW_HINTS = "show_hints"
        private const val KEY_SHOW_TIMES = "show_lesson_times"
        private const val KEY_ANIMATIONS = "animations"
        private const val KEY_DYNAMIC_COLOR = "dynamic_color"
        private const val KEY_VERSION = "version"

        const val DEFAULT_ACCENT = "telegram"

        @Volatile
        private var generation = 0

        // Same palette as the Mini App; saturated shades with >= 4.5:1 contrast
        // against white button text ("telegram" is the brand default #2481CC).
        val ACCENTS: Map<String, Int> = linkedMapOf(
            "telegram" to 0xFF2481CC.toInt(),
            "indigo" to 0xFF5856D6.toInt(),
            "purple" to 0xFF8944AB.toInt(),
            "pink" to 0xFFD6336C.toInt(),
            "red" to 0xFFD93A2F.toInt(),
            "orange" to 0xFFC2410C.toInt(),
            "green" to 0xFF15803D.toInt(),
            "teal" to 0xFF0E7490.toInt()
        )

        val THEMES = listOf("auto", "light", "dark", "oled")
        val CARD_STYLES = listOf("outline", "shadow", "flat")
        val RADII = listOf("8", "12", "16", "22")
        val DENSITIES = listOf("compact", "normal", "spacious")
        val TEXT_SIZES = listOf("small", "normal", "large")

        private val DENSITY_SCALE = mapOf("compact" to 0.9f, "normal" to 1f, "spacious" to 1.1f)
        private val TEXT_SCALE = mapOf("small" to 0.9f, "normal" to 1f, "large" to 1.15f)

        // "telegram" keeps the base theme, including its brighter dark-mode shade.
        private val ACCENT_OVERLAYS = mapOf(
            "indigo" to R.style.ThemeOverlay_SP_Accent_Indigo,
            "purple" to R.style.ThemeOverlay_SP_Accent_Purple,
            "pink" to R.style.ThemeOverlay_SP_Accent_Pink,
            "red" to R.style.ThemeOverlay_SP_Accent_Red,
            "orange" to R.style.ThemeOverlay_SP_Accent_Orange,
            "green" to R.style.ThemeOverlay_SP_Accent_Green,
            "teal" to R.style.ThemeOverlay_SP_Accent_Teal
        )

        private val RADIUS_OVERLAYS = mapOf(
            "8" to R.style.ThemeOverlay_SP_Radius_8,
            "12" to R.style.ThemeOverlay_SP_Radius_12,
            "22" to R.style.ThemeOverlay_SP_Radius_22
        )
    }
}

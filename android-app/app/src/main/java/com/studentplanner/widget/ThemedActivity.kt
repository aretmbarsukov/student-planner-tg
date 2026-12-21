package com.studentplanner.widget

import android.content.Context
import android.content.res.Configuration
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.view.ContextThemeWrapper
import com.google.android.material.color.DynamicColors

/**
 * Base for every app screen: applies the user's appearance settings
 * (AppearancePrefs) so all screens look the same, including after a restart.
 *
 * - density and text size: scaled Configuration in attachBaseContext;
 * - light/dark/OLED: AppCompat night mode (+ OLED overlay);
 * - accent, card style, radius, hints: theme overlays on top of the base theme.
 *
 * A screen that was in the background when settings changed rebuilds itself in onResume.
 */
abstract class ThemedActivity : AppCompatActivity() {

    private var appliedVersion = -1L

    override fun attachBaseContext(newBase: Context) {
        val prefs = AppearancePrefs(newBase)
        val densityScale = prefs.densityScale
        val textScale = prefs.textScale
        if (densityScale == 1f && textScale == 1f) {
            super.attachBaseContext(newBase)
            return
        }
        val config = Configuration(newBase.resources.configuration)
        if (densityScale != 1f) {
            config.densityDpi = (config.densityDpi * densityScale).toInt().coerceAtLeast(1)
        }
        // Multiplies the system font scale, so accessibility settings are respected.
        config.fontScale = config.fontScale * textScale
        super.attachBaseContext(newBase.createConfigurationContext(config))
    }

    /** The base theme for this screen (Apple or Classic); overlays are stacked on it. */
    protected open fun baseThemeRes(): Int {
        val style = getSharedPreferences(ConfigStore.PREFERENCES_NAME, MODE_PRIVATE)
            .getString(ConfigStore.APP_STYLE_KEY, "apple")
        return if (style == "classic") R.style.Theme_StudentPlanner_Classic else R.style.Theme_StudentPlanner
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        val prefs = AppearancePrefs(this)
        prefs.applyNightMode()
        val base = baseThemeRes()
        setTheme(base)
        prefs.themeOverlays(isApple = base == R.style.Theme_StudentPlanner).forEach { overlay ->
            theme.applyStyle(overlay, true)
        }
        // Material You: wallpaper colours replace the accent on Android 12+ (no-op on older devices).
        if (prefs.dynamicColor) DynamicColors.applyToActivityIfAvailable(this)
        appliedVersion = prefs.changeToken
        super.onCreate(savedInstanceState)
    }

    /**
     * The accent actually used by this screen's theme. "telegram" keeps the base
     * theme's colorPrimary, which differs in dark mode and in the Classic style;
     * other accents come from the shared palette (the overlays use the same values).
     * Read from prefs, so a live change on the Appearance screen shows before recreate().
     */
    fun accentColor(): Int {
        val prefs = AppearancePrefs(this)
        if (prefs.dynamicColor && DynamicColors.isDynamicColorAvailable()) {
            return UiKit.themeColor(this, com.google.android.material.R.attr.colorPrimary)
        }
        if (prefs.accent != AppearancePrefs.DEFAULT_ACCENT) return prefs.accentColor
        return UiKit.themeColor(ContextThemeWrapper(this, baseThemeRes()), com.google.android.material.R.attr.colorPrimary)
    }

    override fun onResume() {
        super.onResume()
        if (appliedVersion != AppearancePrefs(this).changeToken) {
            recreate()
            return
        }
        // Dev feature-flag overlays (grid, outlines, reminder badge) on every screen.
        DevOverlayView.attach(this)
    }
}

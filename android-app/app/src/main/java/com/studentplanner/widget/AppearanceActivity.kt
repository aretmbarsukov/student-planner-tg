package com.studentplanner.widget

import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import com.google.android.material.button.MaterialButton
import com.google.android.material.color.DynamicColors
import com.google.android.material.materialswitch.MaterialSwitch

/**
 * "Appearance" screen: accent, theme, card style/radius, density, text size and
 * detail toggles, with a live preview pinned at the top.
 *
 * Accent, cards and details redraw in place (preview and controls take the new
 * values directly); theme, density and text size rebuild the screen so it shows
 * them too. Other screens rebuild when the user returns (ThemedActivity.onResume).
 */
class AppearanceActivity : ThemedActivity() {

    private lateinit var prefs: AppearancePrefs
    private lateinit var store: ConfigStore
    private lateinit var container: LinearLayout
    private lateinit var previewHost: LinearLayout
    private val lang: String get() = store.language

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_appearance)
        prefs = AppearancePrefs(this)
        store = ConfigStore(this)
        container = findViewById(R.id.appearance_container)
        previewHost = findViewById(R.id.appearance_preview)

        val root = findViewById<View>(R.id.appearance_root)
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        findViewById<TextView>(R.id.appearance_back).apply {
            text = "‹ " + AppStrings.t(lang, "apBack")
            setOnClickListener { finish() }
        }
        findViewById<TextView>(R.id.appearance_title).text = AppStrings.t(lang, "apTitle")
        render()
    }

    /** Called after a value that this screen can show without rebuilding. */
    private fun onLiveChange() {
        render()
        StudentPlannerWidgetProvider.requestUpdate(this)
    }

    private fun render() {
        renderPreview()
        container.removeAllViews()

        section("🎨", "apAccent", "apAccentHint")
        container.addView(accentSwatches(), wrap(dp(4)))

        section("🌓", "apTheme", "apThemeHint")
        container.addView(segmented(
            AppearancePrefs.THEMES.map { it to themeLabel(it) },
            prefs.theme
        ) { value -> changeTheme(value) }, wrap(dp(4)))

        section("🃏", "apCards", "apCardsHint")
        container.addView(segmented(
            AppearancePrefs.CARD_STYLES.map { it to Pair(CARD_ICONS.getValue(it), AppStrings.t(lang, "apCard_$it")) },
            prefs.cardStyle
        ) { value -> prefs.cardStyle = value; onLiveChange() }, wrap(dp(8)))
        container.addView(segmented(
            AppearancePrefs.RADII.map { it to Pair(RADIUS_ICONS.getValue(it), AppStrings.t(lang, "apRadius_$it")) },
            prefs.radius
        ) { value -> prefs.radius = value; onLiveChange() }, wrap(dp(4)))

        section("📐", "apDensity", "apDensityHint")
        container.addView(segmented(
            AppearancePrefs.DENSITIES.map { it to Pair(DENSITY_ICONS.getValue(it), AppStrings.t(lang, "apDensity_$it")) },
            prefs.density
        ) { value -> prefs.density = value; recreate() }, wrap(dp(4)))

        section("🔤", "apText", "apTextHint")
        container.addView(segmented(
            AppearancePrefs.TEXT_SIZES.map { it to Pair("A", AppStrings.t(lang, "apText_$it")) },
            prefs.textSize,
            iconSizes = mapOf("small" to 12f, "normal" to 15f, "large" to 19f)
        ) { value -> prefs.textSize = value; recreate() }, wrap(dp(4)))

        section("👁", "apDetails", "apDetailsHint")
        val toggles = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = UiStyle.styledCard(context, UiStyle.surfaceColor(context), prefs.radiusDp, prefs.cardStyle)
            setPadding(dp(14), dp(4), dp(14), dp(4))
        }
        toggle(toggles, "apShowHints", prefs.showHints) { prefs.showHints = it; onLiveChange() }
        toggle(toggles, "apShowTimes", prefs.showLessonTimes) { prefs.showLessonTimes = it; onLiveChange() }
        toggle(toggles, "apShowRooms", store.showRooms) { store.showRooms = it; onLiveChange() }
        toggle(toggles, "apShowTeachers", store.showTeachers) { store.showTeachers = it; onLiveChange() }
        toggle(toggles, "apAnimations", prefs.animations) { prefs.animations = it; onLiveChange() }
        if (DynamicColors.isDynamicColorAvailable()) {
            // Colours of every screen change, so the screen is rebuilt like for text size.
            toggle(toggles, "apDynamicColor", prefs.dynamicColor) { prefs.dynamicColor = it; recreate() }
        }
        container.addView(toggles, wrap(dp(4)))
        if (prefs.showHints) container.addView(hint(AppStrings.t(lang, "apWidgetNote")))

        container.addView(MaterialButton(this, null, R.attr.spButtonSecondaryStyle).apply {
            text = "↺  " + AppStrings.t(lang, "apReset")
            setTextColor(UiKit.error(context))
            setOnClickListener { confirmReset() }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(24)
        })
    }

    // ---- Live preview -------------------------------------------------------------

    private fun renderPreview() {
        previewHost.removeAllViews()
        val accent = accentColor()
        previewHost.addView(TextView(this).apply {
            text = "👀  " + AppStrings.t(lang, "apPreview").uppercase()
            textSize = 11f
            letterSpacing = 0.03f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(UiKit.secondary(context))
        }, wrap(dp(6)))

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = UiStyle.styledCard(context, UiStyle.surfaceColor(context), prefs.radiusDp, prefs.cardStyle)
            setPadding(dp(14), dp(12), dp(14), dp(14))
        }
        val lesson = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        lesson.addView(View(this).apply {
            background = UiStyle.roundedBox(context, accent, radiusDp = 2f)
        }, LinearLayout.LayoutParams(dp(4), dp(44)).apply { marginEnd = dp(10) })
        if (prefs.showLessonTimes) {
            lesson.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(TextView(context).apply {
                    text = "08:30"
                    textSize = 15f
                    setTypeface(typeface, Typeface.BOLD)
                    setTextColor(accent)
                })
                addView(TextView(context).apply {
                    text = "09:15"
                    textSize = 11f
                    setTextColor(UiKit.secondary(context))
                })
            }, LinearLayout.LayoutParams(dp(58), ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        val info = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        info.addView(TextView(this).apply {
            text = AppStrings.t(lang, "apPreviewSubject")
            textSize = 16f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(UiKit.onSurface(context))
        })
        val details = buildList {
            if (store.showRooms) add(AppStrings.t(lang, "apPreviewRoom"))
            if (store.showTeachers) add(AppStrings.t(lang, "apPreviewTeacher"))
        }
        if (details.isNotEmpty()) {
            info.addView(TextView(this).apply {
                text = details.joinToString(" · ")
                textSize = 12f
                setTextColor(UiKit.secondary(context))
            })
        }
        lesson.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        lesson.addView(MaterialSwitch(this).apply {
            isChecked = true
            isClickable = false
            isFocusable = false
            trackTintList = switchTrack(accent)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        })
        card.addView(lesson)
        if (prefs.showHints) {
            card.addView(TextView(this).apply {
                text = AppStrings.t(lang, "apPreviewHint")
                textSize = 12.5f
                setTextColor(UiKit.secondary(context))
            }, wrap(0).apply { topMargin = dp(8) })
        }
        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        actions.addView(TextView(this).apply {
            text = AppStrings.t(lang, "apPreviewButton")
            gravity = Gravity.CENTER
            textSize = 14f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Color.WHITE)
            background = UiStyle.roundedBox(context, accent, radiusDp = 12f)
            minHeight = dp(38)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(10) })
        actions.addView(TextView(this).apply {
            text = AppStrings.t(lang, "apPreviewChip")
            textSize = 13f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(accent)
            setPadding(dp(12), dp(7), dp(12), dp(7))
            background = UiStyle.roundedBox(context, UiStyle.withAlpha(accent, 38), radiusDp = 999f)
        })
        card.addView(actions, wrap(0).apply { topMargin = dp(10) })
        previewHost.addView(card, wrap(0))
    }

    // ---- Controls -----------------------------------------------------------------

    private fun section(icon: String, titleKey: String, hintKey: String) {
        val head = UiKit.sectionHeader(this, icon, AppStrings.t(lang, titleKey), accentColor())
        container.addView(head, wrap(dp(2)).apply { topMargin = if (container.childCount == 0) 0 else dp(20) })
        if (prefs.showHints) {
            container.addView(hint(AppStrings.t(lang, hintKey)).apply { setPadding(dp(38), 0, 0, dp(6)) })
        } else {
            container.addView(View(this), wrap(dp(6)))
        }
    }

    private fun hint(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = 12.5f
        setTextColor(UiKit.secondary(context))
    }

    private fun accentSwatches(): View {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val ringColor = UiKit.onSurface(this)
        AppearancePrefs.ACCENTS.forEach { (id, color) ->
            val selected = prefs.accent == id
            val swatch = TextView(this).apply {
                text = if (selected) "✓" else ""
                gravity = Gravity.CENTER
                textSize = 15f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Color.WHITE)
                background = UiStyle.roundedBox(
                    context, color, radiusDp = 999f,
                    strokeColor = if (selected) ringColor else null, strokeDp = 2.5f
                )
                contentDescription = AppStrings.t(lang, "apAccent_$id")
                UiStyle.pressable(this)
                setOnClickListener {
                    if (prefs.accent != id) {
                        prefs.accent = id
                        onLiveChange()
                    }
                }
            }
            val cell = LinearLayout(this).apply { gravity = Gravity.CENTER }
            cell.addView(swatch, LinearLayout.LayoutParams(dp(34), dp(34)))
            row.addView(cell, LinearLayout.LayoutParams(0, dp(40), 1f))
        }
        return row
    }

    private fun themeLabel(id: String): Pair<String, String> =
        THEME_ICONS.getValue(id) to AppStrings.t(lang, "apTheme_$id")

    private fun segmented(
        options: List<Pair<String, Pair<String, String>>>,
        selected: String,
        iconSizes: Map<String, Float> = emptyMap(),
        onSelect: (String) -> Unit
    ): View = UiKit.segmented(this, options, selected, accentColor(), iconSizes, onSelect)

    private fun toggle(parent: LinearLayout, labelKey: String, checked: Boolean, onChange: (Boolean) -> Unit) {
        if (parent.childCount > 0) {
            parent.addView(View(this).apply { setBackgroundColor(UiStyle.outlineColor(context)) },
                LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1))
        }
        parent.addView(MaterialSwitch(this).apply {
            text = AppStrings.t(lang, labelKey)
            textSize = 14f
            isChecked = checked
            setTextColor(UiKit.onSurface(context))
            trackTintList = switchTrack(accentColor())
            setPadding(0, dp(6), 0, dp(6))
            setOnCheckedChangeListener { _, value -> onChange(value) }
        }, wrap(0))
    }

    private fun switchTrack(accent: Int): ColorStateList = ColorStateList(
        arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
        intArrayOf(accent, ContextCompat.getColor(this, R.color.sp_switch_off))
    )

    private fun changeTheme(value: String) {
        val previousMode = prefs.nightMode()
        prefs.theme = value
        if (prefs.nightMode() != previousMode) {
            // AppCompat recreates every open screen with the new night mode.
            prefs.applyNightMode()
        } else {
            // dark <-> OLED share the night mode; only the overlay changes.
            recreate()
        }
    }

    private fun confirmReset() {
        AlertDialog.Builder(this)
            .setTitle(AppStrings.t(lang, "apReset"))
            .setMessage(AppStrings.t(lang, "apResetConfirm"))
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .setPositiveButton(AppStrings.t(lang, "apResetYes")) { _, _ ->
                val previousMode = prefs.nightMode()
                prefs.reset()
                store.showRooms = true
                store.showTeachers = false
                StudentPlannerWidgetProvider.requestUpdate(this)
                if (prefs.nightMode() != previousMode) prefs.applyNightMode() else recreate()
            }
            .show()
    }

    private fun wrap(bottomMargin: Int): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            this.bottomMargin = bottomMargin
        }

    private fun dp(value: Int): Int = UiStyle.dp(this, value.toFloat())

    companion object {
        private val THEME_ICONS = mapOf("auto" to "📱", "light" to "☀️", "dark" to "🌙", "oled" to "⚫")
        private val CARD_ICONS = mapOf("outline" to "▢", "shadow" to "◼", "flat" to "▭")
        private val RADIUS_ICONS = mapOf("8" to "◻", "12" to "▢", "16" to "▢", "22" to "◯")
        private val DENSITY_ICONS = mapOf("compact" to "▤", "normal" to "☰", "spacious" to "≡")
    }
}

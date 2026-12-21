package com.studentplanner.widget

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Rect
import android.os.Build
import android.provider.Settings
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.widget.Toast
import android.os.SystemClock
import android.text.InputFilter
import android.text.InputType
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.widget.NestedScrollView
import androidx.core.graphics.ColorUtils
import androidx.fragment.app.Fragment
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import com.google.android.material.datepicker.MaterialDatePicker
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.textfield.TextInputEditText
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.time.temporal.ChronoUnit
import java.util.Locale

class DesignFragment : Fragment(), Refreshable {

    private companion object {
        const val VERSION_TAPS = 5
        const val VACATION_PICKER = "vacation_range"
        const val VERSION_TAP_WINDOW_MS = 600L
    }

    private var root: LinearLayout? = null
    private var themesList: RecyclerView? = null
    private var preview: TextView? = null
    private var title: TextView? = null
    private var updateCard: UpdateCard? = null

    /** Continues after the user returns from the "install unknown apps" screen. */
    private var afterInstallPermission: (() -> Unit)? = null

    /** Android 13+: reminders need the notification permission. */
    private val notificationPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val context = context ?: return@registerForActivityResult
        if (granted) Reminders.reschedule(context, showDue = false) else showNotificationsOff()
    }

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
        inflater.inflate(R.layout.fragment_design, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        root = view.findViewById(R.id.design_container)
        themesList = view.findViewById(R.id.themes_list)
        title = view.findViewById(R.id.design_title)
        themesList?.layoutManager = GridLayoutManager(requireContext(), 2)
        view.findViewById<MaterialButton>(R.id.btn_pin_widget).setOnClickListener {
            (activity as? MainActivity)?.pinWidgetToHomeScreen()
        }
        view.findViewById<MaterialButton>(R.id.btn_import_file).setOnClickListener {
            (activity as? MainActivity)?.importFromFile()
        }
        view.findViewById<MaterialButton>(R.id.btn_import_clipboard).setOnClickListener {
            (activity as? MainActivity)?.importFromClipboard()
        }
        view.findViewById<MaterialButton>(R.id.btn_share_preset).setOnClickListener {
            (activity as? MainActivity)?.sharePreset()
        }
        view.findViewById<MaterialButton>(R.id.btn_load_demo).setOnClickListener {
            (activity as? MainActivity)?.loadDemoSchedule()
        }
        refresh()
        // A range picker that was open before the screen was rotated comes back without its listener.
        @Suppress("UNCHECKED_CAST")
        (childFragmentManager.findFragmentByTag(VACATION_PICKER) as? MaterialDatePicker<androidx.core.util.Pair<Long, Long>>)
            ?.addOnPositiveButtonClickListener(::onVacationRangePicked)
        viewLifecycleOwner.lifecycleScope.launch {
            viewLifecycleOwner.repeatOnLifecycle(Lifecycle.State.STARTED) {
                AppUpdater.state.collect { state ->
                    updateCard?.render(state)
                    openInstallerIfReady()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        val next = afterInstallPermission
        afterInstallPermission = null
        if (next != null && AppUpdater.canInstall(requireContext())) next()
        openInstallerIfReady()
        handleUpdateTap()
    }

    /** From the update banner or the update notice: shows the card and takes the next step. */
    fun handleUpdateTap() {
        if (!isResumed) return
        if ((activity as? MainActivity)?.takeUpdateTap() != true) return
        scrollToUpdateCard()
        val app = requireContext().applicationContext
        when (val state = AppUpdater.state.value) {
            is UpdateState.Available -> withInstallPermission { AppUpdater.download(app, state.release) }
            is UpdateState.ReadyToInstall -> withInstallPermission { context?.let(AppUpdater::install) }
            else -> Unit
        }
    }

    private fun scrollToUpdateCard() {
        val scroll = view as? NestedScrollView ?: return
        val card = updateCard ?: return
        scroll.post {
            val rect = Rect()
            card.getDrawingRect(rect)
            scroll.offsetDescendantRectToMyCoords(card, rect)
            scroll.smoothScrollTo(0, rect.top)
        }
    }

    // ------------------------------------------------------------------
    // Reminders
    // ------------------------------------------------------------------

    private fun remindersBlock(container: LinearLayout, lang: String) {
        val context = requireContext()
        val settings = Reminders.settings(context)
        section(container, ExtraStrings.t(lang, "remTitle"))
        container.addView(hint(ExtraStrings.t(lang, "remLead")))
        spinnerRow(
            container,
            ExtraStrings.t(lang, "remLessons"),
            ReminderSettings.LESSON_OPTIONS.map { minutes ->
                minutes.toString() to
                    if (minutes == 0) ExtraStrings.t(lang, "remOff") else ExtraStrings.t(lang, "remMinutes", minutes)
            },
            settings.lessonMinutes.toString()
        ) { value ->
            changeReminders { it.copy(lessonMinutes = value.toIntOrNull() ?: 0) }
        }
        switchRow(container, ExtraStrings.t(lang, "remTasks"), settings.tasks) { on ->
            changeReminders { it.copy(tasks = on) }
        }
        container.addView(hint(ExtraStrings.t(lang, "remTasksHint")))
        switchRow(container, ExtraStrings.t(lang, "remExams"), settings.exams) { on ->
            changeReminders { it.copy(exams = on) }
        }
        container.addView(hint(ExtraStrings.t(lang, "remExamsHint")))
    }

    private fun changeReminders(change: (ReminderSettings) -> ReminderSettings) {
        val context = context ?: return
        val previous = Reminders.settings(context)
        val next = change(previous).let { ReminderSettings.of(it.lessonMinutes, it.tasks, it.exams) }
        if (next == previous) return
        Reminders.save(context, next)
        if (!next.enabled || Reminders.canNotify(context)) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            showNotificationsOff()
        }
    }

    /** Notifications were refused or turned off: explains where to turn them on. */
    private fun showNotificationsOff() {
        val context = context ?: return
        val lang = (activity as? MainActivity)?.store?.language
        AlertDialog.Builder(context)
            .setTitle(ExtraStrings.t(lang, "remTitle"))
            .setMessage(ExtraStrings.t(lang, "remDenied"))
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .setPositiveButton(ExtraStrings.t(lang, "remOpenSettings")) { _, _ ->
                runCatching {
                    startActivity(
                        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                    )
                }
            }
            .show()
    }

    // ------------------------------------------------------------------
    // Grading scale
    // ------------------------------------------------------------------

    private fun changeGradeScale(store: ConfigStore, scale: Int) {
        val from = store.gradeScale
        val to = GradeScale.of(scale)
        if (from == to) return
        val apply = { convert: Boolean ->
            if (convert) convertGrades(store, from, to)
            store.gradeScale = to
            store.gpaTarget = if (convert) GradeScale.convert(store.gpaTarget, from, to) else store.gpaTarget
            onSettingChanged(store, true)
        }
        val graded = store.gpaTarget > 0 || store.getSubjectExtras().values.any { it.grades.isNotEmpty() } ||
            ScheduleEngine.examEntries(store).any { it.grade != null }
        if (!graded) {
            apply(false)
            return
        }
        val lang = store.language
        AlertDialog.Builder(requireContext())
            .setTitle(ExtraStrings.t(lang, "gradeScale"))
            .setMessage(ExtraStrings.t(lang, "gradeScaleConvert"))
            .setPositiveButton(ExtraStrings.t(lang, "gradeScaleConvertYes")) { _, _ -> apply(true) }
            .setNegativeButton(ExtraStrings.t(lang, "gradeScaleConvertNo")) { _, _ -> apply(false) }
            .setOnCancelListener { refresh() }
            .show()
    }

    /** Moves every stored grade to the new scale in proportion. */
    private fun convertGrades(store: ConfigStore, from: Int, to: Int) {
        val extras = store.getSubjectExtras()
        extras.values.forEach { extra ->
            extra.grades = extra.grades.map { GradeScale.convert(it, from, to) }.toMutableList()
        }
        store.saveSubjectExtras(extras)
        val config = store.rawConfig ?: return
        config.get("exams")?.takeIf { it.isJsonArray }?.asJsonArray?.forEach { element ->
            if (!element.isJsonObject) return@forEach
            val exam = element.asJsonObject
            val grade = exam.get("grade")?.takeIf { it.isJsonPrimitive }?.asString?.replace(",", ".")?.toDoubleOrNull()
                ?: return@forEach
            exam.addProperty("grade", GradeScale.convert(grade, from, to).toString())
        }
        store.rawConfig = config
    }

    override fun onDestroyView() {
        updateCard = null
        themesList = null
        preview = null
        title = null
        super.onDestroyView()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val store = activity.store
        val lang = store.language
        title?.text = AppStrings.t(lang, "tabDesign")
        localizeStaticTexts(lang)
        val palette = ThemePalettes.withAccent(ThemePalettes.byId(store.themeId, tweaks = store.styleTweaksJson), store.accent)
        view?.findViewById<TextView>(R.id.preview_group)?.apply {
            text = store.profileString("group", "Student Planner")
            setTextColor(Color.parseColor(palette.primaryText))
        }
        view?.findViewById<TextView>(R.id.preview_badge)?.setTextColor(Color.parseColor(palette.accent))
        view?.findViewById<TextView>(R.id.preview_subject)?.setTextColor(Color.parseColor(palette.primaryText))
        view?.findViewById<TextView>(R.id.preview_next)?.setTextColor(Color.parseColor(palette.secondaryText))
        view?.findViewById<LinearLayout>(R.id.preview_hero)?.background =
            WidgetBackground.cardDrawable(palette.card, WidgetBackground.radiusDp(store.cardRadius))
        view?.findViewById<LinearLayout>(R.id.widget_preview_card)?.background =
            WidgetBackground.cardDrawable(palette.background, WidgetBackground.radiusDp(store.cardRadius))
        listOf(R.id.preview_kpi_1, R.id.preview_kpi_2, R.id.preview_kpi_3).forEach { id ->
            view?.findViewById<TextView>(id)?.apply {
                background = WidgetBackground.cardDrawable(palette.card, dp(10).toFloat())
                setTextColor(Color.parseColor(palette.primaryText))
            }
        }
        view?.findViewById<TextView>(R.id.import_status)?.text =
            if (store.rawConfig == null) AppStrings.t(lang, "noConfig") else ExtraStrings.t(lang, "configActive")
        renderThemes(store)
        buildSettings(store, lang)
    }

    /** Texts the layout only holds in Ukrainian: set here so every language gets them. */
    private fun localizeStaticTexts(lang: String) {
        val root = view ?: return
        fun set(id: Int, text: String) {
            root.findViewById<TextView>(id)?.text = text
        }
        set(R.id.design_subtitle, ExtraStrings.t(lang, "designSubtitle"))
        set(R.id.preview_badge, ExtraStrings.t(lang, "designPreviewBadge"))
        set(R.id.preview_subject, ExtraStrings.t(lang, "designPreviewSubject"))
        set(R.id.preview_next, ExtraStrings.t(lang, "designPreviewNext"))
        set(R.id.preview_kpi_1, "2\n" + AppStrings.t(lang, "statTasks"))
        set(R.id.preview_kpi_2, "1\n" + AppStrings.t(lang, "statExams"))
        set(R.id.preview_kpi_3, "5\n" + ExtraStrings.t(lang, "designPreviewLessons"))
        set(R.id.btn_pin_widget, ExtraStrings.t(lang, "designPinWidget"))
        set(R.id.design_theme_title, ExtraStrings.t(lang, "designThemeTitle"))
        set(R.id.design_blocks_title, AppStrings.t(lang, "layoutBlocks"))
        set(R.id.design_import_title, ExtraStrings.t(lang, "designImportTitle"))
        set(R.id.btn_import_file, ExtraStrings.t(lang, "designImportFile"))
        set(R.id.btn_import_clipboard, ExtraStrings.t(lang, "designImportClipboard"))
        set(R.id.btn_share_preset, ExtraStrings.t(lang, "designSharePreset"))
        set(R.id.btn_load_demo, ExtraStrings.t(lang, "designLoadDemo"))
    }

    // ------------------------------------------------------------------
    // Theme grid
    // ------------------------------------------------------------------

    /** One line of the theme grid: a group title over both columns, or a theme. */
    private sealed class ThemeItem {
        data class Header(val text: String) : ThemeItem()
        data class Theme(val palette: ThemePalette) : ThemeItem()
        /** One car of the "Cars / Blueprints" collection: the car style with this car. */
        data class Car(val preset: ThemeEngine.BgPreset, val theme: ThemeEngine.Theme) : ThemeItem()
    }

    /**
     * The new catalog styles first, then the classic ones, two per row. A catalog
     * card shows a small picture drawn by the same code as the widget.
     */
    private fun renderThemes(store: ConfigStore) {
        val current = store.themeId
        val lang = store.language
        val pack = ThemePack.get()
        val items = mutableListOf<ThemeItem>()
        val catalog = ThemePalettes.catalog().filter { it.catalog?.category != "auto" }
        val tweaks = store.styleTweaks
        val autoTheme = ThemeEngine.themeIdsOf(pack, "auto").firstOrNull()
        val cars = if (autoTheme != null) ThemeEngine.bgPresets(pack) else emptyList()
        if (catalog.isNotEmpty()) {
            items.add(ThemeItem.Header(ThemeEngine.text(pack, lang, "menu_new")))
            catalog.forEach { items.add(ThemeItem.Theme(it)) }
            // The third group: the cars, two per row, each with its own colour.
            if (cars.isNotEmpty()) {
                items.add(ThemeItem.Header(ThemeEngine.text(pack, lang, "menu_auto")))
                cars.forEach { preset ->
                    ThemePack.resolve(autoTheme!!, tweaks.copy(bgPreset = preset.id, accent = "theme").toJson())
                        ?.let { items.add(ThemeItem.Car(preset, it)) }
                }
            }
            items.add(ThemeItem.Header(ThemeEngine.text(pack, lang, "menu_classic")))
        }
        ThemePalettes.ALL.forEach { items.add(ThemeItem.Theme(it)) }
        (themesList?.layoutManager as? GridLayoutManager)?.spanSizeLookup = object : GridLayoutManager.SpanSizeLookup() {
            override fun getSpanSize(position: Int): Int = if (items.getOrNull(position) is ThemeItem.Header) 2 else 1
        }
        themesList?.adapter = object : RecyclerView.Adapter<RecyclerView.ViewHolder>() {
            override fun getItemViewType(position: Int): Int = if (items[position] is ThemeItem.Header) 0 else 1

            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): RecyclerView.ViewHolder {
                if (viewType == 0) {
                    val header = TextView(parent.context).apply {
                        textSize = 13f
                        setTypeface(typeface, Typeface.BOLD)
                        setTextColor(UiKit.onSurface(parent.context))
                        setPadding(dp(4), dp(12), dp(4), dp(4))
                    }
                    return object : RecyclerView.ViewHolder(header) {}
                }
                val card = MaterialCardView(parent.context).apply {
                    layoutParams = ViewGroup.MarginLayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).also { it.setMargins(dp(4), dp(4), dp(4), dp(4)) }
                    radius = dp(14).toFloat()
                    cardElevation = 0f
                    setContentPadding(dp(12), dp(12), dp(12), dp(12))
                }
                val box = LinearLayout(parent.context).apply { orientation = LinearLayout.VERTICAL }
                val picture = android.widget.ImageView(parent.context).apply {
                    adjustViewBounds = true
                    scaleType = android.widget.ImageView.ScaleType.FIT_CENTER
                }
                val name = TextView(parent.context).apply {
                    textSize = 12f
                    setTypeface(typeface, Typeface.BOLD)
                }
                val dots = TextView(parent.context).apply {
                    textSize = 14f
                    letterSpacing = 0.1f
                }
                box.addView(picture, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
                box.addView(name)
                box.addView(dots)
                card.addView(box)
                return ThemeVH(card, name, dots, picture)
            }

            override fun getItemCount() = items.size

            override fun onBindViewHolder(holder: RecyclerView.ViewHolder, position: Int) {
                val item = items[position]
                if (item is ThemeItem.Header) {
                    (holder.itemView as TextView).text = item.text
                    return
                }
                if (item is ThemeItem.Car) {
                    val vh = holder as ThemeVH
                    vh.card.setContentPadding(0, 0, 0, 0)
                    vh.card.setCardBackgroundColor(Color.TRANSPARENT)
                    vh.picture.visibility = View.VISIBLE
                    vh.picture.setImageBitmap(catalogPreview(item.theme, lang, item.preset))
                    vh.picture.contentDescription = item.preset.name
                    vh.name.visibility = View.GONE
                    vh.dots.visibility = View.GONE
                    val selected = current == item.theme.id && store.styleTweaks.bgPreset == item.preset.id
                    vh.card.strokeWidth = if (selected) dp(3) else dp(1)
                    vh.card.strokeColor = if (selected) Color.parseColor(item.preset.accent) else Color.parseColor("#2A303C")
                    vh.card.setOnClickListener {
                        // Only the look changes: the car and its colour; the timetable stays.
                        store.themeId = item.theme.id
                        store.styleTweaks = store.styleTweaks.copy(bgPreset = item.preset.id)
                        StyleSync.markLocalEdit(requireContext())
                        onSettingChanged(store, rebuild = true)
                    }
                    return
                }
                val palette = (item as ThemeItem.Theme).palette
                val vh = holder as ThemeVH
                val theme = palette.catalog
                if (theme != null) {
                    // The picture fills the card: no extra padding, no dots.
                    vh.card.setContentPadding(0, 0, 0, 0)
                    vh.card.setCardBackgroundColor(Color.TRANSPARENT)
                    vh.picture.visibility = View.VISIBLE
                    vh.picture.setImageBitmap(catalogPreview(theme, lang))
                    vh.picture.contentDescription = theme.name(lang)
                    vh.name.visibility = View.GONE
                    vh.dots.visibility = View.GONE
                } else {
                    vh.card.setContentPadding(dp(12), dp(12), dp(12), dp(12))
                    vh.picture.visibility = View.GONE
                    vh.picture.setImageDrawable(null)
                    vh.name.visibility = View.VISIBLE
                    vh.dots.visibility = View.VISIBLE
                    val textColor = if (ThemePalettes.isDark(palette.background)) Color.WHITE else Color.parseColor("#111214")
                    vh.name.text = palette.name
                    vh.name.setTextColor(textColor)
                    vh.dots.text = "● ● ●"
                    vh.dots.setTextColor(Color.parseColor(palette.accent))
                    vh.card.setCardBackgroundColor(Color.parseColor(palette.background))
                }
                val selected = palette.id == current
                vh.card.strokeWidth = if (selected) dp(3) else dp(1)
                vh.card.strokeColor = if (selected) Color.parseColor(palette.accent) else Color.parseColor(palette.border)
                vh.card.setOnClickListener {
                    store.themeId = palette.id
                    StyleSync.markLocalEdit(requireContext())
                    onSettingChanged(store, rebuild = true)
                }
            }
        }
    }

    /** A medium-size picture of a catalog style with its emoji and name, drawn like the widget. */
    private fun catalogPreview(theme: ThemeEngine.Theme, lang: String, car: ThemeEngine.BgPreset? = null): android.graphics.Bitmap {
        val w = 160.0
        val h = 74.0
        val scale = resources.displayMetrics.density
        val bitmap = android.graphics.Bitmap.createBitmap((w * scale).toInt(), (h * scale).toInt(), android.graphics.Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(bitmap)
        canvas.scale(scale, scale)
        val clip = android.graphics.Path().apply {
            addRoundRect(android.graphics.RectF(0f, 0f, w.toFloat(), h.toFloat()), 14f, 14f, android.graphics.Path.Direction.CW)
        }
        canvas.clipPath(clip)
        val pack = ThemePack.get()
        // A car card shows its car, cropped like the 4x2 widget.
        val photo = car?.let { BgPresetImages.load(requireContext(), it, (w * scale * 1.2).toInt()) }
        CatalogWidget.drawOps(canvas, ThemeEngine.surfaceOps(pack, theme, w, h, photo != null, "medium"), scale, photo, w, h)
        canvas.save()
        canvas.translate(92f, 12f)
        CatalogWidget.drawOps(canvas, ThemeEngine.cardOps(theme, 56.0, 50.0, "inner"), scale)
        canvas.restore()
        val paint = android.text.TextPaint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        fun tc(value: ThemeEngine.TColor): Int {
            val rgb = Color.parseColor(value.c)
            return Color.argb((value.a * 255).toInt(), Color.red(rgb), Color.green(rgb), Color.blue(rgb))
        }
        paint.textSize = 18f
        canvas.drawText(car?.emoji ?: theme.emoji, 12f, 32f, paint)
        paint.typeface = CatalogWidget.typeface(theme, "title")
        paint.textSize = 10.5f
        paint.color = tc(theme.color("textPrimary"))
        val name = android.text.TextUtils.ellipsize(car?.name ?: theme.name(lang), paint, 76f, android.text.TextUtils.TruncateAt.END)
        canvas.drawText(name.toString(), 12f, 52f, paint)
        paint.typeface = CatalogWidget.typeface(theme, "time")
        paint.textSize = 9f
        paint.color = tc(theme.color("time"))
        canvas.drawText("08:30", 12f, 64f, paint)
        CatalogWidget.drawOps(
            canvas,
            ThemeEngine.dotsOps(theme, listOf("done", "active", "todo", "todo"), 4.0, 3.0).map { it.copy(x = it.x + 100, y = 30.0) },
            scale
        )
        return bitmap
    }

    class ThemeVH(
        val card: MaterialCardView,
        val name: TextView,
        val dots: TextView,
        val picture: android.widget.ImageView
    ) : RecyclerView.ViewHolder(card)

    /** Accent, glass, frame, compact mode and texture on top of a catalog style. */
    private fun styleTweaksBlock(store: ConfigStore, container: LinearLayout, lang: String) {
        if (!ThemePack.isCatalog(store.themeId)) return
        val pack = ThemePack.get()
        fun t(key: String) = ThemeEngine.text(pack, lang, key)
        val tweaks = store.styleTweaks
        val car = ThemePack.resolve(store.themeId, tweaks.toJson())?.bgPreset
        fun save(value: ThemeEngine.Tweaks) {
            store.styleTweaks = value
            StyleSync.markLocalEdit(requireContext())
            onSettingChanged(store, rebuild = true)
        }
        section(container, t("tweaks"))
        if (car != null) {
            // Low / medium / high: how dark the layer over the drawing lines is.
            container.addView(hint(t("tw_dim")))
            container.addView(chipRow(
                listOf("low", "medium", "high").map { it to t("dim_$it") },
                tweaks.bgDim
            ) { value -> save(store.styleTweaks.copy(bgDim = value)) })
        }
        container.addView(hint(t("tw_layout")))
        container.addView(chipRow(
            listOf("card", "full").map { it to t("layout_$it") },
            tweaks.layout
        ) { value -> save(store.styleTweaks.copy(layout = value)) })
        container.addView(hint(t("tw_accent")))
        container.addView(chipRow(
            listOf("theme" to t(if (car != null) "tw_accent_car" else "tw_accent_theme")) +
                ThemeEngine.accents(pack).keys.map { it to t("accent_$it") },
            tweaks.accent
        ) { value -> save(tweaks.copy(accent = value)) })
        container.addView(hint(t("tw_glass")))
        container.addView(chipRow(
            listOf("soft", "normal", "strong").map { it to t("glass_$it") },
            tweaks.glass
        ) { value -> save(tweaks.copy(glass = value)) })
        container.addView(hint(t("tw_frame")))
        container.addView(chipRow(
            listOf("theme", "hairline", "none").map { it to t("frame_$it") },
            tweaks.frame
        ) { value -> save(tweaks.copy(frame = value)) })
        switchRow(container, t("tw_compact"), tweaks.compact) { value -> save(store.styleTweaks.copy(compact = value)) }
        switchRow(container, t("tw_texture"), tweaks.texture) { value -> save(store.styleTweaks.copy(texture = value)) }
    }

    // ------------------------------------------------------------------
    // Settings UI
    // ------------------------------------------------------------------

    private fun buildSettings(store: ConfigStore, lang: String) {
        val container = root ?: return
        container.removeAllViews()

        appearanceEntry(container, lang)

        section(container, AppStrings.t(lang, "appStyle"))
        container.addView(chipRow(
            listOf(
                "apple" to AppStrings.t(lang, "styleApple"),
                "classic" to AppStrings.t(lang, "styleClassic")
            ),
            store.appStyle
        ) { value ->
            store.appStyle = value
            (activity as? MainActivity)?.recreate()
        })
        container.addView(hint(AppStrings.t(lang, "appStyleHint")))

        styleTweaksBlock(store, container, lang)

        section(container, AppStrings.t(lang, "widgetPreview"))
        preview = TextView(requireContext()).apply {
            setPadding(dp(14), dp(14), dp(14), dp(14))
            textSize = 12f
        }
        container.addView(preview, matchWrap(dp(4)))
        updatePreview(store, lang)

        section(container, AppStrings.t(lang, "widgetSize"))
        container.addView(chipRow(
            sizes(lang),
            store.widgetSizePreset
        ) { value ->
            store.widgetSizePreset = value
            onSettingChanged(store, rebuild = true)
        })
        section(container, AppStrings.t(lang, "lessonsToShow"))
        container.addView(chipRow(
            listOf(
                "-1" to AppStrings.t(lang, "sizeAuto"),
                "1" to AppStrings.t(lang, "lesson1"),
                "2" to AppStrings.t(lang, "lesson2"),
                "0" to AppStrings.t(lang, "lessonAll")
            ),
            store.lessonsPerDay.toString()
        ) { value ->
            store.lessonsPerDay = value.toInt()
            onSettingChanged(store, rebuild = true)
        })
        container.addView(hint(AppStrings.t(lang, "sizeHint")))

        section(container, AppStrings.t(lang, "accent"))
        container.addView(chipRow(
            ThemePalettes.ACCENTS.keys.map { id ->
                id to AppStrings.t(lang, "accent" + id.replaceFirstChar { it.uppercase() })
            },
            store.accent
        ) { value ->
            store.accent = value
            onSettingChanged(store, rebuild = true)
        })

        section(container, AppStrings.t(lang, "background"))
        container.addView(chipRow(
            listOf("clean" to AppStrings.t(lang, "bgClean"), "glow" to AppStrings.t(lang, "bgGlow")),
            store.bgStyle
        ) { value ->
            store.bgStyle = value
            onSettingChanged(store, rebuild = true)
        })

        section(container, AppStrings.t(lang, "backgroundPhoto"))
        val photoActions = LinearLayout(requireContext()).apply { orientation = LinearLayout.HORIZONTAL }
        photoActions.addView(MaterialButton(requireContext()).apply {
            text = AppStrings.t(lang, "choosePhoto")
            setOnClickListener { (activity as? MainActivity)?.chooseBackgroundPhoto() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })
        photoActions.addView(MaterialButton(requireContext(), null,
            com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
            text = AppStrings.t(lang, "clearPhoto")
            isEnabled = store.backgroundImageUri.isNotBlank()
            setOnClickListener { (activity as? MainActivity)?.clearBackgroundPhoto() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        container.addView(photoActions, matchWrap(dp(4)))

        section(container, AppStrings.t(lang, "cornerRadius"))
        container.addView(chipRow(
            listOf(
                "sharp" to AppStrings.t(lang, "radiusSharp"),
                "rounded" to AppStrings.t(lang, "radiusRounded"),
                "pill" to AppStrings.t(lang, "radiusPill")
            ),
            store.cardRadius
        ) { value ->
            store.cardRadius = value
            onSettingChanged(store, rebuild = true)
        })

        section(container, AppStrings.t(lang, "heroMode"))
        spinnerRow(container, AppStrings.t(lang, "heroMode"), listOf(
            "ring" to AppStrings.t(lang, "heroRing"),
            "compact" to AppStrings.t(lang, "heroCompact"),
            "minimal_text" to AppStrings.t(lang, "heroMinimal"),
            "hidden" to AppStrings.t(lang, "heroHidden")
        ), store.heroMode) { value ->
            store.heroMode = value
            onSettingChanged(store, rebuild = false)
        }

        switchRow(container, AppStrings.t(lang, "showStatsRow"), store.showStatsRow) { value ->
            store.showStatsRow = value
            onSettingChanged(store, rebuild = false)
        }

        val tileOptions = listOf(
            "tasks" to AppStrings.t(lang, "statTasks"),
            "exams" to AppStrings.t(lang, "statExams"),
            "load" to AppStrings.t(lang, "statLoad"),
            "streak" to AppStrings.t(lang, "statStreak"),
            "lessons_left" to AppStrings.t(lang, "statLessonsLeft"),
            "gpa" to AppStrings.t(lang, "statGpa"),
            "attendance" to AppStrings.t(lang, "statAttendance")
        )
        listOf(
            0 to AppStrings.t(lang, "tile1"),
            1 to AppStrings.t(lang, "tile2"),
            2 to AppStrings.t(lang, "tile3")
        ).forEach { (index, label) ->
            spinnerRow(container, label, tileOptions, store.statTiles.getOrElse(index) { "tasks" }) { value ->
                val tiles = store.statTiles.toMutableList()
                while (tiles.size < 3) tiles.add("tasks")
                tiles[index] = value
                store.statTiles = tiles
                onSettingChanged(store, rebuild = false)
            }
        }

        section(container, AppStrings.t(lang, "layoutBlocks"))
        row(container, AppStrings.t(lang, "layoutBlocks"), blockSummary(store, lang)) {
            manageBlocks(store, lang)
        }

        switchRow(container, AppStrings.t(lang, "showBreaks"), store.showBreaks) {
            store.showBreaks = it; onSettingChanged(store, false)
        }
        switchRow(container, AppStrings.t(lang, "showRooms"), store.showRooms) {
            store.showRooms = it; onSettingChanged(store, false)
        }
        switchRow(container, AppStrings.t(lang, "showTeachers"), store.showTeachers) {
            store.showTeachers = it; onSettingChanged(store, false)
        }
        switchRow(container, AppStrings.t(lang, "showFooter"), store.showFooter) {
            store.showFooter = it; onSettingChanged(store, false)
        }

        section(container, AppStrings.t(lang, "nightMode"))
        spinnerRow(container, AppStrings.t(lang, "nightMode"), listOf(
            "after_classes" to AppStrings.t(lang, "nightAfterClasses"),
            "fixed_hour" to AppStrings.t(lang, "nightFixed")
        ), store.nightModeTrigger) { value ->
            store.nightModeTrigger = value
            onSettingChanged(store, false)
        }
        numberRow(container, AppStrings.t(lang, "nightStart"), store.nightStartHour.toString()) { value ->
            store.nightStartHour = value
            onSettingChanged(store, false)
        }
        numberRow(container, AppStrings.t(lang, "morningEnd"), store.morningEndHour.toString()) { value ->
            store.morningEndHour = value
            onSettingChanged(store, false)
        }

        section(container, AppStrings.t(lang, "profile"))
        editRow(container, AppStrings.t(lang, "profileName"), store.profileString("name")) {
            editText(store, "name", AppStrings.t(lang, "profileName"), store.profileString("name"))
        }
        editRow(container, AppStrings.t(lang, "profileGroup"), store.profileString("group")) {
            editText(store, "group", AppStrings.t(lang, "profileGroup"), store.profileString("group"))
        }
        editRow(container, AppStrings.t(lang, "profileSchool"),
            store.profileString("institution").ifBlank { store.profileString("course") }) {
            editText(
                store, "institution", AppStrings.t(lang, "profileSchool"),
                store.profileString("institution").ifBlank { store.profileString("course") }
            )
        }
        editRow(container, AppStrings.t(lang, "profileDefaultRoom"), store.profileString("defaultRoom")) {
            editText(store, "defaultRoom", AppStrings.t(lang, "profileDefaultRoom"), store.profileString("defaultRoom"))
        }

        schoolYearBlock(store, container, lang)
        remindersBlock(container, lang)

        section(container, AppStrings.t(lang, "goals"))
        numberRow(container, AppStrings.t(lang, "weeklyTaskGoal"), store.weeklyTaskGoal.toString()) {
            store.weeklyTaskGoal = it; onSettingChanged(store, false)
        }
        numberRow(container, AppStrings.t(lang, "weeklyStudyGoal"), store.weeklyStudyGoalHours.toString()) {
            store.weeklyStudyGoalHours = it; onSettingChanged(store, false)
        }
        spinnerRow(
            container,
            ExtraStrings.t(lang, "gradeScale"),
            GradeScale.SCALES.map { it.toString() to GradeScale.label(it) },
            store.gradeScale.toString()
        ) { value -> changeGradeScale(store, value.toIntOrNull() ?: GradeScale.DEFAULT) }
        decimalRow(container, AppStrings.t(lang, "gpaTarget"),
            if (store.gpaTarget > 0) "%.2f".format(store.gpaTarget) else "") {
            store.gpaTarget = it; onSettingChanged(store, false)
        }
        numberRow(container, AppStrings.t(lang, "attendanceLimit"), store.attendanceLimit.toString()) {
            store.attendanceLimit = it; onSettingChanged(store, false)
        }

        section(container, AppStrings.t(lang, "language"))
        spinnerRow(container, AppStrings.t(lang, "language"), listOf(
            "uk" to AppStrings.t(lang, "langUk"),
            "ru" to AppStrings.t(lang, "langRu"),
            "en" to AppStrings.t(lang, "langEn"),
            "es" to AppStrings.t(lang, "langEs")
        ), store.language) { value ->
            store.language = value
            (activity as? MainActivity)?.onLanguageChanged()
        }

        switchRow(container, AppStrings.t(lang, "use12h"), store.use12Hour) {
            store.use12Hour = it; onSettingChanged(store, false)
        }
        switchRow(container, AppStrings.t(lang, "showBattery"), store.showBattery) {
            store.showBattery = it; onSettingChanged(store, false)
        }

        section(container, AppStrings.t(lang, "debugState"))
        spinnerRow(container, AppStrings.t(lang, "debugState"), listOf(
            "" to AppStrings.t(lang, "debugOff"),
            "in_lesson" to AppStrings.t(lang, "debugInLesson"),
            "big_break" to AppStrings.t(lang, "debugBreak"),
            "weekend_recap" to AppStrings.t(lang, "debugWeekend"),
            "exam_tomorrow" to AppStrings.t(lang, "debugExam")
        ), store.debugState) { value ->
            store.debugState = value
            onSettingChanged(store, false)
        }

        section(container, AppStrings.t(lang, "importSection"))
        val actions = LinearLayout(requireContext()).apply { orientation = LinearLayout.HORIZONTAL }
        actions.addView(MaterialButton(requireContext()).apply {
            text = AppStrings.t(lang, "importClipboard")
            setOnClickListener { (activity as? MainActivity)?.importFromClipboard() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })
        actions.addView(MaterialButton(requireContext(), null,
            com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
            text = AppStrings.t(lang, "importFile")
            setOnClickListener { (activity as? MainActivity)?.importFromFile() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        container.addView(actions)
        val exportActions = LinearLayout(requireContext()).apply { orientation = LinearLayout.HORIZONTAL }
        exportActions.addView(MaterialButton(requireContext(), null,
            com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
            text = AppStrings.t(lang, "exportConfig")
            setOnClickListener { (activity as? MainActivity)?.exportConfig() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(8) })
        exportActions.addView(MaterialButton(requireContext(), null,
            com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
            text = AppStrings.t(lang, "sharePreset")
            setOnClickListener { (activity as? MainActivity)?.sharePreset() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        container.addView(exportActions, matchWrap(dp(8)))
        container.addView(hint(
            if (store.rawConfig != null) AppStrings.t(lang, "loaded") else AppStrings.t(lang, "noData")))
        container.addView(updateBlock(lang), matchWrap(0))
    }

    // ------------------------------------------------------------------
    // School year: the current Week 1 / Week 2 and holidays
    // ------------------------------------------------------------------

    private fun schoolYearBlock(store: ConfigStore, container: LinearLayout, lang: String) {
        if (store.rawConfig == null) return
        section(container, ExtraStrings.t(lang, "schoolYearSection"))
        if (store.alternatingWeeks) {
            spinnerRow(
                container,
                ExtraStrings.t(lang, "currentWeekRow"),
                listOf(1, 2).map { it.toString() to ExtraStrings.t(lang, "weekNumber", it) },
                store.currentWeekNumber().toString()
            ) { value ->
                store.setCurrentWeek(LocalDate.now(), value.toIntOrNull() ?: 1)
                onSettingChanged(store, false)
            }
            container.addView(hint(ExtraStrings.t(lang, "currentWeekHint")))
        }
        val vacations = store.vacations()
        row(
            container,
            ExtraStrings.t(lang, "vacationsRow"),
            if (vacations.isEmpty()) ExtraStrings.t(lang, "vacationsNone") else vacations.size.toString()
        ) { showVacations(store, lang) }
        container.addView(hint(ExtraStrings.t(lang, "vacationsHint")))
    }

    private fun vacationDates(lang: String, from: LocalDate, to: LocalDate): String =
        "${AppStrings.shortDate(lang, from)} – ${AppStrings.shortDate(lang, to)} · " +
            CountText.days(lang, (ChronoUnit.DAYS.between(from, to) + 1).toInt())

    private fun showVacations(store: ConfigStore, lang: String) {
        if (!isAdded) return
        val vacations = store.vacations()
        val builder = AlertDialog.Builder(requireContext())
            .setTitle(ExtraStrings.t(lang, "vacationsRow"))
            .setPositiveButton(ExtraStrings.t(lang, "vacationAdd")) { _, _ -> addVacation(store, lang) }
            .setNegativeButton(AppStrings.t(lang, "close"), null)
        if (vacations.isEmpty()) {
            builder.setMessage(ExtraStrings.t(lang, "vacationsHint"))
        } else {
            builder.setItems(vacations.map {
                "${SchoolCalendar.title(it, lang)}\n${vacationDates(lang, it.from, it.to)}"
            }.toTypedArray()) { _, which ->
                vacations.getOrNull(which)?.let { confirmDeleteVacation(store, lang, it) }
            }
        }
        builder.show()
    }

    private fun confirmDeleteVacation(store: ConfigStore, lang: String, vacation: Vacation) {
        if (!isAdded) return
        AlertDialog.Builder(requireContext())
            .setTitle(ExtraStrings.t(lang, "vacationDeleteAsk", SchoolCalendar.title(vacation, lang)))
            .setMessage(vacationDates(lang, vacation.from, vacation.to))
            .setPositiveButton(AppStrings.t(lang, "delete")) { _, _ ->
                store.saveVacations(store.vacations().filterNot { it == vacation })
                onSettingChanged(store, rebuild = true)
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun addVacation(store: ConfigStore, lang: String) {
        if (!isAdded) return
        if (store.vacations().size >= SchoolCalendar.MAX_VACATIONS) {
            showMessage(ExtraStrings.t(lang, "vacationsFull", SchoolCalendar.MAX_VACATIONS))
            return
        }
        if (childFragmentManager.findFragmentByTag(VACATION_PICKER) != null) return
        val picker = MaterialDatePicker.Builder.dateRangePicker()
            .setTitleText(ExtraStrings.t(lang, "vacationPickRange"))
            .build()
        picker.addOnPositiveButtonClickListener(::onVacationRangePicked)
        picker.show(childFragmentManager, VACATION_PICKER)
    }

    /** The picker gives the chosen days as midnight UTC. */
    private fun onVacationRangePicked(selection: androidx.core.util.Pair<Long, Long>?) {
        val store = (activity as? MainActivity)?.store ?: return
        val lang = store.language
        val first = selection?.first ?: return
        val last = selection.second ?: first
        val from = Instant.ofEpochMilli(first).atZone(ZoneOffset.UTC).toLocalDate()
        val to = Instant.ofEpochMilli(last).atZone(ZoneOffset.UTC).toLocalDate()
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) + 1 > SchoolCalendar.MAX_VACATION_DAYS) {
            showMessage(ExtraStrings.t(lang, "vacationTooLong", SchoolCalendar.MAX_VACATION_DAYS))
            return
        }
        askVacationName(store, lang, from, to)
    }

    private fun askVacationName(store: ConfigStore, lang: String, from: LocalDate, to: LocalDate) {
        if (!isAdded) return
        val input = TextInputEditText(requireContext()).apply {
            hint = ExtraStrings.t(lang, "vacationNameHint")
            filters = arrayOf(InputFilter.LengthFilter(SchoolCalendar.MAX_NAME))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            isSingleLine = true
        }
        AlertDialog.Builder(requireContext())
            .setTitle(ExtraStrings.t(lang, "vacationName"))
            .setMessage(vacationDates(lang, from, to))
            .setView(input)
            .setPositiveButton(AppStrings.t(lang, "save")) { _, _ ->
                val latest = store.vacations()
                if (latest.size >= SchoolCalendar.MAX_VACATIONS) {
                    showMessage(ExtraStrings.t(lang, "vacationsFull", SchoolCalendar.MAX_VACATIONS))
                } else {
                    store.saveVacations(latest + Vacation(from, to, SchoolCalendar.cleanName(input.text?.toString())))
                    onSettingChanged(store, rebuild = true)
                }
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun showMessage(text: String) {
        if (!isAdded) return
        AlertDialog.Builder(requireContext()).setMessage(text).setPositiveButton("OK", null).show()
    }

    // ------------------------------------------------------------------
    // App update
    // ------------------------------------------------------------------

    private fun updateBlock(lang: String): UpdateCard {
        val app = requireContext().applicationContext
        return UpdateCard(
            requireContext(), lang, versionFooter(lang),
            onCheck = { AppUpdater.check(app) },
            onDownload = { release -> withInstallPermission { AppUpdater.download(app, release) } },
            onInstall = { withInstallPermission { context?.let(AppUpdater::install) } }
        ).also {
            updateCard = it
            it.render(AppUpdater.state.value)
        }
    }

    /** The installer may only be opened from a visible screen, so a hidden tab waits for onResume. */
    private fun openInstallerIfReady() {
        if (!isResumed || AppUpdater.state.value !is UpdateState.ReadyToInstall) return
        if (AppUpdater.takeInstallPending()) withInstallPermission { context?.let(AppUpdater::install) }
    }

    /** Runs [action] now, or explains the Android permission and runs it once it is granted. */
    private fun withInstallPermission(action: () -> Unit) {
        val context = requireContext()
        if (AppUpdater.canInstall(context)) {
            action()
            return
        }
        val lang = (activity as? MainActivity)?.store?.language
        AlertDialog.Builder(context)
            .setTitle(AppStrings.t(lang, "updPermTitle"))
            .setMessage(AppStrings.t(lang, "updPermText"))
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .setPositiveButton(AppStrings.t(lang, "updPermOpen")) { _, _ ->
                // Without that screen the system installer asks for the permission itself.
                if (AppUpdater.openInstallPermission(context)) afterInstallPermission = action else action()
            }
            .show()
    }

    // Like Android's "build number": 5 quick taps open the developer tools.
    private var versionTaps = 0
    private var lastVersionTap = 0L

    private fun versionFooter(lang: String): TextView = TextView(requireContext()).apply {
        text = "Student Planner ${DevInfo.versionName(context)} (${DevInfo.versionCode(context)})"
        textSize = 12f
        gravity = Gravity.CENTER
        setTextColor(UiKit.secondary(context))
        setPadding(0, dp(14), 0, dp(4))
        contentDescription = text
        setOnClickListener {
            val now = SystemClock.elapsedRealtime()
            versionTaps = if (now - lastVersionTap <= VERSION_TAP_WINDOW_MS) versionTaps + 1 else 1
            lastVersionTap = now
            val left = VERSION_TAPS - versionTaps
            when {
                left <= 0 -> {
                    versionTaps = 0
                    (activity as? MainActivity)?.openDevTools()
                }
                left <= 2 -> Toast.makeText(context, AppStrings.t(lang, "devTapsLeft", left), Toast.LENGTH_SHORT).show()
            }
        }
    }

    // ------------------------------------------------------------------
    // Preview
    // ------------------------------------------------------------------

    private fun updatePreview(store: ConfigStore, lang: String) {
        val view = preview ?: return
        val palette = ThemePalettes.withAccent(ThemePalettes.byId(store.themeId, tweaks = store.styleTweaksJson), store.accent)
        val layout = store.layoutSnapshot()
        view.setTextColor(Color.parseColor(palette.primaryText))
        view.background = WidgetBackground.cardDrawable(palette.card, WidgetBackground.radiusDp(store.cardRadius))

        val size = WidgetSizing.fromPreset(store.widgetSizePreset) ?: WidgetSizeProfile.TALL
        val today = LocalDate.now()
        var date = today
        var day = ScheduleEngine.resolve(store, date)
        if (day.lessons.isEmpty()) {
            date = ScheduleEngine.findNextSchoolDate(store, today, 1, requireLessons = true)
            day = ScheduleEngine.resolve(store, date)
        }
        val capacity = if (layout.lessonsPerDay > 0) {
            minOf(size.lessonCapacity, layout.lessonsPerDay)
        } else {
            size.lessonCapacity
        }
        val builder = SpannableStringBuilder()
        fun append(text: String, color: String, bold: Boolean = false, sizeSp: Float? = null) {
            val start = builder.length
            builder.append(text)
            builder.setSpan(
                ForegroundColorSpan(Color.parseColor(color)),
                start, builder.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
            if (bold) builder.setSpan(StyleSpan(Typeface.BOLD), start, builder.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            if (sizeSp != null) builder.setSpan(
                android.text.style.RelativeSizeSpan(sizeSp),
                start, builder.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
            )
        }
        val group = store.profileString("group").ifBlank { AppStrings.t(lang, "appName") }
        append(group, palette.primaryText, true)
        append("   ${AppStrings.shortDate(lang, date)}\n", palette.secondaryText)
        if (layout.heroMode != "hidden") {
            val current = if (date == today) ScheduleEngine.currentLesson(day, java.time.LocalTime.now()) else null
            val next = if (date == today) ScheduleEngine.nextLesson(day, java.time.LocalTime.now()) else null
            val first = current ?: next ?: day.lessons.firstOrNull()
            if (first != null) {
                append(lessonLine(first, store), palette.accent, true, 1.15f)
                append("\n", palette.primaryText)
            } else {
                append(AppStrings.t(lang, "widgetNoLessons") + "\n", palette.secondaryText)
            }
        }
        if (capacity >= 2) {
            day.lessons.take(capacity).forEach { lesson ->
                append((if (lesson == day.lessons.firstOrNull()) "▶ " else "   ") + lessonLine(lesson, store) + "\n",
                    palette.primaryText, false, 0.95f)
            }
        }
        if (size.showsStats && layout.showStatsRow) {
            val tileNames = mapOf(
                "tasks" to AppStrings.t(lang, "statTasks"),
                "exams" to AppStrings.t(lang, "statExams"),
                "load" to AppStrings.t(lang, "statLoad"),
                "streak" to AppStrings.t(lang, "statStreak"),
                "lessons_left" to AppStrings.t(lang, "statLessonsLeft"),
                "gpa" to AppStrings.t(lang, "statGpa"),
                "attendance" to AppStrings.t(lang, "statAttendance")
            )
            val activeTasks = store.getTasks().count { !it.done }
            val upcomingExams = ScheduleEngine.examEntries(store).count {
                it.grade == null && it.date != null && it.date >= today
            }
            val tileValues = mapOf(
                "tasks" to activeTasks.toString(),
                "exams" to upcomingExams.toString(),
                "load" to day.lessons.size.toString(),
                "streak" to ScheduleEngine.streak(store, today).toString(),
                "lessons_left" to day.lessons.size.toString(),
                "gpa" to (ScheduleEngine.averageGrade(store)?.let { "%.1f".format(Locale.US, it) } ?: "—"),
                "attendance" to (ScheduleEngine.attendancePercent(store)?.let { "$it%" } ?: "—")
            )
            val stats = layout.statTiles.take(3).joinToString("   ") { id ->
                "${tileNames[id] ?: id} ${tileValues[id] ?: "—"}"
            }
            append("$stats\n", palette.secondaryText, true, 0.9f)
        }
        if (size.showsBlocks) {
            val left = layout.leftBlocks.joinToString(" · ") { blockLabel(it, lang) }
            val right = layout.rightBlocks.joinToString(" · ") { blockLabel(it, lang) }
            if (left.isNotEmpty()) append("${AppStrings.t(lang, "leftColumn")}: $left\n", palette.secondaryText, false, 0.85f)
            if (right.isNotEmpty()) append("${AppStrings.t(lang, "rightColumn")}: $right\n", palette.secondaryText, false, 0.85f)
        }
        if (size.showsFooter && layout.showFooter) {
            append("${AppStrings.shortDate(lang, date)} · ${CountText.lessons(lang, day.lessons.size)}",
                palette.secondaryText, false, 0.85f)
        }
        view.text = builder
    }

    private fun lessonLine(lesson: Lesson, store: ConfigStore): String {
        val start = AppStrings.time(lesson.start.hour, lesson.start.minute, store.use12Hour)
        val end = AppStrings.time(lesson.end.hour, lesson.end.minute, store.use12Hour)
        val details = mutableListOf<String>()
        if (store.showRooms && lesson.room.isNotBlank()) details.add(lesson.room)
        val suffix = if (details.isEmpty()) "" else " · ${details.joinToString(" · ")}"
        return "$start–$end  ${lesson.name}$suffix"
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    private fun onSettingChanged(store: ConfigStore, rebuild: Boolean) {
        StudentPlannerWidgetProvider.requestUpdate(requireContext())
        (activity as? MainActivity)?.refreshTabsExcept(this)
        if (rebuild) {
            refresh()
        } else {
            updatePreview(store, store.language)
        }
    }

    private fun section(container: LinearLayout, text: String) {
        container.addView(TextView(requireContext()).apply {
            this.text = text
            textSize = 15f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(UiKit.onSurface(requireContext()))
            setPadding(0, dp(22), 0, dp(6))
        })
    }

    private fun hint(text: String): TextView =
        TextView(requireContext()).apply {
            this.text = text
            textSize = 12.5f
            setTextColor(UiKit.secondary(requireContext()))
            setPadding(0, dp(4), 0, dp(4))
            if (!AppearancePrefs(requireContext()).showHints) visibility = View.GONE
        }

    /** Prominent entry to the app Appearance screen (accent, theme, cards, density, details). */
    private fun appearanceEntry(container: LinearLayout, lang: String) {
        val context = requireContext()
        val accent = UiKit.accent(context)
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = UiStyle.cardBackground(context)
            UiStyle.pressable(this)
            setOnClickListener { (activity as? MainActivity)?.openAppearanceSettings() }
        }
        row.addView(TextView(context).apply {
            text = "🎨"
            textSize = 18f
            gravity = Gravity.CENTER
            background = UiStyle.roundedBox(context, UiStyle.withAlpha(accent, 36), radiusDp = 10f)
        }, LinearLayout.LayoutParams(dp(36), dp(36)).apply { marginEnd = dp(12) })
        val texts = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        texts.addView(TextView(context).apply {
            text = AppStrings.t(lang, "apTitle")
            textSize = 15f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(UiKit.onSurface(context))
        })
        texts.addView(TextView(context).apply {
            text = AppStrings.t(lang, "apEntryHint")
            textSize = 12.5f
            setTextColor(UiKit.secondary(context))
        })
        row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(TextView(context).apply {
            text = "›"
            textSize = 22f
            setTextColor(UiKit.secondary(context))
        })
        container.addView(row, matchWrap(dp(4)))
    }

    private fun row(container: LinearLayout, label: String, value: String, onClick: () -> Unit) {
        val row = LinearLayout(requireContext()).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = UiStyle.cardBackground(requireContext(), radiusDp = 12f)
            UiStyle.pressable(this)
            setOnClickListener { onClick() }
        }
        row.addView(TextView(requireContext()).apply {
            text = label
            textSize = 14f
            setTextColor(UiKit.onSurface(requireContext()))
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(TextView(requireContext()).apply {
            text = value.ifBlank { "—" }
            textSize = 13f
            setTextColor(UiKit.secondary(requireContext()))
            gravity = Gravity.END
        })
        container.addView(row, matchWrap(dp(3)))
    }

    private fun editRow(container: LinearLayout, label: String, value: String, onClick: () -> Unit) {
        row(container, label, value, onClick)
    }

    private fun switchRow(container: LinearLayout, label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
        val switch = MaterialSwitch(requireContext()).apply {
            text = label
            isChecked = checked
            setPadding(dp(14), dp(8), dp(14), dp(8))
            textSize = 14f
            setTextColor(UiKit.onSurface(requireContext()))
            background = UiStyle.cardBackground(requireContext(), radiusDp = 12f)
        }
        switch.setOnCheckedChangeListener { _, value -> onChange(value) }
        container.addView(switch, matchWrap(dp(2)))
    }

    private fun spinnerRow(
        container: LinearLayout,
        label: String,
        options: List<Pair<String, String>>,
        selected: String,
        onChange: (String) -> Unit
    ) {
        container.addView(TextView(requireContext()).apply {
            text = label
            textSize = 12f
            setTextColor(UiKit.secondary(requireContext()))
            setPadding(0, dp(10), 0, dp(6))
            if (UiStyle.isApple(requireContext())) {
                // Mini App .field > span: bold uppercase label above the control.
                setTypeface(typeface, Typeface.BOLD)
                isAllCaps = true
                letterSpacing = 0.03f
            }
        })
        val spinner = Spinner(requireContext())
        spinner.adapter = ArrayAdapter(
            requireContext(),
            android.R.layout.simple_spinner_item,
            options.map { it.second }
        ).also { it.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
        spinner.setSelection(options.indexOfFirst { it.first == selected }.coerceAtLeast(0))
        // Compared with the last choice, not the first: going back to the starting value
        // is a change too. The spinner also reports its first selection, which is not one.
        var current = selected
        spinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, view: View?, position: Int, id: Long) {
                val value = options.getOrNull(position)?.first ?: return
                if (value == current) return
                current = value
                onChange(value)
            }
        }
        container.addView(spinner, matchWrap(0))
    }

    private fun numberRow(container: LinearLayout, label: String, value: String, onChange: (Int) -> Unit) {
        row(container, label, value) {
            val input = TextInputEditText(requireContext()).apply {
                inputType = InputType.TYPE_CLASS_NUMBER
                setText(value)
            }
            AlertDialog.Builder(requireContext())
                .setTitle(label)
                .setView(input)
                .setPositiveButton(AppStrings.t((activity as? MainActivity)?.store?.language ?: "uk", "save")) { _, _ ->
                    input.text?.toString()?.toIntOrNull()?.let(onChange)
                }
                .setNegativeButton(AppStrings.t((activity as? MainActivity)?.store?.language ?: "uk", "cancel"), null)
                .show()
        }
    }

    private fun decimalRow(container: LinearLayout, label: String, value: String, onChange: (Double) -> Unit) {
        row(container, label, value) {
            val input = TextInputEditText(requireContext()).apply {
                inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
                setText(value)
            }
            AlertDialog.Builder(requireContext())
                .setTitle(label)
                .setView(input)
                .setPositiveButton(AppStrings.t((activity as? MainActivity)?.store?.language ?: "uk", "save")) { _, _ ->
                    input.text?.toString()?.replace(",", ".")?.toDoubleOrNull()?.let(onChange)
                }
                .setNegativeButton(AppStrings.t((activity as? MainActivity)?.store?.language ?: "uk", "cancel"), null)
                .show()
        }
    }

    private fun editText(store: ConfigStore, key: String, label: String, current: String) {
        val input = TextInputEditText(requireContext()).apply { setText(current) }
        AlertDialog.Builder(requireContext())
            .setTitle(label)
            .setView(input)
            .setPositiveButton(AppStrings.t(store.language, "save")) { _, _ ->
                store.setProfileString(key, input.text?.toString()?.trim().orEmpty())
                onSettingChanged(store, rebuild = true)
            }
            .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
            .show()
    }

    private fun manageBlocks(store: ConfigStore, lang: String) {
        val all = listOf("timeline", "tasks", "exams", "next_day", "free_windows")
        val labels = all.map { id ->
            val column = when {
                id in store.leftBlocks -> AppStrings.t(lang, "leftColumn")
                id in store.rightBlocks -> AppStrings.t(lang, "rightColumn")
                else -> AppStrings.t(lang, "blockNone")
            }
            "${blockLabel(id, lang)} · $column"
        }.toTypedArray()
        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.t(lang, "layoutBlocks"))
            .setItems(labels) { _, which -> editBlock(store, all[which], lang) }
            .setNegativeButton(AppStrings.t(lang, "close"), null)
            .show()
    }

    private fun editBlock(store: ConfigStore, blockId: String, lang: String) {
        val left = store.leftBlocks.toMutableList()
        val right = store.rightBlocks.toMutableList()
        val current = when {
            blockId in left -> "left"
            blockId in right -> "right"
            else -> "off"
        }
        val currentList = if (current == "left") left else right
        val actions = mutableListOf<Pair<String, () -> Unit>>()
        if (current == "off") {
            actions += AppStrings.t(lang, "moveLeft") to {
                store.leftBlocks = (store.leftBlocks + blockId).distinct()
            }
            actions += AppStrings.t(lang, "moveRight") to {
                store.rightBlocks = (store.rightBlocks + blockId).distinct()
            }
        } else {
            actions += AppStrings.t(lang, "blockOff") to {
                store.leftBlocks = store.leftBlocks.filterNot { it == blockId }
                store.rightBlocks = store.rightBlocks.filterNot { it == blockId }
            }
            if (current != "left") actions += AppStrings.t(lang, "moveLeft") to {
                store.leftBlocks = (store.leftBlocks + blockId).distinct()
            }
            if (current != "right") actions += AppStrings.t(lang, "moveRight") to {
                store.rightBlocks = (store.rightBlocks + blockId).distinct()
            }
            val index = currentList.indexOf(blockId)
            if (index > 0) actions += AppStrings.t(lang, "moveUp") to {
                val reordered = currentList.toMutableList()
                java.util.Collections.swap(reordered, index, index - 1)
                if (current == "left") store.leftBlocks = reordered else store.rightBlocks = reordered
            }
            if (index >= 0 && index < currentList.lastIndex) actions += AppStrings.t(lang, "moveDown") to {
                val reordered = currentList.toMutableList()
                java.util.Collections.swap(reordered, index, index + 1)
                if (current == "left") store.leftBlocks = reordered else store.rightBlocks = reordered
            }
        }
        AlertDialog.Builder(requireContext())
            .setTitle(blockLabel(blockId, lang))
            .setItems(actions.map { it.first }.toTypedArray()) { _, which ->
                actions[which].second()
                onSettingChanged(store, rebuild = true)
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun blockSummary(store: ConfigStore, lang: String): String {
        val left = if (store.leftBlocks.isEmpty()) AppStrings.t(lang, "blockNone")
        else store.leftBlocks.joinToString(", ") { blockLabel(it, lang) }
        val right = if (store.rightBlocks.isEmpty()) AppStrings.t(lang, "blockNone")
        else store.rightBlocks.joinToString(", ") { blockLabel(it, lang) }
        return "${AppStrings.t(lang, "leftColumn")}: $left\n${AppStrings.t(lang, "rightColumn")}: $right"
    }

    private fun blockLabel(id: String, lang: String): String = when (id) {
        "timeline" -> AppStrings.t(lang, "blockTimeline")
        "tasks" -> AppStrings.t(lang, "blockTasks")
        "exams" -> AppStrings.t(lang, "blockExams")
        "next_day" -> AppStrings.t(lang, "blockNextDay")
        "free_windows" -> AppStrings.t(lang, "blockFreeWindows")
        else -> id
    }

    private fun sizes(lang: String): List<Pair<String, String>> = listOf(
        "auto" to AppStrings.t(lang, "sizeAuto"),
        "2x2" to "2 × 2",
        "4x2" to "4 × 2",
        "4x4" to "4 × 4",
        "4x6" to "4 × 6"
    )

    private fun chipRow(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit): View {
        val context = requireContext()
        val scroll = HorizontalScrollView(context).apply { isHorizontalScrollBarEnabled = false }
        val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        val buttons = mutableListOf<MaterialButton>()
        val accent = UiKit.accent(context)
        val surface = UiKit.surface(context)
        val onSurface = UiKit.onSurface(context)
        val contrast = if (ColorUtils.calculateLuminance(accent) > 0.5) Color.BLACK else Color.WHITE
        fun applySelection(value: String) {
            buttons.forEach { button ->
                val active = button.tag == value
                button.backgroundTintList = ColorStateList.valueOf(if (active) accent else surface)
                button.setTextColor(if (active) contrast else onSurface)
                button.strokeWidth = if (active) dp(2) else dp(1)
                button.strokeColor = ColorStateList.valueOf(if (active) accent else UiKit.secondary(context))
            }
        }
        options.forEach { (value, label) ->
            val button = MaterialButton(
                context,
                null,
                com.google.android.material.R.attr.materialButtonOutlinedStyle
            ).apply {
                text = label
                isAllCaps = false
                textSize = 12f
                tag = value
                minWidth = 0
                insetTop = 0
                insetBottom = 0
                setPadding(dp(14), 0, dp(14), 0)
                setOnClickListener {
                    onSelect(value)
                    applySelection(value)
                }
            }
            buttons.add(button)
            row.addView(button)
        }
        applySelection(selected)
        scroll.addView(row)
        return scroll
    }

    private fun matchWrap(bottomMargin: Int): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { this.bottomMargin = bottomMargin }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}

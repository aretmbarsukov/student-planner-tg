package com.studentplanner.widget

import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.button.MaterialButton
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive

class DesignFragment : Fragment(), Refreshable {

    private var previewCard: LinearLayout? = null
    private var previewGroup: TextView? = null
    private var previewBadge: TextView? = null
    private var previewHero: LinearLayout? = null
    private var previewSubject: TextView? = null
    private var previewNext: TextView? = null
    private var previewKpis: LinearLayout? = null
    private var previewKpiViews = emptyList<TextView>()

    private var themesList: RecyclerView? = null
    private var selectorsCard: LinearLayout? = null
    private var switchesCard: LinearLayout? = null
    private var importCard: LinearLayout? = null
    private var status: TextView? = null
    private var switches = emptyList<Pair<String, MaterialSwitch>>()
    private var loading = false

    private var heroModeValue = "ring"
    private var leftBlockValue = "timeline"
    private var rightBlockValue = "tasks"
    private val tileValues = mutableListOf("tasks", "exams", "load")

    private val heroOptions = listOf(
        "ring" to "Повний + таймер",
        "compact" to "Компактна смуга",
        "minimal_text" to "Мінімальний текст",
        "hidden" to "Приховати"
    )
    private val blockOptions = listOf(
        "" to "Немає",
        "timeline" to "Розклад",
        "tasks" to "Завдання",
        "exams" to "Іспити",
        "next_day" to "Наступний день",
        "free_windows" to "Вільні вікна"
    )
    private val tileOptions = listOf(
        "tasks" to "Завдання",
        "exams" to "Іспити",
        "load" to "Заняття",
        "lessons_left" to "Залишилось",
        "gpa" to "GPA",
        "attendance" to "Відвідування",
        "streak" to "Серія"
    )

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
        inflater.inflate(R.layout.fragment_design, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        previewCard = view.findViewById(R.id.widget_preview_card)
        previewGroup = view.findViewById(R.id.preview_group)
        previewBadge = view.findViewById(R.id.preview_badge)
        previewHero = view.findViewById(R.id.preview_hero)
        previewSubject = view.findViewById(R.id.preview_subject)
        previewNext = view.findViewById(R.id.preview_next)
        previewKpis = view.findViewById(R.id.preview_kpis)
        previewKpiViews = listOf(
            view.findViewById(R.id.preview_kpi_1),
            view.findViewById(R.id.preview_kpi_2),
            view.findViewById(R.id.preview_kpi_3)
        )

        themesList = view.findViewById(R.id.themes_list)
        themesList?.layoutManager = GridLayoutManager(requireContext(), 2)
        selectorsCard = view.findViewById(R.id.layout_selectors_card)
        switchesCard = view.findViewById(R.id.layout_switches_card)
        importCard = view.findViewById(R.id.import_card)
        status = view.findViewById(R.id.import_status)

        switches = listOf(
            "showStatsRow" to view.findViewById(R.id.stats_row_switch),
            "showBreaks" to view.findViewById(R.id.show_breaks_switch),
            "showRooms" to view.findViewById(R.id.show_rooms_switch),
            "showTeachers" to view.findViewById(R.id.show_teachers_switch),
            "showFooter" to view.findViewById(R.id.show_footer_switch)
        )
        switches.forEach { (_, toggle) ->
            toggle.setOnCheckedChangeListener { _, _ ->
                if (!loading) {
                    persistLayout()
                    renderLivePreview()
                }
            }
        }

        view.findViewById<MaterialButton>(R.id.btn_pin_widget).setOnClickListener {
            (activity as? MainActivity)?.pinWidgetToHomeScreen()
        }
        view.findViewById<MaterialButton>(R.id.btn_import_clipboard).setOnClickListener {
            (activity as? MainActivity)?.importFromClipboard()
        }
        view.findViewById<MaterialButton>(R.id.btn_import_file).setOnClickListener {
            (activity as? MainActivity)?.importFromFile()
        }
        view.findViewById<MaterialButton>(R.id.btn_share_preset).setOnClickListener {
            (activity as? MainActivity)?.sharePreset()
        }
        view.findViewById<MaterialButton>(R.id.btn_load_demo).setOnClickListener {
            (activity as? MainActivity)?.loadDemoSchedule()
        }

        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val ctx = requireContext()
        val surface = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorSurface, Color.WHITE)
        val outline = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOutline, 0xFFD6DFEC.toInt())

        selectorsCard?.background = UiStyle.roundedBox(ctx, surface, 20f, outline, 1f)
        switchesCard?.background = UiStyle.roundedBox(ctx, surface, 20f, outline, 1f)
        importCard?.background = UiStyle.roundedBox(ctx, surface, 20f, outline, 1f)

        restoreLayout()
        renderLivePreview()
        renderSelectors()
        renderThemes(activity)
        status?.text = if (activity.store.rawConfig != null) "Конфігурація активна" else getString(R.string.no_data)
    }

    private fun renderLivePreview() {
        val activity = activity as? MainActivity ?: return
        val ctx = requireContext()
        val palette = ThemePalettes.byId(activity.store.themeId)
        val bg1 = Color.parseColor(palette.background)
        val bg2 = Color.parseColor(palette.bg2)
        val card = Color.parseColor(palette.card)
        val border = Color.parseColor(palette.border)
        val primary = Color.parseColor(palette.primaryText)
        val secondary = Color.parseColor(palette.secondaryText)
        val accent = Color.parseColor(palette.accent)

        previewCard?.background = UiStyle.gradientBox(ctx, bg1, bg2, 24f, border, 1.2f)
        previewGroup?.text = activity.store.rawConfig?.getAsJsonObject("profile")?.get("group")?.asString ?: "Student Planner"
        previewGroup?.setTextColor(primary)
        previewBadge?.setTextColor(accent)
        previewBadge?.background = UiStyle.roundedBox(ctx, UiStyle.withAlpha(accent, 36), 999f)

        previewHero?.visibility = if (heroModeValue == "hidden") View.GONE else View.VISIBLE
        previewHero?.background = UiStyle.roundedBox(ctx, card, 16f, border, 0.8f)
        previewSubject?.setTextColor(primary)
        previewNext?.setTextColor(secondary)

        val showStats = switches.firstOrNull { it.first == "showStatsRow" }?.second?.isChecked ?: true
        previewKpis?.visibility = if (showStats) View.VISIBLE else View.GONE
        previewKpiViews.forEachIndexed { idx, tv ->
            val id = tileValues.getOrElse(idx) { "tasks" }
            val label = tileOptions.firstOrNull { it.first == id }?.second ?: id
            val sampleVal = when (id) {
                "gpa" -> "9.2"
                "attendance" -> "94%"
                "lessons_left" -> "3"
                "exams" -> "1"
                else -> "2"
            }
            tv.text = "$sampleVal\n$label"
            tv.setTextColor(primary)
            tv.background = UiStyle.roundedBox(ctx, card, 14f, border, 0.7f)
        }
    }

    private fun renderThemes(activity: MainActivity) {
        val current = activity.store.themeId
        themesList?.adapter = object : RecyclerView.Adapter<ThemeVH>() {
            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ThemeVH {
                val c = parent.context
                val root = LinearLayout(c).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(UiStyle.dp(c, 12f), UiStyle.dp(c, 12f), UiStyle.dp(c, 12f), UiStyle.dp(c, 12f))
                    layoutParams = ViewGroup.MarginLayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).apply {
                        val m = UiStyle.dp(c, 5f)
                        setMargins(m, m, m, m)
                    }
                }
                val swatchRow = LinearLayout(c).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                val dot1 = View(c)
                val dot2 = View(c)
                val pill = View(c)
                swatchRow.addView(dot1, LinearLayout.LayoutParams(UiStyle.dp(c, 14f), UiStyle.dp(c, 14f)).apply { marginEnd = UiStyle.dp(c, 5f) })
                swatchRow.addView(dot2, LinearLayout.LayoutParams(UiStyle.dp(c, 14f), UiStyle.dp(c, 14f)).apply { marginEnd = UiStyle.dp(c, 6f) })
                swatchRow.addView(pill, LinearLayout.LayoutParams(UiStyle.dp(c, 28f), UiStyle.dp(c, 10f)))

                val title = TextView(c).apply {
                    textSize = 13f
                    setTypeface(typeface, Typeface.BOLD)
                    setPadding(0, UiStyle.dp(c, 10f), 0, 0)
                }
                root.addView(swatchRow)
                root.addView(title)
                return ThemeVH(root, dot1, dot2, pill, title)
            }

            override fun getItemCount() = ThemePalettes.ALL.size

            override fun onBindViewHolder(holder: ThemeVH, position: Int) {
                val c = holder.root.context
                val t = ThemePalettes.ALL[position]
                val selected = t.id == current
                val bg1 = Color.parseColor(t.background)
                val bg2 = Color.parseColor(t.bg2)
                val card = Color.parseColor(t.card)
                val accent = Color.parseColor(t.accent)
                val border = Color.parseColor(t.border)

                holder.root.background = UiStyle.gradientBox(
                    c, bg1, bg2, 18f,
                    if (selected) accent else border,
                    if (selected) 2.5f else 1f
                )
                holder.dot1.background = UiStyle.roundedBox(c, card, 999f, border, 0.8f)
                holder.dot2.background = UiStyle.roundedBox(c, Color.parseColor(t.primaryText), 999f)
                holder.pill.background = UiStyle.roundedBox(c, accent, 999f)
                holder.title.text = (if (selected) "✓ " else "") + t.name
                holder.title.setTextColor(Color.parseColor(t.primaryText))

                holder.root.setOnClickListener {
                    activity.store.themeId = t.id
                    persistLayout()
                    refresh()
                }
            }
        }
    }

    private fun renderSelectors() {
        val container = selectorsCard ?: return
        container.removeAllViews()
        addSelectorRow(container, "Верхня картка", heroOptions, heroModeValue) {
            heroModeValue = it
            persistLayout()
            refresh()
        }
        addSelectorRow(container, "Ліва колонка", blockOptions, leftBlockValue) {
            leftBlockValue = it
            persistLayout()
            refresh()
        }
        addSelectorRow(container, "Права колонка", blockOptions, rightBlockValue) {
            rightBlockValue = it
            persistLayout()
            refresh()
        }
        tileValues.forEachIndexed { idx, value ->
            addSelectorRow(container, "KPI-плитка ${idx + 1}", tileOptions, value, idx < tileValues.lastIndex) {
                tileValues[idx] = it
                persistLayout()
                refresh()
            }
        }
    }

    private fun addSelectorRow(
        container: LinearLayout,
        label: String,
        options: List<Pair<String, String>>,
        currentValue: String,
        showDivider: Boolean = true,
        onPicked: (String) -> Unit
    ) {
        val ctx = requireContext()
        val onSurface = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOnSurface, 0xFF111827.toInt())
        val onMuted = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOnSurfaceVariant, 0xFF6B7280.toInt())
        val outline = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOutline, 0xFFD6DFEC.toInt())
        val currentLabel = options.firstOrNull { it.first == currentValue }?.second ?: options.first().second

        val row = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(UiStyle.dp(ctx, 4f), UiStyle.dp(ctx, 11f), UiStyle.dp(ctx, 4f), UiStyle.dp(ctx, 11f))
            setOnClickListener {
                val labels = options.map { it.second }.toTypedArray()
                val checked = options.indexOfFirst { it.first == currentValue }.coerceAtLeast(0)
                AlertDialog.Builder(ctx)
                    .setTitle(label)
                    .setSingleChoiceItems(labels, checked) { dialog, which ->
                        onPicked(options[which].first)
                        dialog.dismiss()
                    }
                    .setNegativeButton("Скасувати", null)
                    .show()
            }
        }
        row.addView(TextView(ctx).apply {
            text = label
            textSize = 14.5f
            setTextColor(onSurface)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(TextView(ctx).apply {
            text = "$currentLabel ›"
            textSize = 13.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(onMuted)
        })
        container.addView(row)
        if (showDivider) {
            container.addView(View(ctx).apply {
                setBackgroundColor(UiStyle.withAlpha(outline, 110))
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1))
        }
    }

    private fun restoreLayout() {
        val cfg = (activity as? MainActivity)?.store?.rawConfig
        val layout = cfg?.getAsJsonObject("settings")?.getAsJsonObject("layout")
        loading = true
        heroModeValue = layout?.get("heroMode")?.asString?.takeIf { key -> heroOptions.any { it.first == key } } ?: "ring"
        leftBlockValue = layout?.getAsJsonArray("leftBlocks")?.firstOrNull()?.asString ?: "timeline"
        rightBlockValue = layout?.getAsJsonArray("rightBlocks")?.firstOrNull()?.asString ?: "tasks"
        val savedTiles = layout?.getAsJsonArray("statTiles")?.mapNotNull { it.asString }
            ?: listOf("tasks", "exams", "load")
        for (i in 0..2) {
            tileValues[i] = savedTiles.getOrElse(i) { tileValues[i] }
        }
        switches.forEach { (key, toggle) ->
            toggle.isChecked = layout?.get(key)?.asBoolean ?: (key != "showTeachers")
        }
        loading = false
    }

    private fun persistLayout() {
        val activity = activity as? MainActivity ?: return
        val cfg = activity.store.rawConfig ?: JsonObject()
        val settings = cfg.getAsJsonObject("settings") ?: JsonObject().also { cfg.add("settings", it) }
        val layout = JsonObject().apply {
            addProperty("heroMode", heroModeValue)
            add("leftBlocks", JsonArray().apply { if (leftBlockValue.isNotEmpty()) add(leftBlockValue) })
            add("rightBlocks", JsonArray().apply { if (rightBlockValue.isNotEmpty() && rightBlockValue != leftBlockValue) add(rightBlockValue) })
            add("statTiles", JsonArray().apply {
                tileValues.forEach { tile ->
                    if (!contains(JsonPrimitive(tile))) add(tile)
                }
            })
            switches.forEach { (key, toggle) -> addProperty(key, toggle.isChecked) }
        }
        settings.add("layout", layout)
        settings.addProperty("theme", activity.store.themeId)
        cfg.add("settings", settings)
        activity.store.rawConfig = cfg
        StudentPlannerWidgetProvider.requestUpdate(requireContext())
    }

    class ThemeVH(
        val root: LinearLayout,
        val dot1: View,
        val dot2: View,
        val pill: View,
        val title: TextView
    ) : RecyclerView.ViewHolder(root)
}

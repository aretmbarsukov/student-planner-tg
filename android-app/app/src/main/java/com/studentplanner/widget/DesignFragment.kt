package com.studentplanner.widget

import android.graphics.Color
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import android.widget.Spinner
import android.widget.ArrayAdapter
import androidx.fragment.app.Fragment
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.gson.JsonArray
import com.google.gson.JsonObject

class DesignFragment : Fragment(), Refreshable {

    private var themesList: RecyclerView? = null
    private var status: TextView? = null
    private var heroMode: Spinner? = null
    private var leftBlock: Spinner? = null
    private var rightBlock: Spinner? = null
    private var statTileSpinners = emptyList<Spinner>()
    private var switches = emptyList<Pair<String, MaterialSwitch>>()
    private var loading = false
    private val heroModes = listOf("ring", "compact", "minimal_text", "hidden")
    private val blockIds = listOf("", "timeline", "tasks", "exams", "next_day", "free_windows")
    private val statTileIds = listOf("tasks", "exams", "load", "streak", "lessons_left", "gpa", "attendance")

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
        return inflater.inflate(R.layout.fragment_design, container, false)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        themesList = view.findViewById(R.id.themes_list)
        status = view.findViewById(R.id.import_status)
        themesList?.layoutManager = GridLayoutManager(requireContext(), 2)
        heroMode = view.findViewById(R.id.hero_mode_spinner)
        leftBlock = view.findViewById(R.id.left_block_spinner)
        rightBlock = view.findViewById(R.id.right_block_spinner)
        heroMode?.adapter = adapter(listOf("Повний + кільце", "Компактна смуга", "Мінімальний текст", "Приховати"))
        leftBlock?.adapter = adapter(listOf("Ліва колонка: немає", "Ліва: розклад", "Ліва: завдання", "Ліва: іспити", "Ліва: наступний день", "Ліва: вільні вікна"))
        rightBlock?.adapter = adapter(listOf("Права колонка: немає", "Права: розклад", "Права: завдання", "Права: іспити", "Права: наступний день", "Права: вільні вікна"))
        statTileSpinners = listOf(
            view.findViewById(R.id.stat_tile_one),
            view.findViewById(R.id.stat_tile_two),
            view.findViewById(R.id.stat_tile_three)
        )
        val statLabels = listOf("Завдання", "Іспити", "Навантаження", "Серія", "Занять лишилось", "Середній бал", "Відвідування")
        statTileSpinners.forEach { spinner -> spinner.adapter = adapter(statLabels) }
        switches = listOf(
            "showStatsRow" to view.findViewById(R.id.stats_row_switch),
            "showBreaks" to view.findViewById(R.id.show_breaks_switch),
            "showRooms" to view.findViewById(R.id.show_rooms_switch),
            "showTeachers" to view.findViewById(R.id.show_teachers_switch),
            "showFooter" to view.findViewById(R.id.show_footer_switch)
        )
        val changed = { if (!loading) persistLayout() }
        heroMode?.onItemSelectedListener = selectionListener { changed() }
        leftBlock?.onItemSelectedListener = selectionListener { changed() }
        rightBlock?.onItemSelectedListener = selectionListener { changed() }
        statTileSpinners.forEach { spinner -> spinner.onItemSelectedListener = selectionListener { changed() } }
        switches.forEach { (_, toggle) -> toggle.setOnCheckedChangeListener { _, _ -> changed() } }

        view.findViewById<MaterialButton>(R.id.btn_import_clipboard).setOnClickListener {
            (activity as? MainActivity)?.importFromClipboard()
            status?.text = "Спроба імпорту з буфера…"
        }
        view.findViewById<MaterialButton>(R.id.btn_import_file).setOnClickListener {
            (activity as? MainActivity)?.importFromFile()
        }
        view.findViewById<MaterialButton>(R.id.btn_share_preset).setOnClickListener {
            (activity as? MainActivity)?.sharePreset()
        }
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val current = activity.store.themeId
        themesList?.adapter = object : RecyclerView.Adapter<ThemeVH>() {
            override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ThemeVH {
                val card = MaterialCardView(parent.context).apply {
                    layoutParams = ViewGroup.MarginLayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT
                    ).also {
                        it.setMargins(8, 8, 8, 8)
                    }
                    radius = 16f
                    cardElevation = 2f
                    setContentPadding(24, 24, 24, 24)
                }
                val tv = TextView(parent.context).apply {
                    textSize = 13f
                    setTextColor(Color.WHITE)
                }
                card.addView(tv)
                return ThemeVH(card, tv)
            }
            override fun getItemCount() = ThemePalettes.ALL.size
            override fun onBindViewHolder(holder: ThemeVH, position: Int) {
                val t = ThemePalettes.ALL[position]
                holder.tv.text = t.name
                holder.card.setCardBackgroundColor(Color.parseColor(t.accent))
                holder.card.strokeWidth = if (t.id == current) 6 else 0
                holder.card.setOnClickListener {
                    activity.store.themeId = t.id
                    persistLayout()
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                    notifyDataSetChanged()
                }
            }
        }
        restoreLayout()
        status?.text = if (activity.store.rawConfig != null) "Конфігурацію завантажено" else getString(R.string.no_data)
    }

    private fun adapter(labels: List<String>) = ArrayAdapter(
        requireContext(),
        android.R.layout.simple_spinner_item,
        labels
    ).also { it.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }

    private fun selectionListener(onChange: () -> Unit) =
        object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(
                parent: android.widget.AdapterView<*>?,
                view: android.view.View?,
                position: Int,
                id: Long
            ) = onChange()
        }

    private fun restoreLayout() {
        val cfg = (activity as? MainActivity)?.store?.rawConfig
        val settings = cfg?.getAsJsonObject("settings")
        val layout = settings?.getAsJsonObject("layout")
        loading = true
        heroMode?.setSelection(heroModes.indexOf(layout?.get("heroMode")?.asString).coerceAtLeast(0))
        fun firstBlock(key: String) = layout?.getAsJsonArray(key)?.firstOrNull()?.asString ?: ""
        leftBlock?.setSelection(blockIds.indexOf(firstBlock("leftBlocks")).coerceAtLeast(0))
        rightBlock?.setSelection(blockIds.indexOf(firstBlock("rightBlocks")).coerceAtLeast(0))
        val savedTiles = layout?.getAsJsonArray("statTiles")?.mapNotNull { it.asString }
            ?: listOf("tasks", "exams", "load")
        statTileSpinners.forEachIndexed { index, spinner ->
            spinner.setSelection(statTileIds.indexOf(savedTiles.getOrElse(index) { statTileIds[index] }).coerceAtLeast(0))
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
        val layout = JsonObject()
        layout.addProperty("heroMode", heroModes.getOrElse(heroMode?.selectedItemPosition ?: 0) { "ring" })
        val left = blockIds.getOrElse(leftBlock?.selectedItemPosition ?: 0) { "" }
        val right = blockIds.getOrElse(rightBlock?.selectedItemPosition ?: 0) { "" }
        layout.add("leftBlocks", JsonArray().apply { if (left.isNotEmpty()) add(left) })
        layout.add("rightBlocks", JsonArray().apply { if (right.isNotEmpty() && right != left) add(right) })
        layout.add("statTiles", JsonArray().apply {
            statTileSpinners.forEach { spinner ->
                val tile = statTileIds.getOrElse(spinner.selectedItemPosition) { "tasks" }
                if (!contains(com.google.gson.JsonPrimitive(tile))) add(tile)
            }
        })
        switches.forEach { (key, toggle) -> layout.addProperty(key, toggle.isChecked) }
        settings.add("layout", layout)
        settings.addProperty("theme", activity.store.themeId)
        cfg.add("settings", settings)
        activity.store.rawConfig = cfg
        StudentPlannerWidgetProvider.requestUpdate(requireContext())
    }

    class ThemeVH(val card: MaterialCardView, val tv: TextView) : RecyclerView.ViewHolder(card)
}

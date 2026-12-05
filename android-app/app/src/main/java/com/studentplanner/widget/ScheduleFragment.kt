package com.studentplanner.widget

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.fragment.app.Fragment
import com.google.android.material.button.MaterialButton
import com.google.android.material.textfield.TextInputEditText
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

class ScheduleFragment : Fragment(), Refreshable {

    private var headerView: TextView? = null
    private var subtitleView: TextView? = null
    private var onboardingCard: LinearLayout? = null
    private var scheduleContent: LinearLayout? = null
    private var heroCard: LinearLayout? = null
    private var heroStatusPill: TextView? = null
    private var heroTimerPill: TextView? = null
    private var currentView: TextView? = null
    private var currentMetaView: TextView? = null
    private var nextView: TextView? = null
    private var weekToggleRow: LinearLayout? = null
    private var btnWeek1: MaterialButton? = null
    private var btnWeek2: MaterialButton? = null
    private var dayChipsRow: LinearLayout? = null
    private var dayListTitle: TextView? = null
    private var lessonsContainer: LinearLayout? = null
    private var subjectLinks: LinearLayout? = null

    private var selectedDay: Int = LocalDate.now().dayOfWeek.value % 7
    private var selectedWeek: Int = 1

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
        inflater.inflate(R.layout.fragment_schedule, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        headerView = view.findViewById(R.id.schedule_header)
        subtitleView = view.findViewById(R.id.schedule_subtitle)
        onboardingCard = view.findViewById(R.id.onboarding_card)
        scheduleContent = view.findViewById(R.id.schedule_content)
        heroCard = view.findViewById(R.id.hero_card)
        heroStatusPill = view.findViewById(R.id.hero_status_pill)
        heroTimerPill = view.findViewById(R.id.hero_timer_pill)
        currentView = view.findViewById(R.id.current_lesson)
        currentMetaView = view.findViewById(R.id.current_meta)
        nextView = view.findViewById(R.id.next_lesson)
        weekToggleRow = view.findViewById(R.id.week_toggle_row)
        btnWeek1 = view.findViewById(R.id.btn_week_1)
        btnWeek2 = view.findViewById(R.id.btn_week_2)
        dayChipsRow = view.findViewById(R.id.day_chips_row)
        dayListTitle = view.findViewById(R.id.day_list_title)
        lessonsContainer = view.findViewById(R.id.lessons_container)
        subjectLinks = view.findViewById(R.id.subject_links)

        view.findViewById<MaterialButton>(R.id.btn_pin_widget_top).setOnClickListener {
            (activity as? MainActivity)?.pinWidgetToHomeScreen()
        }
        view.findViewById<MaterialButton>(R.id.btn_onboard_file).setOnClickListener {
            (activity as? MainActivity)?.importFromFile()
        }
        view.findViewById<MaterialButton>(R.id.btn_onboard_clipboard).setOnClickListener {
            (activity as? MainActivity)?.importFromClipboard()
        }
        view.findViewById<MaterialButton>(R.id.btn_onboard_demo).setOnClickListener {
            (activity as? MainActivity)?.loadDemoSchedule()
        }
        btnWeek1?.setOnClickListener {
            selectedWeek = 1
            refresh()
        }
        btnWeek2?.setOnClickListener {
            selectedWeek = 2
            refresh()
        }
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val ctx = requireContext()
        val cfg = activity.store.rawConfig
        val surface = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorSurface, Color.WHITE)
        val outline = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOutline, 0xFFD6DFEC.toInt())
        val onSurface = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOnSurface, 0xFF111827.toInt())
        val onMuted = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOnSurfaceVariant, 0xFF6B7280.toInt())

        if (cfg == null) {
            headerView?.text = getString(R.string.app_name)
            subtitleView?.text = "Імпортуй розклад, щоб почати"
            onboardingCard?.visibility = View.VISIBLE
            onboardingCard?.background = UiStyle.roundedBox(ctx, surface, 24f, outline, 1f)
            scheduleContent?.visibility = View.GONE
            return
        }

        onboardingCard?.visibility = View.GONE
        scheduleContent?.visibility = View.VISIBLE

        val schedule = cfg.getAsJsonObject("schedule") ?: return
        val slots = schedule.getAsJsonArray("slots") ?: JsonArray()
        val subjects = schedule.getAsJsonArray("subjects")
        val subjectById = subjects?.mapNotNull { element ->
            if (!element.isJsonObject) null else {
                val json = element.asJsonObject
                (json.get("id")?.asString ?: json.get("name")?.asString.orEmpty()) to json
            }
        }?.toMap().orEmpty()

        val settings = cfg.getAsJsonObject("settings")
        val layout = settings?.getAsJsonObject("layout")
        val showRooms = layout?.get("showRooms")?.asBoolean ?: true
        val showTeachers = layout?.get("showTeachers")?.asBoolean ?: false
        val alternatingWeeks = schedule.get("alternatingWeeks")?.asBoolean == true
        val activeDays = schedule.getAsJsonArray("activeDays")
            ?.mapNotNull { runCatching { it.asInt }.getOrNull() }
            ?.ifEmpty { listOf(1, 2, 3, 4, 5) }
            ?: listOf(1, 2, 3, 4, 5)
        val todayDay = LocalDate.now().dayOfWeek.value % 7
        if (selectedDay !in activeDays && activeDays.isNotEmpty()) {
            selectedDay = if (todayDay in activeDays) todayDay else activeDays.first()
        }

        headerView?.text = cfg.getAsJsonObject("profile")?.get("group")?.asString?.takeIf { it.isNotBlank() } ?: "Student Planner"
        subtitleView?.text = "Навчальний тиждень · ${activeDays.size} дн."

        val palette = ThemePalettes.byId(activity.store.themeId)
        val bg1 = Color.parseColor(palette.background)
        val bg2 = Color.parseColor(palette.bg2)
        val primaryText = Color.parseColor(palette.primaryText)
        val secondaryText = Color.parseColor(palette.secondaryText)
        val accent = Color.parseColor(palette.accent)
        val border = Color.parseColor(palette.border)

        heroCard?.background = UiStyle.gradientBox(ctx, bg1, bg2, 24f, border, 1f)
        heroStatusPill?.background = UiStyle.roundedBox(ctx, UiStyle.withAlpha(accent, 42), 999f)
        heroStatusPill?.setTextColor(accent)
        heroTimerPill?.background = UiStyle.roundedBox(ctx, UiStyle.withAlpha(primaryText, 24), 999f)
        heroTimerPill?.setTextColor(primaryText)
        currentView?.setTextColor(primaryText)
        currentMetaView?.setTextColor(secondaryText)
        nextView?.setTextColor(secondaryText)

        val fmt = DateTimeFormatter.ofPattern("HH:mm")
        val now = LocalTime.now()
        val todaySlots = schedule.getAsJsonObject("timetable")?.getAsJsonArray(todayDay.toString())
        var currentTitle: String? = null
        var currentMeta: String? = null
        var nextLabel: String? = null
        var remainingMin: Long? = null

        for (i in 0 until slots.size()) {
            val slot = slots[i].asJsonObject
            val startStr = slot.get("start")?.asString ?: continue
            val endStr = slot.get("end")?.asString ?: continue
            val start = runCatching { LocalTime.parse(startStr, fmt) }.getOrNull() ?: continue
            val end = runCatching { LocalTime.parse(endStr, fmt) }.getOrNull() ?: continue
            val id = if (todaySlots != null && i < todaySlots.size()) todaySlots[i].takeUnless { it.isJsonNull }?.asString else null
            val subject = id?.let { subjectById[it] } ?: continue
            val name = subject.get("name")?.asString ?: "Заняття ${i + 1}"
            val details = listOfNotNull(
                if (showRooms) subject.get("room")?.asString?.takeIf { it.isNotBlank() } else null,
                if (showTeachers) subject.get("teacher")?.asString?.takeIf { it.isNotBlank() } else null
            ).joinToString(" · ")
            if (!now.isBefore(start) && now.isBefore(end)) {
                currentTitle = name
                currentMeta = "$startStr–$endStr" + if (details.isNotBlank()) " · $details" else ""
                remainingMin = Duration.between(now, end).toMinutes().coerceAtLeast(1)
            } else if (now.isBefore(start) && nextLabel == null) {
                nextLabel = "$name ($startStr)" + if (details.isNotBlank()) " · $details" else ""
                if (remainingMin == null) remainingMin = Duration.between(now, start).toMinutes().coerceAtLeast(1)
            }
        }

        val inBreak = schedule.getAsJsonArray("breaks")?.any { element ->
            if (!element.isJsonObject) false else {
                val b = element.asJsonObject
                val s = b.get("start")?.asString?.let { runCatching { LocalTime.parse(it, fmt) }.getOrNull() }
                val e = b.get("end")?.asString?.let { runCatching { LocalTime.parse(it, fmt) }.getOrNull() }
                s != null && e != null && !now.isBefore(s) && now.isBefore(e)
            }
        } ?: false

        when {
            currentTitle != null -> {
                heroStatusPill?.text = "● ЗАРАЗ ТРИВАЄ"
                currentView?.text = currentTitle
                currentMetaView?.text = currentMeta
                heroTimerPill?.visibility = View.VISIBLE
                heroTimerPill?.text = "⏱ ${remainingMin} хв"
            }
            inBreak -> {
                heroStatusPill?.text = "☕ ПЕРЕРВА"
                currentView?.text = "Перепочинь перед наступною парою"
                currentMetaView?.text = nextLabel?.let { "Готуйся: $it" } ?: ""
                heroTimerPill?.visibility = if (remainingMin != null) View.VISIBLE else View.GONE
                heroTimerPill?.text = remainingMin?.let { "через $it хв" } ?: ""
            }
            nextLabel != null -> {
                heroStatusPill?.text = "⏭ ПОПЕРЕДУ"
                currentView?.text = nextLabel
                currentMetaView?.text = "Скоро початок занять"
                heroTimerPill?.visibility = if (remainingMin != null) View.VISIBLE else View.GONE
                heroTimerPill?.text = remainingMin?.let { "через $it хв" } ?: ""
            }
            else -> {
                heroStatusPill?.text = "✨ ВІЛЬНИЙ ЧАС"
                currentView?.text = "На сьогодні заняття завершені"
                currentMetaView?.text = "Переглянь розклад інших днів нижче"
                heroTimerPill?.visibility = View.GONE
            }
        }
        nextView?.text = if (currentTitle != null) {
            "Далі: ${nextLabel ?: "кінець навчального дня"}"
        } else {
            ""
        }
        nextView?.visibility = if (nextView?.text.isNullOrBlank()) View.GONE else View.VISIBLE

        weekToggleRow?.visibility = if (alternatingWeeks) View.VISIBLE else View.GONE
        if (alternatingWeeks) {
            btnWeek1?.alpha = if (selectedWeek == 1) 1f else 0.55f
            btnWeek2?.alpha = if (selectedWeek == 2) 1f else 0.55f
        }

        renderDayChips(activeDays, todayDay, accent, surface, outline, onSurface)
        renderLessonsForDay(schedule, slots, subjectById, showRooms, showTeachers, todayDay, fmt, now, surface, outline, onSurface, onMuted, accent)
        renderSubjectLinks(subjects, activity.store.getSubjectExtras(), surface, outline, onSurface, onMuted, accent)
    }

    private fun renderDayChips(
        activeDays: List<Int>,
        todayDay: Int,
        accent: Int,
        surface: Int,
        outline: Int,
        onSurface: Int
    ) {
        val row = dayChipsRow ?: return
        row.removeAllViews()
        val ctx = requireContext()
        val names = listOf("Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб")
        val ordered = activeDays.sortedBy { if (it == 0) 7 else it }
        ordered.forEach { day ->
            val isSelected = day == selectedDay
            val chip = TextView(ctx).apply {
                text = if (day == todayDay) "${names[day]} •" else names[day]
                textSize = 13f
                setTypeface(typeface, Typeface.BOLD)
                gravity = Gravity.CENTER
                setPadding(UiStyle.dp(ctx, 16f), UiStyle.dp(ctx, 9f), UiStyle.dp(ctx, 16f), UiStyle.dp(ctx, 9f))
                setTextColor(if (isSelected) Color.WHITE else onSurface)
                background = UiStyle.roundedBox(
                    ctx,
                    if (isSelected) accent else surface,
                    999f,
                    if (isSelected) null else outline,
                    1f
                )
                setOnClickListener {
                    selectedDay = day
                    refresh()
                }
            }
            val lp = LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = UiStyle.dp(ctx, 8f)
            }
            row.addView(chip, lp)
        }
        val fullNames = listOf("Неділя", "Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця", "Субота")
        dayListTitle?.text = "Заняття · ${fullNames.getOrElse(selectedDay) { "" }}"
    }

    private fun renderLessonsForDay(
        schedule: JsonObject,
        slots: JsonArray,
        subjectById: Map<String, JsonObject>,
        showRooms: Boolean,
        showTeachers: Boolean,
        todayDay: Int,
        fmt: DateTimeFormatter,
        now: LocalTime,
        surface: Int,
        outline: Int,
        onSurface: Int,
        onMuted: Int,
        accent: Int
    ) {
        val container = lessonsContainer ?: return
        container.removeAllViews()
        val ctx = requireContext()
        val tableKey = if (selectedWeek == 2 && schedule.has("timetableB")) "timetableB" else "timetable"
        val daySlots = schedule.getAsJsonObject(tableKey)?.getAsJsonArray(selectedDay.toString())

        if (slots.size() == 0) {
            container.addView(TextView(ctx).apply {
                text = "Розклад дзвінків не задано"
                setTextColor(onMuted)
            })
            return
        }

        for (i in 0 until slots.size()) {
            val slot = slots[i].asJsonObject
            val startStr = slot.get("start")?.asString.orEmpty()
            val endStr = slot.get("end")?.asString.orEmpty()
            val id = if (daySlots != null && i < daySlots.size()) daySlots[i].takeUnless { it.isJsonNull }?.asString else null
            val subject = id?.let { subjectById[it] }
            val start = runCatching { LocalTime.parse(startStr, fmt) }.getOrNull()
            val end = runCatching { LocalTime.parse(endStr, fmt) }.getOrNull()
            val isNow = selectedDay == todayDay && start != null && end != null && !now.isBefore(start) && now.isBefore(end)
            val subjColor = UiStyle.parseColorSafe(subject?.get("color")?.asString, accent)

            val card = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(UiStyle.dp(ctx, 14f), UiStyle.dp(ctx, 12f), UiStyle.dp(ctx, 14f), UiStyle.dp(ctx, 12f))
                background = UiStyle.roundedBox(
                    ctx,
                    if (isNow) UiStyle.withAlpha(subjColor, 26) else surface,
                    18f,
                    if (isNow) subjColor else outline,
                    if (isNow) 1.5f else 1f
                )
            }

            val colorBar = View(ctx).apply {
                background = UiStyle.roundedBox(ctx, if (subject != null) subjColor else outline, 999f)
            }
            card.addView(colorBar, LinearLayout.LayoutParams(UiStyle.dp(ctx, 4f), UiStyle.dp(ctx, 36f)).apply {
                marginEnd = UiStyle.dp(ctx, 12f)
            })

            val timeCol = LinearLayout(ctx).apply {
                orientation = LinearLayout.VERTICAL
            }
            timeCol.addView(TextView(ctx).apply {
                text = startStr
                textSize = 13f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(onSurface)
            })
            timeCol.addView(TextView(ctx).apply {
                text = endStr
                textSize = 11.5f
                setTextColor(onMuted)
            })
            card.addView(timeCol, LinearLayout.LayoutParams(UiStyle.dp(ctx, 50f), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = UiStyle.dp(ctx, 10f)
            })

            val infoCol = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
            infoCol.addView(TextView(ctx).apply {
                text = subject?.get("name")?.asString ?: "Вікно (без пари)"
                textSize = 15f
                setTypeface(typeface, if (subject != null) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(if (subject != null) onSurface else onMuted)
            })
            val meta = listOfNotNull(
                if (showRooms) subject?.get("room")?.asString?.takeIf { it.isNotBlank() }?.let { "ауд. $it" } else null,
                if (showTeachers) subject?.get("teacher")?.asString?.takeIf { it.isNotBlank() } else null
            ).joinToString(" · ")
            if (meta.isNotBlank()) {
                infoCol.addView(TextView(ctx).apply {
                    text = meta
                    textSize = 12.5f
                    setTextColor(onMuted)
                })
            }
            card.addView(infoCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

            if (isNow) {
                card.addView(TextView(ctx).apply {
                    text = "ЗАРАЗ"
                    textSize = 10.5f
                    setTypeface(typeface, Typeface.BOLD)
                    setTextColor(subjColor)
                    setPadding(UiStyle.dp(ctx, 8f), UiStyle.dp(ctx, 4f), UiStyle.dp(ctx, 8f), UiStyle.dp(ctx, 4f))
                    background = UiStyle.roundedBox(ctx, UiStyle.withAlpha(subjColor, 30), 999f)
                })
            }

            container.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = UiStyle.dp(ctx, 8f)
            })
        }
    }

    private fun renderSubjectLinks(
        subjects: JsonArray?,
        extras: Map<String, SubjectExtra>,
        surface: Int,
        outline: Int,
        onSurface: Int,
        onMuted: Int,
        accent: Int
    ) {
        val container = subjectLinks ?: return
        container.removeAllViews()
        val ctx = requireContext()
        subjects?.forEach { element ->
            if (!element.isJsonObject) return@forEach
            val subject = element.asJsonObject
            val id = subject.get("id")?.asString ?: subject.get("name")?.asString.orEmpty()
            val name = subject.get("name")?.asString ?: id
            val extra = extras[id]
            val url = extra?.url?.takeIf { it.startsWith("https://", true) || it.startsWith("http://", true) }
                ?: subject.get("url")?.asString?.takeIf { it.startsWith("https://", true) || it.startsWith("http://", true) }
            val note = extra?.notes?.takeIf { it.isNotBlank() } ?: subject.get("note")?.asString.orEmpty()
            val room = subject.get("room")?.asString.orEmpty()
            val subjColor = UiStyle.parseColorSafe(subject.get("color")?.asString, accent)

            val card = LinearLayout(ctx).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(UiStyle.dp(ctx, 14f), UiStyle.dp(ctx, 12f), UiStyle.dp(ctx, 12f), UiStyle.dp(ctx, 12f))
                background = UiStyle.roundedBox(ctx, surface, 18f, outline, 1f)
            }
            val dot = View(ctx).apply {
                background = UiStyle.roundedBox(ctx, subjColor, 999f)
            }
            card.addView(dot, LinearLayout.LayoutParams(UiStyle.dp(ctx, 10f), UiStyle.dp(ctx, 10f)).apply {
                marginEnd = UiStyle.dp(ctx, 12f)
            })

            val details = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL }
            details.addView(TextView(ctx).apply {
                text = if (room.isNotBlank()) "$name · $room" else name
                textSize = 14.5f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(onSurface)
            })
            if (note.isNotBlank()) {
                details.addView(TextView(ctx).apply {
                    text = note
                    textSize = 12.5f
                    setTextColor(onMuted)
                })
            }
            if (url != null) {
                details.addView(TextView(ctx).apply {
                    text = "↗ Відкрити посилання"
                    textSize = 12.5f
                    setTypeface(typeface, Typeface.BOLD)
                    setTextColor(subjColor)
                    setPadding(0, UiStyle.dp(ctx, 4f), 0, 0)
                    setOnClickListener {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    }
                })
            }
            card.addView(details, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            val btnBg = UiStyle.withAlpha(subjColor, 32)
            card.addView(UiStyle.tonalButton(ctx, "Змінити", btnBg, subjColor).apply {
                setOnClickListener { editSubjectLink(id, name, extra, subject) }
            })
            container.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = UiStyle.dp(ctx, 8f)
            })
        }
    }

    private fun editSubjectLink(
        subjectId: String,
        subjectName: String,
        extra: SubjectExtra?,
        subject: JsonObject
    ) {
        val urlInput = TextInputEditText(requireContext()).apply {
            hint = "https://…"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setText(extra?.url ?: subject.get("url")?.asString.orEmpty())
        }
        val noteInput = TextInputEditText(requireContext()).apply {
            hint = "Нотатка або посилання на Zoom/Classroom"
            setText(extra?.notes ?: subject.get("note")?.asString.orEmpty())
        }
        val fields = LinearLayout(requireContext()).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(UiStyle.dp(requireContext(), 20f), UiStyle.dp(requireContext(), 8f), UiStyle.dp(requireContext(), 20f), 0)
            addView(urlInput)
            addView(noteInput)
        }
        AlertDialog.Builder(requireContext())
            .setTitle(subjectName)
            .setView(fields)
            .setPositiveButton("Зберегти") { _, _ ->
                val url = urlInput.text?.toString()?.trim().orEmpty()
                if (url.isNotEmpty() && !url.startsWith("https://", true) && !url.startsWith("http://", true)) {
                    Toast.makeText(requireContext(), "Посилання має починатися з http:// або https://", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val store = (activity as MainActivity).store
                val extras = store.getSubjectExtras()
                val updated = extras[subjectId] ?: SubjectExtra()
                updated.url = url.takeIf { it.isNotBlank() }
                val note = noteInput.text?.toString()?.trim().orEmpty()
                updated.notes = note.takeIf { it.isNotBlank() }
                extras[subjectId] = updated
                store.saveSubjectExtras(extras)
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(requireContext())
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }
}

package com.studentplanner.widget

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Intent
import android.app.DatePickerDialog
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import androidx.core.view.doOnLayout
import androidx.core.view.updateLayoutParams
import androidx.core.view.updatePadding
import androidx.fragment.app.Fragment
import com.google.gson.JsonArray
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.android.material.button.MaterialButton
import com.google.android.material.textfield.TextInputEditText
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.TextStyle
import java.util.UUID

class ScheduleFragment : Fragment(), Refreshable {

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
        return inflater.inflate(R.layout.fragment_schedule, container, false)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        view.findViewById<MaterialButton>(R.id.btn_prev_day).setOnClickListener { navigate(-1) }
        view.findViewById<MaterialButton>(R.id.btn_next_day).setOnClickListener { navigate(1) }
        view.findViewById<MaterialButton>(R.id.btn_edit_timetable).setOnClickListener { editTimetable() }
        view.findViewById<MaterialButton>(R.id.btn_manage_subjects).setOnClickListener { manageSubjects() }
        view.findViewById<MaterialButton>(R.id.btn_edit_bell_times).setOnClickListener { editBellTimes() }
        view.findViewById<MaterialButton>(R.id.btn_edit_exceptions).setOnClickListener { pickExceptionDate() }
        view.findViewById<MaterialButton>(R.id.btn_today).setOnClickListener {
            val activity = activity as? MainActivity ?: return@setOnClickListener
            activity.store.scheduleDate = null
            refresh()
        }
        view.findViewById<MaterialButton>(R.id.btn_import_schedule).setOnClickListener {
            (activity as? MainActivity)?.importFromClipboard()
        }
        view.findViewById<MaterialButton>(R.id.btn_share_schedule).setOnClickListener {
            (activity as? MainActivity)?.sharePreset()
        }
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
        refresh()
    }

    private fun navigate(direction: Int) {
        val activity = activity as? MainActivity ?: return
        val store = activity.store
        val today = LocalDate.now()
        val current = store.scheduleDate ?: today
        val target = current.plusDays(direction.toLong())
        store.scheduleDate = if (target == today) null else target
        refresh()
    }

    private fun editTimetable() {
        val store = (activity as? MainActivity)?.store ?: return
        val config = store.rawConfig ?: return showNoConfig()
        val schedule = config.getAsJsonObject("schedule") ?: return showNoConfig()
        val activeDays = schedule.getAsJsonArray("activeDays")
            ?.mapNotNull { it.takeIf { value -> value.isJsonPrimitive }?.asInt }
            ?.toMutableSet() ?: mutableSetOf()
        val order = listOf(1, 2, 3, 4, 5, 6, 0)
        val labels = order.map { dow ->
            val date = LocalDate.of(2026, 1, 4).plusDays(dow.toLong())
            val status = if (dow in activeDays) "✓" else "—"
            "${date.dayOfWeek.getDisplayName(TextStyle.FULL, AppStrings.locale(store.language))} · $status"
        }.toTypedArray()

        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.t(store.language, "selectDay"))
            .setItems(labels) { _, index -> editDayOptions(store, order[index]) }
            .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
            .show()
    }

    private fun editDayOptions(store: ConfigStore, dow: Int) {
        val config = store.rawConfig ?: return
        val schedule = config.getAsJsonObject("schedule") ?: return
        val activeDays = schedule.getAsJsonArray("activeDays")
            ?.mapNotNull { it.takeIf { value -> value.isJsonPrimitive }?.asInt }
            ?.toMutableSet() ?: mutableSetOf()
        val date = LocalDate.of(2026, 1, 4).plusDays(dow.toLong())
        val dayName = date.dayOfWeek.getDisplayName(TextStyle.FULL, AppStrings.locale(store.language))
        val toggleLabel = AppStrings.t(store.language, if (dow in activeDays) "dayOffSwitch" else "dayActive")
        val actions = arrayOf(AppStrings.t(store.language, "editLessons"), toggleLabel)
        AlertDialog.Builder(requireContext())
            .setTitle(dayName)
            .setItems(actions) { _, which ->
                if (which == 0) {
                    editDayTimetable(store, schedule, dow)
                } else {
                    if (dow in activeDays) activeDays.remove(dow) else activeDays.add(dow)
                    val array = JsonArray()
                    activeDays.sorted().forEach { array.add(it) }
                    schedule.add("activeDays", array)
                    saveSchedule(store, config, "timetableUpdated")
                }
            }
            .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
            .show()
    }

    private fun editDayTimetable(store: ConfigStore, schedule: JsonObject, dow: Int) {
        val slots = schedule.getAsJsonArray("slots") ?: JsonArray()
        val subjects = schedule.getAsJsonArray("subjects") ?: JsonArray()
        if (slots.size() == 0) {
            Toast.makeText(requireContext(), AppStrings.t(store.language, "noData"), Toast.LENGTH_SHORT).show()
            return
        }
        val subjectOptions = subjects.mapNotNull { element ->
            if (!element.isJsonObject) return@mapNotNull null
            val subject = element.asJsonObject
            val id = subject.get("id")?.takeIf { it.isJsonPrimitive }?.asString
                ?: subject.get("name")?.takeIf { it.isJsonPrimitive }?.asString
                ?: return@mapNotNull null
            val name = subject.get("name")?.takeIf { it.isJsonPrimitive }?.asString ?: id
            id to name
        }
        if (subjectOptions.isEmpty()) {
            Toast.makeText(requireContext(), AppStrings.t(store.language, "noSubjects"), Toast.LENGTH_SHORT).show()
            return
        }
        val dayKey = dow.toString()
        val timetable = schedule.getAsJsonObject("timetable") ?: JsonObject()
        val oldPlan = timetable.getAsJsonArray(dayKey) ?: JsonArray()
        val selected = MutableList<String?>(slots.size()) { index ->
            oldPlan.takeIf { index < it.size() }?.get(index)
                ?.takeIf { it.isJsonPrimitive && !it.isJsonNull }?.asString
        }
        val choices = (listOf("—") + subjectOptions.map { it.second }).toTypedArray()

        fun editSlot(index: Int) {
            if (index >= slots.size()) {
                val updatedPlan = JsonArray()
                selected.forEach { id -> if (id == null) updatedPlan.add(JsonNull.INSTANCE) else updatedPlan.add(id) }
                timetable.add(dayKey, updatedPlan)
                schedule.add("timetable", timetable)
                saveSchedule(store, store.rawConfig ?: return, "timetableUpdated")
                return
            }
            val slot = slots[index].takeIf { it.isJsonObject }?.asJsonObject ?: run {
                editSlot(index + 1)
                return
            }
            val number = slot.get("slot")?.takeIf { it.isJsonPrimitive }?.asInt ?: index + 1
            val start = slot.get("start")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
            val end = slot.get("end")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
            val current = subjectOptions.indexOfFirst { it.first == selected[index] } + 1
            AlertDialog.Builder(requireContext())
                .setTitle("#$number · $start–$end")
                .setSingleChoiceItems(choices, current) { dialog, choice ->
                    selected[index] = if (choice == 0) null else subjectOptions[choice - 1].first
                    dialog.dismiss()
                    editSlot(index + 1)
                }
                .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
                .show()
        }
        editSlot(0)
    }

    private fun manageSubjects() {
        val store = (activity as? MainActivity)?.store ?: return
        val config = store.rawConfig ?: return showNoConfig()
        val schedule = config.getAsJsonObject("schedule") ?: return showNoConfig()
        val subjects = schedule.getAsJsonArray("subjects") ?: JsonArray()
        val entries = subjects.mapNotNull { element ->
            if (element.isJsonObject) element.asJsonObject.get("name")?.asString else null
        }.toMutableList()
        entries.add("+ ${AppStrings.t(store.language, "add")}")
        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.t(store.language, "manageSubjects"))
            .setItems(entries.toTypedArray()) { _, index ->
                if (index == subjects.size()) {
                    editSubject(store, config, schedule, null)
                } else {
                    val subject = subjects[index].asJsonObject
                    val actions = arrayOf(
                        AppStrings.t(store.language, "edit"),
                        AppStrings.t(store.language, "delete")
                    )
                    AlertDialog.Builder(requireContext())
                        .setTitle(subject.get("name")?.asString.orEmpty())
                        .setItems(actions) { _, action ->
                            if (action == 0) editSubject(store, config, schedule, subject)
                            else AlertDialog.Builder(requireContext())
                                .setMessage(AppStrings.t(store.language, "deleteSubjectConfirm"))
                                .setPositiveButton(AppStrings.t(store.language, "delete")) { _, _ ->
                                    deleteSubject(store, config, schedule, subject)
                                }
                                .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
                                .show()
                        }
                        .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
                        .show()
                }
            }
            .setNegativeButton(AppStrings.t(store.language, "close"), null)
            .show()
    }

    private fun editSubject(store: ConfigStore, config: JsonObject, schedule: JsonObject, existing: JsonObject?) {
        val lang = store.language
        fun input(hintText: String, value: String, type: Int = InputType.TYPE_CLASS_TEXT) =
            TextInputEditText(requireContext()).apply {
                hint = hintText
                inputType = type
                setText(value)
            }

        val name = input(AppStrings.t(lang, "subjectName"), existing?.get("name")?.asString.orEmpty())
        val teacher = input(AppStrings.t(lang, "teacher"), existing?.get("teacher")?.asString.orEmpty())
        val room = input(AppStrings.t(lang, "room"), existing?.get("room")?.asString.orEmpty())
        val url = input(
            AppStrings.t(lang, "urlHint"),
            existing?.get("url")?.asString.orEmpty(),
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        )
        val note = input(AppStrings.t(lang, "noteHint"), existing?.get("note")?.asString.orEmpty())
        val fields = LinearLayout(requireContext()).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), 0)
            listOf(name, teacher, room, url, note).forEach { addView(it) }
        }
        val builder = AlertDialog.Builder(requireContext())
            .setTitle(existing?.get("name")?.asString ?: AppStrings.t(lang, "add"))
            .setView(fields)
            .setPositiveButton(AppStrings.t(lang, "save"), null)
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
        if (existing != null) {
            builder.setNeutralButton(AppStrings.t(lang, "delete")) { _, _ ->
                deleteSubject(store, config, schedule, existing)
            }
        }
        val dialog = builder.create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val subjectName = name.text?.toString()?.trim().orEmpty()
                val subjectUrl = url.text?.toString()?.trim().orEmpty()
                if (subjectName.isBlank()) {
                    name.error = AppStrings.t(lang, "subjectName")
                    return@setOnClickListener
                }
                if (subjectUrl.isNotBlank() &&
                    !subjectUrl.startsWith("https://", true) &&
                    !subjectUrl.startsWith("http://", true)
                ) {
                    url.error = AppStrings.t(lang, "invalidUrl")
                    return@setOnClickListener
                }
                val subjects = schedule.getAsJsonArray("subjects")
                    ?: JsonArray().also { schedule.add("subjects", it) }
                val subject = existing ?: JsonObject().apply {
                    addProperty("id", java.util.UUID.randomUUID().toString())
                    addProperty("color", ThemePalettes.accentColor(store.accent))
                    subjects.add(this)
                }
                subject.addProperty("name", subjectName)
                subject.addProperty("teacher", teacher.text?.toString()?.trim().orEmpty())
                subject.addProperty("room", room.text?.toString()?.trim().orEmpty())
                subject.addProperty("url", subjectUrl)
                subject.addProperty("note", note.text?.toString()?.trim().orEmpty())
                if (existing != null && !subjects.contains(existing)) subjects.add(existing)
                val subjectId = subject.get("id")?.asString ?: subjectName
                val extras = store.getSubjectExtras()
                val extra = extras[subjectId] ?: SubjectExtra()
                extra.url = subjectUrl.takeIf { it.isNotBlank() }
                extra.notes = note.text?.toString()?.trim()?.takeIf { it.isNotBlank() }
                extras[subjectId] = extra
                store.saveSubjectExtras(extras)
                saveSchedule(store, config, "subjectsUpdated")
                dialog.dismiss()
            }
        }
        dialog.show()
    }

    private fun deleteSubject(store: ConfigStore, config: JsonObject, schedule: JsonObject, subject: JsonObject) {
        val id = subject.get("id")?.takeIf { it.isJsonPrimitive }?.asString
            ?: subject.get("name")?.takeIf { it.isJsonPrimitive }?.asString
            ?: return
        val oldSubjects = schedule.getAsJsonArray("subjects") ?: JsonArray()
        val keptSubjects = JsonArray()
        oldSubjects.forEach { element ->
            val candidateId = if (element.isJsonObject) {
                element.asJsonObject.get("id")?.asString ?: element.asJsonObject.get("name")?.asString
            } else null
            if (candidateId != id) keptSubjects.add(element)
        }
        schedule.add("subjects", keptSubjects)
        listOf("timetable", "timetableB").forEach { key ->
            val timetable = schedule.getAsJsonObject(key) ?: return@forEach
            timetable.entrySet().forEach { (_, planElement) ->
                if (planElement.isJsonArray) {
                    val plan = planElement.asJsonArray
                    for (index in 0 until plan.size()) {
                        if (plan[index].isJsonPrimitive && plan[index].asString == id) plan.set(index, JsonNull.INSTANCE)
                    }
                }
            }
        }
        store.getSubjectExtras().also { extras ->
            extras.remove(id)
            store.saveSubjectExtras(extras)
        }
        store.getSubjectAttendance().also { attendance ->
            attendance.remove(id)
            store.saveSubjectAttendance(attendance)
        }
        saveSchedule(store, config, "subjectsUpdated")
    }

    private fun editBellTimes() {
        val store = (activity as? MainActivity)?.store ?: return
        val config = store.rawConfig ?: return showNoConfig()
        val schedule = config.getAsJsonObject("schedule") ?: return showNoConfig()
        val slots = schedule.getAsJsonArray("slots") ?: JsonArray()
        if (slots.size() == 0) return showNoConfig()
        val editedTimes = MutableList(slots.size()) { index ->
            val slot = slots[index].takeIf { it.isJsonObject }?.asJsonObject
            (slot?.get("start")?.asString.orEmpty()) to (slot?.get("end")?.asString.orEmpty())
        }

        fun editSlot(index: Int) {
            if (index >= slots.size()) {
                slots.forEachIndexed { slotIndex, element ->
                    if (element.isJsonObject) {
                        element.asJsonObject.addProperty("start", editedTimes[slotIndex].first)
                        element.asJsonObject.addProperty("end", editedTimes[slotIndex].second)
                    }
                }
                schedule.add("slots", slots)
                saveSchedule(store, config, "timetableUpdated")
                return
            }
            val slot = slots[index].takeIf { it.isJsonObject }?.asJsonObject ?: run {
                editSlot(index + 1)
                return
            }
            val start = TextInputEditText(requireContext()).apply {
                hint = "08:30"
                setText(editedTimes[index].first)
            }
            val end = TextInputEditText(requireContext()).apply {
                hint = "09:15"
                setText(editedTimes[index].second)
            }
            val fields = LinearLayout(requireContext()).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(24), dp(8), dp(24), 0)
                addView(start)
                addView(end)
            }
            val number = slot.get("slot")?.asInt ?: index + 1
            AlertDialog.Builder(requireContext())
                .setTitle("#$number")
                .setView(fields)
                .setPositiveButton(AppStrings.t(store.language, "save")) { _, _ ->
                    val startTime = runCatching { LocalTime.parse(start.text?.toString()?.trim()) }.getOrNull()
                    val endTime = runCatching { LocalTime.parse(end.text?.toString()?.trim()) }.getOrNull()
                    if (startTime == null || endTime == null || !endTime.isAfter(startTime)) {
                        Toast.makeText(requireContext(), AppStrings.t(store.language, "invalidTime"), Toast.LENGTH_SHORT).show()
                        return@setPositiveButton
                    }
                    editedTimes[index] = startTime.toString().take(5) to endTime.toString().take(5)
                    editSlot(index + 1)
                }
                .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
                .show()
        }
        editSlot(0)
    }

    private fun pickExceptionDate() {
        val store = (activity as? MainActivity)?.store ?: return
        val today = LocalDate.now()
        DatePickerDialog(
            requireContext(),
            { _, year, month, dayOfMonth -> editDateException(store, LocalDate.of(year, month + 1, dayOfMonth)) },
            today.year,
            today.monthValue - 1,
            today.dayOfMonth
        ).show()
    }

    private fun editDateException(store: ConfigStore, date: LocalDate) {
        val config = store.rawConfig ?: return showNoConfig()
        val schedule = config.getAsJsonObject("schedule") ?: return showNoConfig()
        val overrides = schedule.getAsJsonObject("overrides") ?: JsonObject()
        val iso = date.toString()
        val existing = overrides.getAsJsonObject(iso)
        val labels = arrayOf(
            AppStrings.t(store.language, "dayOffSwitch"),
            AppStrings.t(store.language, "editLessons"),
            AppStrings.t(store.language, "resetDateOverride")
        )
        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.fullDate(store.language, date))
            .setItems(labels) { _, action ->
                when (action) {
                    0 -> {
                        overrides.add(iso, JsonObject().apply {
                            addProperty("isDayOff", true)
                            add("slots", JsonObject())
                        })
                        schedule.add("overrides", overrides)
                        saveSchedule(store, config, "timetableUpdated")
                    }
                    1 -> editExceptionSlot(store, config, schedule, overrides, iso, existing)
                    2 -> {
                        overrides.remove(iso)
                        schedule.add("overrides", overrides)
                        saveSchedule(store, config, "timetableUpdated")
                    }
                }
            }
            .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
            .show()
    }

    private fun editExceptionSlot(
        store: ConfigStore,
        config: JsonObject,
        schedule: JsonObject,
        overrides: JsonObject,
        iso: String,
        existing: JsonObject?
    ) {
        val slots = schedule.getAsJsonArray("slots") ?: JsonArray()
        if (slots.size() == 0) return showNoConfig()
        val labels = slots.mapIndexed { index, element ->
            val slot = element.takeIf { it.isJsonObject }?.asJsonObject
            val number = slot?.get("slot")?.asInt ?: index + 1
            val times = "${slot?.get("start")?.asString.orEmpty()}–${slot?.get("end")?.asString.orEmpty()}"
            "#$number · $times"
        }.toTypedArray()
        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.t(store.language, "editLessons"))
            .setItems(labels) { _, index ->
                val slot = slots[index].takeIf { it.isJsonObject }?.asJsonObject ?: return@setItems
                val slotNumber = slot.get("slot")?.asInt ?: index + 1
                val subjects = schedule.getAsJsonArray("subjects") ?: JsonArray()
                val options = subjects.mapNotNull { element ->
                    if (element.isJsonObject) {
                        val subject = element.asJsonObject
                        val id = subject.get("id")?.asString ?: subject.get("name")?.asString ?: return@mapNotNull null
                        val name = subject.get("name")?.asString ?: id
                        id to name
                    } else null
                }
                val choices = (options.map { it.second } + AppStrings.t(store.language, "cancelLesson")).toTypedArray()
                AlertDialog.Builder(requireContext())
                    .setTitle(labels[index])
                    .setItems(choices) pick@{ _, choice ->
                        if (choice == options.size) {
                            cancelLesson(store, LocalDate.parse(iso), slotNumber, CancelLessonSheet.Action.DAY, null)
                            return@pick
                        }
                        val updated = existing?.deepCopy() ?: JsonObject()
                        updated.addProperty("isDayOff", false)
                        val slotOverrides = updated.getAsJsonObject("slots") ?: JsonObject()
                        val slotOverride = JsonObject()
                        val (id, name) = options[choice]
                        val subject = subjects.firstOrNull {
                            it.isJsonObject && (it.asJsonObject.get("id")?.asString ?: it.asJsonObject.get("name")?.asString) == id
                        }?.asJsonObject
                        slotOverride.addProperty("subjectId", id)
                        slotOverride.addProperty("subject", name)
                        slotOverride.addProperty("room", subject?.get("room")?.asString ?: "")
                        slotOverrides.add(slotNumber.toString(), slotOverride)
                        updated.add("slots", slotOverrides)
                        overrides.add(iso, updated)
                        schedule.add("overrides", overrides)
                        saveSchedule(store, config, "timetableUpdated")
                    }
                    .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
                    .show()
            }
            .setNegativeButton(AppStrings.t(store.language, "cancel"), null)
            .show()
    }

    private fun saveSchedule(store: ConfigStore, config: JsonObject, messageKey: String) {
        store.rawConfig = config
        StudentPlannerWidgetProvider.requestUpdate(requireContext())
        (activity as? MainActivity)?.refreshTabsExcept(this)
        refresh()
        Toast.makeText(requireContext(), AppStrings.t(store.language, messageKey), Toast.LENGTH_SHORT).show()
    }

    // ---- Cancelling and restoring lessons -------------------------------------

    /** [row] is the lesson card to collapse; null when the action starts outside the list. */
    private fun cancelLesson(store: ConfigStore, date: LocalDate, slot: Int, action: CancelLessonSheet.Action, row: View?) {
        val config = store.rawConfig ?: return showNoConfig()
        val groupId = UUID.randomUUID().toString()
        val now = System.currentTimeMillis()
        val changed = when (action) {
            CancelLessonSheet.Action.DAY -> LessonCancellation.cancelDay(config, date, slot, groupId, now)
            CancelLessonSheet.Action.WEEK -> LessonCancellation.cancelWeek(config, date, slot, groupId, now)
            CancelLessonSheet.Action.FOREVER -> LessonCancellation.removeForever(config, date, slot)
        }
        if (!changed) {
            Toast.makeText(requireContext(), AppStrings.t(store.language, "lessonGone"), Toast.LENGTH_SHORT).show()
            refresh()
            return
        }
        // Saved and sent to the widget first; the card animation only follows.
        publishSchedule(store, config)
        if (row == null) refresh() else collapse(row) { refresh() }
    }

    private fun restoreLessons(store: ConfigStore, date: LocalDate, lessons: List<CancelledLesson>) {
        val config = store.rawConfig ?: return showNoConfig()
        val restored = lessons.map { LessonCancellation.restore(config, date, it.lesson.slot) }
        if (restored.any { it }) publishSchedule(store, config)
        refresh()
    }

    private fun publishSchedule(store: ConfigStore, config: JsonObject) {
        store.rawConfig = config
        StudentPlannerWidgetProvider.requestUpdate(requireContext())
        (activity as? MainActivity)?.refreshTabsExcept(this)
    }

    private fun collapse(row: View, onEnd: () -> Unit) {
        if (!row.isAttachedToWindow || row.height == 0 || !AppearancePrefs(row.context).animations) return onEnd()
        val height = row.height
        val margin = (row.layoutParams as ViewGroup.MarginLayoutParams).bottomMargin
        ValueAnimator.ofFloat(1f, 0f).apply {
            duration = 220
            addUpdateListener { animator ->
                val value = animator.animatedValue as Float
                row.alpha = value
                row.updateLayoutParams<ViewGroup.MarginLayoutParams> {
                    this.height = (height * value).toInt()
                    bottomMargin = (margin * value).toInt()
                }
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) = onEnd()
            })
            start()
        }
    }

    private fun renderCancelledBar(root: View, store: ConfigStore, day: DaySchedule) {
        val bar = root.findViewById<LinearLayout>(R.id.cancelled_bar)
        val page = root.findViewById<View>(R.id.schedule_page)
        val cancelled = day.cancelled
        CancelLessonSheet.bindBar(bar, store.language, cancelled.size) {
            if (cancelled.size == 1) {
                restoreLessons(store, day.date, cancelled)
            } else {
                CancelLessonSheet.showRestore(requireContext(), store, day.date, cancelled) {
                    restoreLessons(store, day.date, it)
                }
            }
        }
        // Keep the last row scrollable clear of the floating bar.
        page.updatePadding(bottom = dp(24))
        if (cancelled.isNotEmpty()) bar.doOnLayout { page.post { page.updatePadding(bottom = dp(34) + it.height) } }
    }

    private fun showNoConfig() {
        val lang = (activity as? MainActivity)?.store?.language ?: "uk"
        Toast.makeText(requireContext(), AppStrings.t(lang, "noData"), Toast.LENGTH_SHORT).show()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val view = view ?: return
        val store = activity.store
        val lang = store.language
        val configured = store.rawConfig != null
        view.findViewById<View>(R.id.onboarding_card).visibility = if (configured) View.GONE else View.VISIBLE
        view.findViewById<View>(R.id.schedule_content).visibility = if (configured) View.VISIBLE else View.GONE
        view.findViewById<View>(R.id.week_toggle_row).visibility = View.GONE
        view.findViewById<View>(R.id.day_chips_row).visibility = View.GONE
        val today = LocalDate.now()
        val selected = store.scheduleDate ?: today
        val isToday = selected == today
        val day = ScheduleEngine.resolve(store, selected)

        val header = view.findViewById<TextView>(R.id.schedule_header)
        val dateLabel = view.findViewById<TextView>(R.id.schedule_date)
        val summary = view.findViewById<TextView>(R.id.day_summary)
        val currentView = view.findViewById<TextView>(R.id.current_lesson)
        val nextView = view.findViewById<TextView>(R.id.next_lesson)
        val container = view.findViewById<LinearLayout>(R.id.lessons_container)
        val todayButton = view.findViewById<MaterialButton>(R.id.btn_today)

        val group = store.profileString("group")
        view.findViewById<MaterialButton>(R.id.btn_prev_day).contentDescription = AppStrings.t(lang, "prevDay")
        view.findViewById<MaterialButton>(R.id.btn_next_day).contentDescription = AppStrings.t(lang, "nextDay")
        view.findViewById<MaterialButton>(R.id.btn_edit_timetable).text = AppStrings.t(lang, "editTimetable")
        view.findViewById<MaterialButton>(R.id.btn_manage_subjects).text = AppStrings.t(lang, "manageSubjects")
        view.findViewById<MaterialButton>(R.id.btn_edit_bell_times).text = AppStrings.t(lang, "editBellTimes")
        view.findViewById<MaterialButton>(R.id.btn_edit_exceptions).text = AppStrings.t(lang, "editExceptions")
        header.text = if (group.isBlank()) AppStrings.t(lang, "tabSchedule") else "$group · ${AppStrings.t(lang, "tabSchedule")}"
        view.findViewById<TextView>(R.id.schedule_subtitle).text =
            if (isToday) AppStrings.fullDate(lang, today) else AppStrings.fullDate(lang, selected)
        dateLabel.text = AppStrings.fullDate(lang, selected)
        todayButton.text = AppStrings.t(lang, "today")
        todayButton.isEnabled = !isToday
        todayButton.alpha = if (isToday) 0.5f else 1f

        val minutes = day.lessons.sumOf { Duration.between(it.start, it.end).toMinutes() }
        val hours = String.format(AppStrings.locale(lang), "%.1f", minutes / 60.0)
        summary.text = if (day.lessons.isEmpty()) {
            AppStrings.t(lang, if (day.isSchoolDay) "noLessonsDay" else "dayOff")
        } else {
            "${day.lessons.size} ${AppStrings.t(lang, "statsLessons").lowercase(AppStrings.locale(lang))} · " +
                "$hours ${AppStrings.t(lang, "statsHours").lowercase(AppStrings.locale(lang))}"
        }

        if (!isToday) {
            currentView.visibility = View.GONE
            nextView.visibility = View.GONE
        } else {
            currentView.visibility = View.VISIBLE
            nextView.visibility = View.VISIBLE
            val now = LocalTime.now()
            val current = ScheduleEngine.currentLesson(day, now)
            val next = ScheduleEngine.nextLesson(day, now)
            val activeBreak = ScheduleEngine.activeBreak(day, now)
            val accent = accentColor()
            currentView.setTextColor(accent)
            currentView.text = when {
                current != null -> AppStrings.t(lang, "widgetNow", lessonText(current, store))
                activeBreak != null -> AppStrings.t(
                    lang, "widgetBreak",
                    AppStrings.time(activeBreak.start.hour, activeBreak.start.minute, store.use12Hour),
                    AppStrings.time(activeBreak.end.hour, activeBreak.end.minute, store.use12Hour)
                )
                !day.isSchoolDay -> AppStrings.t(lang, "widgetDayOff")
                day.lessons.isEmpty() -> AppStrings.t(lang, "widgetNoLessons")
                else -> AppStrings.t(lang, "widgetFree")
            }
            nextView.text = when {
                current != null -> AppStrings.t(
                    lang, "widgetNext",
                    next?.let { lessonText(it, store) } ?: AppStrings.t(lang, "widgetEndOfDay")
                )
                next != null -> AppStrings.t(lang, "widgetNext", lessonText(next, store))
                else -> AppStrings.t(lang, "widgetEndOfDay")
            }
        }

        renderCancelledBar(view, store, day)
        container.removeAllViews()
        if (day.lessons.isEmpty()) {
            container.addView(placeholderRow(AppStrings.t(lang, if (day.isSchoolDay) "noLessonsDay" else "dayOff")))
        } else {
            val now = LocalTime.now()
            day.lessons.forEachIndexed { index, lesson ->
                val isCurrent = isToday && !now.isBefore(lesson.start) && now.isBefore(lesson.end)
                container.addView(
                    lessonRow(lesson, isCurrent, store, onCancel = { row ->
                        CancelLessonSheet.show(requireContext(), store, lesson, selected, isToday) { action ->
                            cancelLesson(store, selected, lesson.slot, action, row)
                        }
                    }) {
                        val subject = lesson.subjectId?.let { ScheduleEngine.subjects(store)[it] }
                        if (subject != null) {
                            editSubjectLink(
                                lesson.subjectId,
                                lesson.name,
                                store.getSubjectExtras()[lesson.subjectId],
                                subject
                            )
                        }
                    }
                )
                if (index < day.lessons.size - 1) {
                    val nextLesson = day.lessons[index + 1]
                    val brk = day.breaks.firstOrNull {
                        !it.start.isBefore(lesson.end) && !it.end.isAfter(nextLesson.start)
                    }
                    if (brk != null) {
                        val label = AppStrings.t(
                            lang, "widgetBreak",
                            AppStrings.time(brk.start.hour, brk.start.minute, store.use12Hour),
                            AppStrings.time(brk.end.hour, brk.end.minute, store.use12Hour)
                        )
                        container.addView(breakRow(label))
                    }
                }
            }
        }

        renderSubjectLinks(store, lang, view.findViewById(R.id.subject_links))
        StudentPlannerWidgetProvider.requestUpdate(requireContext())
    }

    private fun lessonText(lesson: Lesson, store: ConfigStore): String {
        val details = mutableListOf<String>()
        if (store.showRooms && lesson.room.isNotBlank()) details.add(lesson.room)
        if (store.showTeachers && lesson.teacher.isNotBlank()) details.add(lesson.teacher)
        val suffix = if (details.isEmpty()) "" else " · ${details.joinToString(" · ")}"
        return "${lesson.name}$suffix"
    }

    private fun lessonRow(
        lesson: Lesson,
        isCurrent: Boolean,
        store: ConfigStore,
        onCancel: (View) -> Unit,
        onClick: () -> Unit
    ): View {
        val context = requireContext()
        val accent = accentColor()
        val surface = surfaceColor()
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(10), dp(10), dp(10), dp(10))
            background = if (UiStyle.isApple(context)) {
                // Mini App .card, with the current lesson tinted by the accent.
                val section = UiStyle.surfaceColor(context)
                UiStyle.cardBackground(
                    context,
                    if (isCurrent) ColorUtils.blendARGB(section, accent, 0.12f) else section
                )
            } else {
                WidgetBackground.cardDrawable(
                    ThemePalettes.toHex(if (isCurrent) ColorUtils.blendARGB(surface, accent, 0.14f) else surface),
                    WidgetBackground.radiusDp(store.cardRadius)
                )
            }
            UiStyle.pressable(this)
        }
        val bar = View(context).apply {
            background = UiStyle.roundedBox(context, accent, radiusDp = 2f)
        }
        row.addView(bar, LinearLayout.LayoutParams(dp(3), ViewGroup.LayoutParams.MATCH_PARENT).apply {
            marginEnd = dp(10)
        })
        val timeColumn = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }
        val start = AppStrings.time(lesson.start.hour, lesson.start.minute, store.use12Hour)
        val end = AppStrings.time(lesson.end.hour, lesson.end.minute, store.use12Hour)
        timeColumn.addView(TextView(context).apply {
            text = start
            textSize = 15f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(if (isCurrent) accent else onSurfaceColor())
        })
        timeColumn.addView(TextView(context).apply {
            text = end
            textSize = 11f
            setTextColor(secondaryColor())
        })
        if (AppearancePrefs(context).showLessonTimes) {
            row.addView(timeColumn, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginEnd = dp(10)
            })
        }

        val info = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        info.addView(TextView(context).apply {
            text = lesson.name
            textSize = 16f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(if (isCurrent) accent else onSurfaceColor())
        })
        val details = mutableListOf<String>()
        if (store.showRooms && lesson.room.isNotBlank()) details.add(lesson.room)
        if (store.showTeachers && lesson.teacher.isNotBlank()) details.add(lesson.teacher)
        if (lesson.isOverride) details.add("!")
        if (details.isNotEmpty()) {
            info.addView(TextView(context).apply {
                text = details.joinToString(" · ")
                textSize = 12f
                setTextColor(secondaryColor())
            })
        }
        row.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        if (isCurrent) {
            row.addView(TextView(context).apply {
                text = "▶"
                textSize = 14f
                setTextColor(accent)
            })
        }
        // The 48dp touch target reaches into the card padding, so the ✕ sits in the corner.
        row.clipToPadding = false
        row.addView(
            CancelLessonSheet.closeButton(context, AppStrings.t(store.language, "hideLesson", lesson.name)) { onCancel(row) },
            LinearLayout.LayoutParams(dp(48), dp(48)).apply {
                gravity = Gravity.TOP
                topMargin = -dp(10)
                bottomMargin = -dp(10)
                marginEnd = -dp(10)
            }
        )
        row.setOnClickListener { onClick() }
        val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        params.bottomMargin = dp(8)
        row.layoutParams = params
        return row
    }

    private fun placeholderRow(text: String): View = TextView(requireContext()).apply {
        this.text = text
        textSize = 14f
        setTextColor(secondaryColor())
        setPadding(dp(4), dp(12), dp(4), dp(12))
    }

    private fun breakRow(text: String): View = TextView(requireContext()).apply {
        this.text = text
        textSize = 11f
        setTextColor(secondaryColor())
        setPadding(dp(16), dp(2), dp(4), dp(8))
    }

    private fun renderSubjectLinks(store: ConfigStore, lang: String, container: LinearLayout?) {
        container ?: return
        container.removeAllViews()
        val subjects = store.rawConfig?.let { cfg ->
            cfg.getAsJsonObject("schedule")?.let { schedule ->
                if (schedule.has("subjects") && schedule.get("subjects").isJsonArray) {
                    schedule.getAsJsonArray("subjects")
                } else null
            }
        } ?: return
        val extras = store.getSubjectExtras()
        subjects.forEach { element ->
            if (!element.isJsonObject) return@forEach
            val subject = element.asJsonObject
            val id = subject.get("id")?.asString ?: subject.get("name")?.asString.orEmpty()
            if (id.isBlank()) return@forEach
            val name = subject.get("name")?.asString ?: id
            val extra = extras[id]
            val url = extra?.url?.takeIf { it.startsWith("https://", true) || it.startsWith("http://", true) }
                ?: subject.get("url")?.asString?.takeIf { it.startsWith("https://", true) || it.startsWith("http://", true) }
            val note = extra?.notes?.takeIf { it.isNotBlank() } ?: subject.get("note")?.asString.orEmpty()
            val room = subject.get("room")?.asString.orEmpty()
            val row = LinearLayout(requireContext()).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(dp(14), dp(8), dp(4), dp(8))
                background = UiStyle.cardBackground(requireContext())
            }
            val details = TextView(requireContext()).apply {
                text = buildString {
                    append(name)
                    if (room.isNotBlank()) append(" · $room")
                    if (note.isNotBlank()) append("\n$note")
                    if (url != null) append("\n↗ $url")
                }
                setPadding(0, dp(6), dp(8), dp(6))
                textSize = 13f
                setTextColor(onSurfaceColor())
                if (url != null) {
                    setOnClickListener {
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
                    }
                }
            }
            row.addView(details, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(UiKit.actionButton(requireContext(), AppStrings.t(lang, "edit")) {
                editSubjectLink(id, name, extra, subject)
            })
            val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            params.bottomMargin = dp(6)
            container.addView(row, params)
        }
    }

    private fun editSubjectLink(
        subjectId: String,
        subjectName: String,
        extra: SubjectExtra?,
        subject: com.google.gson.JsonObject
    ) {
        val lang = (activity as? MainActivity)?.store?.language ?: "uk"
        val urlInput = TextInputEditText(requireContext()).apply {
            hint = AppStrings.t(lang, "urlHint")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setText(extra?.url ?: subject.get("url")?.asString.orEmpty())
        }
        val noteInput = TextInputEditText(requireContext()).apply {
            hint = AppStrings.t(lang, "noteHint")
            setText(extra?.notes ?: subject.get("note")?.asString.orEmpty())
        }
        val fields = LinearLayout(requireContext()).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(8), dp(24), 0)
            addView(urlInput)
            addView(noteInput)
        }
        AlertDialog.Builder(requireContext())
            .setTitle(subjectName)
            .setView(fields)
            .setPositiveButton(AppStrings.t(lang, "save")) { _, _ ->
                val url = urlInput.text?.toString()?.trim().orEmpty()
                if (url.isNotEmpty() && !url.startsWith("https://", true) && !url.startsWith("http://", true)) {
                    Toast.makeText(requireContext(), AppStrings.t(lang, "invalidUrl"), Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val store = (activity as? MainActivity)?.store ?: return@setPositiveButton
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
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun dp(value: Int): Int =
        (value * resources.displayMetrics.density).toInt()

    private fun themeColor(attr: Int): Int {
        val typed = TypedValue()
        requireContext().theme.resolveAttribute(attr, typed, true)
        return if (typed.resourceId != 0) {
            ContextCompat.getColor(requireContext(), typed.resourceId)
        } else {
            typed.data
        }
    }

    private fun accentColor(): Int = themeColor(com.google.android.material.R.attr.colorPrimary)

    private fun surfaceColor(): Int = themeColor(com.google.android.material.R.attr.colorSurfaceVariant)

    private fun onSurfaceColor(): Int = themeColor(com.google.android.material.R.attr.colorOnSurface)

    private fun secondaryColor(): Int = themeColor(android.R.attr.textColorSecondary)
}

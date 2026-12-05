package com.studentplanner.widget

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.text.InputType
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
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

class ScheduleFragment : Fragment(), Refreshable {

    private var currentView: TextView? = null
    private var nextView: TextView? = null
    private var header: TextView? = null
    private var subjectLinks: LinearLayout? = null

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View {
        return inflater.inflate(R.layout.fragment_schedule, container, false)
    }

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        header = view.findViewById(R.id.schedule_header)
        currentView = view.findViewById(R.id.current_lesson)
        nextView = view.findViewById(R.id.next_lesson)
        subjectLinks = view.findViewById(R.id.subject_links)
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val cfg = activity.store.rawConfig
        if (cfg == null) {
            currentView?.text = getString(R.string.no_data)
            nextView?.text = ""
            return
        }
        val schedule = cfg.getAsJsonObject("schedule") ?: return
        val slots = schedule.getAsJsonArray("slots") ?: return
        val now = LocalTime.now()
        val fmt = DateTimeFormatter.ofPattern("HH:mm")

        var current: String? = null
        var next: String? = null

        val subjects = schedule.getAsJsonArray("subjects")
        val subjectById = subjects?.mapNotNull { element ->
            if (!element.isJsonObject) null else {
                val json = element.asJsonObject
                (json.get("id")?.asString ?: json.get("name")?.asString.orEmpty()) to json
            }
        }?.toMap().orEmpty()
        val dayOfWeek = LocalDate.now().dayOfWeek.value % 7
        val daySlots = schedule.getAsJsonObject("timetable")?.getAsJsonArray(dayOfWeek.toString())
        val settings = cfg.getAsJsonObject("settings")
        val layout = settings?.getAsJsonObject("layout")
        val showRooms = layout?.get("showRooms")?.asBoolean ?: true
        val showTeachers = layout?.get("showTeachers")?.asBoolean ?: false

        for (i in 0 until slots.size()) {
            val slot = slots[i].asJsonObject
            val start = LocalTime.parse(slot.get("start").asString, fmt)
            val end = LocalTime.parse(slot.get("end").asString, fmt)
            val id = if (daySlots != null && i < daySlots.size()) {
                daySlots[i].takeUnless { it.isJsonNull }?.asString
            } else null
            val subject = id?.let { subjectById[it] }
            val name = subject?.get("name")?.asString ?: "Заняття ${i + 1}"
            val details = listOfNotNull(
                if (showRooms) subject?.get("room")?.asString?.takeIf { it.isNotBlank() } else null,
                if (showTeachers) subject?.get("teacher")?.asString?.takeIf { it.isNotBlank() } else null
            ).joinToString(" · ")
            val label = "$name  ${slot.get("start").asString}–${slot.get("end").asString}" +
                if (details.isNotBlank()) " · $details" else ""
            if (!now.isBefore(start) && now.isBefore(end)) {
                current = label
            } else if (now.isBefore(start) && next == null) {
                next = label
            }
        }
        val breaks = schedule.getAsJsonArray("breaks")
        val inBreak = breaks?.any { element ->
            if (!element.isJsonObject) false else {
                val breakJson = element.asJsonObject
                val start = breakJson.get("start")?.asString?.let { LocalTime.parse(it, fmt) }
                val end = breakJson.get("end")?.asString?.let { LocalTime.parse(it, fmt) }
                start != null && end != null && !now.isBefore(start) && now.isBefore(end)
            }
        } ?: false
        currentView?.text = if (current != null) "Зараз: $current" else if (inBreak) "Зараз: перерва" else "Зараз: вільний час"
        nextView?.text = if (next != null) "Далі: $next" else "Далі: кінець дня"
        header?.text = cfg.getAsJsonObject("profile")?.get("group")?.asString ?: "Розклад"
        renderSubjectLinks(subjects, activity.store.getSubjectExtras())
    }

    private fun renderSubjectLinks(subjects: com.google.gson.JsonArray?, extras: Map<String, SubjectExtra>) {
        val container = subjectLinks ?: return
        container.removeAllViews()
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
            val row = LinearLayout(requireContext()).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(12, 8, 4, 8)
                setBackgroundColor(0x11000000)
            }
            val details = TextView(requireContext()).apply {
                text = buildString {
                    append(name)
                    if (room.isNotBlank()) append(" · $room")
                    if (note.isNotBlank()) append("\n$note")
                    if (url != null) append("\n↗ $url")
                }
                setPadding(0, 8, 8, 8)
                textSize = 14f
                if (url != null) {
                    setOnClickListener {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                    }
                }
            }
            row.addView(details, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(MaterialButton(requireContext()).apply {
                text = "Змінити"
                setOnClickListener { editSubjectLink(id, name, extra, subject) }
            })
            container.addView(row)
        }
    }

    private fun editSubjectLink(
        subjectId: String,
        subjectName: String,
        extra: SubjectExtra?,
        subject: com.google.gson.JsonObject
    ) {
        val urlInput = TextInputEditText(requireContext()).apply {
            hint = "https://…"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setText(extra?.url ?: subject.get("url")?.asString.orEmpty())
        }
        val noteInput = TextInputEditText(requireContext()).apply {
            hint = "Нотатка або аудиторія"
            setText(extra?.notes ?: subject.get("note")?.asString.orEmpty())
        }
        val fields = LinearLayout(requireContext()).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 8, 24, 0)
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

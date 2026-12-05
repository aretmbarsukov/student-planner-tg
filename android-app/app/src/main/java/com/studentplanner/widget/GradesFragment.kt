package com.studentplanner.widget

import android.os.Bundle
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

class GradesFragment : Fragment(), Refreshable {

    private var gpaValue: TextView? = null
    private var gpaTargetLabel: TextView? = null
    private var attendanceValue: TextView? = null
    private var inputTarget: TextInputEditText? = null
    private var inputAttendanceLimit: TextInputEditText? = null
    private var subjectsContainer: LinearLayout? = null
    private var examsList: TextView? = null

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
        inflater.inflate(R.layout.fragment_grades, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        gpaValue = view.findViewById(R.id.gpa_value)
        gpaTargetLabel = view.findViewById(R.id.gpa_target)
        attendanceValue = view.findViewById(R.id.attendance_value)
        inputTarget = view.findViewById(R.id.input_gpa_target)
        inputAttendanceLimit = view.findViewById(R.id.input_attendance_limit)
        subjectsContainer = view.findViewById(R.id.subjects_grades)
        examsList = view.findViewById(R.id.exams_list)
        view.findViewById<MaterialButton>(R.id.btn_add_exam).setOnClickListener { addExam() }

        view.findViewById<MaterialButton>(R.id.btn_present).setOnClickListener {
            val store = (activity as MainActivity).store
            val counts = store.attendance
            counts.present += 1
            store.attendance = counts
            refresh()
            StudentPlannerWidgetProvider.requestUpdate(requireContext())
        }
        view.findViewById<MaterialButton>(R.id.btn_absent).setOnClickListener {
            val store = (activity as MainActivity).store
            val counts = store.attendance
            counts.absent += 1
            store.attendance = counts
            if (counts.absent >= store.attendanceLimit) {
                Toast.makeText(requireContext(), "Увага: досягнуто безпечний ліміт пропусків", Toast.LENGTH_LONG).show()
            }
            refresh()
            StudentPlannerWidgetProvider.requestUpdate(requireContext())
        }
        inputTarget?.setOnFocusChangeListener { _, hasFocus ->
            if (!hasFocus) {
                val value = inputTarget?.text?.toString()?.toDoubleOrNull()
                if (value != null && value in 0.0..10.0) {
                    (activity as MainActivity).store.gpaTarget = value
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                }
            }
        }
        inputAttendanceLimit?.setOnFocusChangeListener { _, hasFocus ->
            if (!hasFocus) {
                val value = inputAttendanceLimit?.text?.toString()?.toIntOrNull()
                if (value != null) {
                    (activity as MainActivity).store.attendanceLimit = value
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                }
            }
        }
        refresh()
    }

    override fun refresh() {
        val store = (activity as? MainActivity)?.store ?: return
        val extras = store.getSubjectExtras()
        val importedGrades = store.rawConfig?.getAsJsonArray("exams")?.mapNotNull { item ->
            if (!item.isJsonObject) null else item.asJsonObject.get("grade")?.asString?.toDoubleOrNull()
        }.orEmpty()
        val allGrades = (extras.values.flatMap { it.grades } + importedGrades).filter { it in 0.0..10.0 }
        val average = allGrades.takeIf { it.isNotEmpty() }?.average()
        gpaValue?.text = if (average != null) "GPA: %.2f".format(average) else "GPA: —"
        val target = store.gpaTarget
        val needed = if (target > 0) (target * (allGrades.size + 1) - allGrades.sum()).coerceAtLeast(0.0) else 0.0
        gpaTargetLabel?.text = when {
            target <= 0 -> "Ціль: не задано"
            needed > 10 -> "Ціль: %.2f · для наступної оцінки потрібно >10".format(target)
            else -> "Ціль: %.2f · наступна оцінка: %.2f".format(target, needed)
        }
        if (inputTarget?.hasFocus() != true) inputTarget?.setText(if (target > 0) "%.2f".format(target) else "")
        val limit = store.attendanceLimit
        if (inputAttendanceLimit?.hasFocus() != true) inputAttendanceLimit?.setText(limit.toString())

        val attendance = store.getSubjectAttendance()
        val present = attendance.values.sumOf { it.present }
        val absent = attendance.values.sumOf { it.absent }
        attendanceValue?.text = "Відвідано: ${present + store.attendance.present} / Пропусків: ${absent + store.attendance.absent}"

        val container = subjectsContainer ?: return
        val exams = store.rawConfig?.getAsJsonArray("exams")?.mapNotNull { item ->
            if (!item.isJsonObject) null else {
                val exam = item.asJsonObject
                val date = exam.get("dateISO")?.asString ?: ""
                if (date >= java.time.LocalDate.now().toString()) {
                    "${exam.get("dateISO")?.asString ?: ""} · ${exam.get("subject")?.asString ?: "Іспит"}"
                } else null
            }
        }.orEmpty()
        examsList?.text = exams.take(5).joinToString("\n").ifBlank { "Немає запланованих іспитів" }
        container.removeAllViews()
        val subjects = store.rawConfig?.getAsJsonObject("schedule")?.getAsJsonArray("subjects") ?: return
        subjects.forEach { element ->
            if (!element.isJsonObject) return@forEach
            val subject = element.asJsonObject
            val id = subject.get("id")?.asString ?: subject.get("name")?.asString ?: return@forEach
            val name = subject.get("name")?.asString ?: id
            val subjectExtra = extras[id] ?: SubjectExtra()
            val counts = attendance[id] ?: Attendance()
            addSubjectRow(container, id, name, subjectExtra, counts, store)
        }
    }

    private fun addSubjectRow(
        container: LinearLayout,
        subjectId: String,
        subjectName: String,
        extra: SubjectExtra,
        counts: Attendance,
        store: ConfigStore
    ) {
        val context = requireContext()
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(12, 12, 12, 12)
            setBackgroundColor(0x11000000)
        }
        val average = extra.grades.takeIf { it.isNotEmpty() }?.average()
        row.addView(TextView(context).apply {
            text = if (average == null) subjectName else "$subjectName · %.2f".format(average)
            textSize = 16f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
        })
        if (extra.grades.isNotEmpty()) {
            row.addView(TextView(context).apply {
                text = "Оцінки: ${extra.grades.joinToString(", ") { "%.1f".format(it) }}"
                textSize = 13f
            })
        }
        row.addView(TextView(context).apply {
            text = "Відвідано: ${counts.present} · Пропусків: ${counts.absent}"
            textSize = 13f
            setTextColor(if (counts.absent >= store.attendanceLimit && store.attendanceLimit > 0) 0xFFD32F2F.toInt() else currentTextColor)
        })
        val actions = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        actions.addView(MaterialButton(context).apply {
            text = "Оцінка +"
            setOnClickListener { addGrade(subjectId) }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(MaterialButton(context).apply {
            text = "+ Присутність"
            setOnClickListener {
                val values = store.getSubjectAttendance()
                val current = values[subjectId] ?: Attendance()
                current.present += 1
                values[subjectId] = current
                store.saveSubjectAttendance(values)
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(context)
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(MaterialButton(context).apply {
            text = "+ Пропуск"
            setOnClickListener {
                val values = store.getSubjectAttendance()
                val current = values[subjectId] ?: Attendance()
                current.absent += 1
                values[subjectId] = current
                store.saveSubjectAttendance(values)
                if (current.absent >= store.attendanceLimit && store.attendanceLimit > 0) {
                    Toast.makeText(context, "Увага: ${subjectName} — досягнуто ліміт пропусків", Toast.LENGTH_LONG).show()
                }
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(context)
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(actions)
        val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        params.bottomMargin = 10
        container.addView(row, params)
    }

    private fun addGrade(subjectId: String) {
        val input = TextInputEditText(requireContext()).apply {
            hint = "0–10"
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        AlertDialog.Builder(requireContext())
            .setTitle("Додати оцінку")
            .setView(input)
            .setPositiveButton("Зберегти") { _, _ ->
                val grade = input.text?.toString()?.toDoubleOrNull()
                if (grade == null || grade !in 0.0..10.0) {
                    Toast.makeText(requireContext(), "Введи оцінку від 0 до 10", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val store = (activity as MainActivity).store
                val extras = store.getSubjectExtras()
                val extra = extras[subjectId] ?: SubjectExtra()
                extra.grades.add(grade)
                extras[subjectId] = extra
                store.saveSubjectExtras(extras)
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(requireContext())
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }

    private fun addExam() {
        val subject = TextInputEditText(requireContext()).apply { hint = "Предмет / іспит" }
        val date = TextInputEditText(requireContext()).apply {
            hint = "Дата YYYY-MM-DD"
            setText(java.time.LocalDate.now().toString())
        }
        val topic = TextInputEditText(requireContext()).apply { hint = "Тема (необов'язково)" }
        val fields = LinearLayout(requireContext()).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(24, 8, 24, 0)
            addView(subject)
            addView(date)
            addView(topic)
        }
        AlertDialog.Builder(requireContext())
            .setTitle("Додати іспит або контрольну")
            .setView(fields)
            .setPositiveButton("Зберегти") { _, _ ->
                val name = subject.text?.toString()?.trim().orEmpty()
                val examDate = date.text?.toString()?.trim().orEmpty()
                if (name.isBlank() || !examDate.matches(Regex("\\d{4}-\\d{2}-\\d{2}"))) {
                    Toast.makeText(requireContext(), "Вкажи предмет і дату YYYY-MM-DD", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val store = (activity as MainActivity).store
                val config = store.rawConfig ?: JsonObject()
                val exams = config.getAsJsonArray("exams") ?: JsonArray()
                exams.add(JsonObject().apply {
                    addProperty("id", "exam_${System.currentTimeMillis()}")
                    addProperty("subject", name)
                    addProperty("dateISO", examDate)
                    addProperty("topic", topic.text?.toString()?.trim().orEmpty())
                    addProperty("grade", "")
                })
                config.add("exams", exams)
                store.rawConfig = config
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(requireContext())
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }
}

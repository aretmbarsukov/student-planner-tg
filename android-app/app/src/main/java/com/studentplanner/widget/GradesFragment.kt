package com.studentplanner.widget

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
import java.time.LocalDate
import java.util.Locale

class GradesFragment : Fragment(), Refreshable {

    private var gpaValue: TextView? = null
    private var gpaTargetLabel: TextView? = null
    private var attendanceValue: TextView? = null
    private var inputTarget: TextInputEditText? = null
    private var inputAttendanceLimit: TextInputEditText? = null
    private var subjectsContainer: LinearLayout? = null
    private var examsContainer: LinearLayout? = null

    // The fragment outlives its views on the back stack: drop them so a late refresh
    // does not touch a dead layout or keep it in memory.
    override fun onDestroyView() {
        gpaValue = null
        gpaTargetLabel = null
        attendanceValue = null
        inputTarget = null
        inputAttendanceLimit = null
        subjectsContainer = null
        examsContainer = null
        super.onDestroyView()
    }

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
        examsContainer = view.findViewById(R.id.exams_list)
        view.findViewById<MaterialButton>(R.id.btn_add_exam).setOnClickListener { addExam() }
        view.findViewById<MaterialButton>(R.id.btn_new_quarter).setOnClickListener { startNewQuarter() }

        view.findViewById<MaterialButton>(R.id.btn_present).setOnClickListener {
            val store = (activity as? MainActivity)?.store ?: return@setOnClickListener
            val counts = store.attendance
            counts.present += 1
            store.attendance = counts
            refresh()
            StudentPlannerWidgetProvider.requestUpdate(requireContext())
        }
        view.findViewById<MaterialButton>(R.id.btn_absent).setOnClickListener {
            val store = (activity as? MainActivity)?.store ?: return@setOnClickListener
            val counts = store.attendance
            counts.absent += 1
            store.attendance = counts
            if (counts.absent >= store.attendanceLimit && store.attendanceLimit > 0) {
                Toast.makeText(requireContext(), AppStrings.t(store.language, "limitReached"), Toast.LENGTH_LONG).show()
            }
            refresh()
            StudentPlannerWidgetProvider.requestUpdate(requireContext())
        }
        inputTarget?.setOnFocusChangeListener { _, hasFocus ->
            if (!hasFocus) {
                val store = (activity as? MainActivity)?.store ?: return@setOnFocusChangeListener
                val value = inputTarget?.text?.toString()?.replace(",", ".")?.toDoubleOrNull()
                if (value != null && GradeScale.inRange(value, store.gradeScale)) {
                    store.gpaTarget = value
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                }
            }
        }
        inputAttendanceLimit?.setOnFocusChangeListener { _, hasFocus ->
            if (!hasFocus) {
                val store = (activity as? MainActivity)?.store ?: return@setOnFocusChangeListener
                val value = inputAttendanceLimit?.text?.toString()?.toIntOrNull()
                if (value != null) {
                    store.attendanceLimit = value
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(requireContext())
                }
            }
        }
        refresh()
    }

    override fun refresh() {
        val store = (activity as? MainActivity)?.store ?: return
        val lang = store.language
        val view = view ?: return
        view.findViewById<TextView>(R.id.grades_title).text = AppStrings.t(lang, "tabGrades")
        view.findViewById<TextView>(R.id.grades_subtitle).text = ExtraStrings.t(lang, "gradesSubtitle")
        view.findViewById<TextView>(R.id.grades_average_label).text = AppStrings.t(lang, "gradesGpa")
        view.findViewById<TextView>(R.id.attendance_title).text = AppStrings.t(lang, "statAttendance")
        view.findViewById<TextView>(R.id.exams_title).text = AppStrings.t(lang, "examUpcoming")
        view.findViewById<TextView>(R.id.subjects_title).text = AppStrings.t(lang, "subjectsTitle")
        view.findViewById<MaterialButton>(R.id.btn_present).text = "+ ${AppStrings.t(lang, "present")}"
        view.findViewById<MaterialButton>(R.id.btn_absent).text = "+ ${AppStrings.t(lang, "absent")}"
        view.findViewById<MaterialButton>(R.id.btn_add_exam).text = "+ ${AppStrings.t(lang, "examAdd")}"
        view.findViewById<MaterialButton>(R.id.btn_new_quarter).text = AppStrings.t(lang, "newQuarter")
        view.findViewById<com.google.android.material.textfield.TextInputLayout>(R.id.layout_gpa_target).hint =
            AppStrings.t(lang, "gpaTarget")
        view.findViewById<com.google.android.material.textfield.TextInputLayout>(R.id.layout_attendance_limit).hint =
            AppStrings.t(lang, "attendanceLimit")

        val extras = store.getSubjectExtras()
        val allGrades = ScheduleEngine.allGrades(store)
        val average = allGrades.takeIf { it.isNotEmpty() }?.average()
        // The card title already says what the number is.
        gpaValue?.text = average?.let { String.format(Locale.US, "%.2f", it) } ?: "—"

        val target = store.gpaTarget
        val needed = if (target > 0) (target * (allGrades.size + 1) - allGrades.sum()).coerceAtLeast(0.0) else 0.0
        gpaTargetLabel?.text = when {
            target <= 0 -> AppStrings.t(lang, "gradesTargetNone")
            needed > store.gradeScale -> AppStrings.t(lang, "gradesTarget", String.format(Locale.US, "%.2f", target))
            else -> AppStrings.t(lang, "gradesTarget", String.format(Locale.US, "%.2f", target)) +
                " · " + AppStrings.t(lang, "gradesNext", String.format(Locale.US, "%.2f", needed))
        }
        if (inputTarget?.hasFocus() != true) inputTarget?.setText(if (target > 0) "%.2f".format(target) else "")
        val limit = store.attendanceLimit
        if (inputAttendanceLimit?.hasFocus() != true) inputAttendanceLimit?.setText(limit.toString())

        val (present, absent) = ScheduleEngine.attendanceTotals(store)
        // Big number on the card, the counts and the limit in the line below it.
        attendanceValue?.text = ScheduleEngine.attendancePercent(store)?.let { "$it%" } ?: "—"
        view.findViewById<TextView>(R.id.attendance_limit_label).text =
            AppStrings.t(lang, "gradesAttendance", present, absent) + "\n" +
                "${AppStrings.t(lang, "attendanceLimit")}: $limit"

        renderExams(store, lang)
        renderSubjects(store, lang, extras)
    }

    private fun renderExams(store: ConfigStore, lang: String) {
        val container = examsContainer ?: return
        container.removeAllViews()
        val exams = ScheduleEngine.examEntries(store)
            .filter { it.date == null || it.date >= LocalDate.now() }
            .sortedBy { it.date ?: LocalDate.MAX }
            .take(8)
        if (exams.isEmpty()) {
            container.addView(UiKit.label(requireContext(), AppStrings.t(lang, "examNone"), 13f, UiKit.secondary(requireContext())))
            return
        }
        val today = LocalDate.now()
        exams.forEach { exam ->
            val row = LinearLayout(requireContext()).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(UiKit.dp(requireContext(), 12), UiKit.dp(requireContext(), 8), UiKit.dp(requireContext(), 4), UiKit.dp(requireContext(), 8))
                background = UiStyle.cardBackground(requireContext())
            }
            val info = LinearLayout(requireContext()).apply { orientation = LinearLayout.VERTICAL }
            info.addView(UiKit.label(requireContext(), exam.subject, 14f, UiKit.onSurface(requireContext()), true))
            val dateText = exam.date?.let { AppStrings.shortDate(lang, it) } ?: ""
            val days = exam.date?.let { java.time.temporal.ChronoUnit.DAYS.between(today, it) }
            val suffix = when {
                days == 0L -> " · ${AppStrings.t(lang, "today")}"
                days == 1L -> " · ${AppStrings.t(lang, "tomorrow")}"
                days != null && days > 1 -> " · ${ExtraStrings.t(lang, "examInDays", days)}"
                else -> ""
            }
            val details = listOfNotNull(dateText.takeIf { it.isNotBlank() }, exam.topic.takeIf { it.isNotBlank() })
                .joinToString(" · ") + suffix
            if (details.isNotBlank()) {
                info.addView(UiKit.label(requireContext(), details, 12f, UiKit.secondary(requireContext())))
            }
            row.addView(info, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(UiKit.actionButton(requireContext(), "★") { editExamExam(store, exam) })
            row.setOnLongClickListener {
                deleteExam(store, exam)
                true
            }
            val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            params.bottomMargin = UiKit.dp(requireContext(), 6)
            container.addView(row, params)
        }
    }

    private fun renderSubjects(store: ConfigStore, lang: String, extras: MutableMap<String, SubjectExtra>) {
        val container = subjectsContainer ?: return
        container.removeAllViews()
        val schedule = store.rawConfig?.get("schedule")?.takeIf { it.isJsonObject }?.asJsonObject
        val subjects = schedule?.get("subjects")?.takeIf { it.isJsonArray }?.asJsonArray ?: return
        val attendance = store.getSubjectAttendance()
        subjects.forEach { element ->
            if (!element.isJsonObject) return@forEach
            val subject = element.asJsonObject
            val text = { key: String -> subject.get(key)?.takeIf { it.isJsonPrimitive }?.asString }
            val id = text("id") ?: text("name") ?: return@forEach
            val name = text("name") ?: id
            val extra = extras[id] ?: SubjectExtra()
            val counts = attendance[id] ?: Attendance()
            container.addView(subjectRow(store, lang, id, name, extra, counts))
        }
    }

    private fun subjectRow(
        store: ConfigStore,
        lang: String,
        subjectId: String,
        subjectName: String,
        extra: SubjectExtra,
        counts: Attendance
    ): View {
        val context = requireContext()
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(UiKit.dp(context, 14), UiKit.dp(context, 12), UiKit.dp(context, 14), UiKit.dp(context, 10))
            background = UiStyle.cardBackground(context)
        }
        val average = extra.grades.filter { GradeScale.inRange(it, store.gradeScale) }.takeIf { it.isNotEmpty() }?.average()
        row.addView(UiKit.label(
            context,
            if (average == null) subjectName else "$subjectName · ${String.format(Locale.US, "%.2f", average)}",
            15f,
            UiKit.onSurface(context),
            true
        ))
        if (extra.grades.isNotEmpty()) {
            row.addView(UiKit.label(
                context,
                extra.grades.joinToString(", ") { String.format(Locale.US, "%.1f", it) },
                12f,
                UiKit.secondary(context)
            ))
        }
        val attendColor = if (store.attendanceLimit > 0 && counts.absent >= store.attendanceLimit) {
            UiKit.error(context)
        } else {
            UiKit.secondary(context)
        }
        row.addView(UiKit.label(
            context,
            AppStrings.t(lang, "gradesAttendance", counts.present, counts.absent),
            12f,
            attendColor
        ))
        val actions = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
        actions.addView(UiKit.actionButton(context, "+ ${AppStrings.t(lang, "gradesAdd")}") { addGrade(subjectId) })
        actions.addView(UiKit.actionButton(context, "+ ${AppStrings.t(lang, "present")}") {
            updateSubjectAttendance(store, subjectId) { it.present += 1 }
        })
        actions.addView(UiKit.actionButton(context, "+ ${AppStrings.t(lang, "absent")}") {
            updateSubjectAttendance(store, subjectId) { it.absent += 1 }
        })
        actions.addView(UiKit.actionButton(context, "↺") {
            val values = store.getSubjectAttendance()
            values[subjectId] = Attendance()
            store.saveSubjectAttendance(values)
            refresh()
            StudentPlannerWidgetProvider.requestUpdate(context)
        })
        row.addView(actions)
        val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        params.bottomMargin = UiKit.dp(context, 8)
        row.layoutParams = params
        return row
    }

    private fun updateSubjectAttendance(store: ConfigStore, subjectId: String, update: (Attendance) -> Unit) {
        val values = store.getSubjectAttendance()
        val current = values[subjectId] ?: Attendance()
        update(current)
        values[subjectId] = current
        store.saveSubjectAttendance(values)
        if (current.absent >= store.attendanceLimit && store.attendanceLimit > 0) {
            Toast.makeText(requireContext(), AppStrings.t(store.language, "limitReached"), Toast.LENGTH_LONG).show()
        }
        refresh()
        StudentPlannerWidgetProvider.requestUpdate(requireContext())
    }

    private fun addGrade(subjectId: String) {
        val store = (activity as? MainActivity)?.store ?: return
        val lang = store.language
        val scale = store.gradeScale
        val input = TextInputEditText(requireContext()).apply {
            hint = ExtraStrings.t(lang, "gradeHintScale", scale)
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.t(lang, "gradesAdd"))
            .setView(input)
            .setPositiveButton(AppStrings.t(lang, "save")) { _, _ ->
                val grade = input.text?.toString()?.replace(",", ".")?.toDoubleOrNull()
                if (grade == null || !GradeScale.inRange(grade, scale)) {
                    Toast.makeText(requireContext(), ExtraStrings.t(lang, "gradesInvalidScale", scale), Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val extras = store.getSubjectExtras()
                val extra = extras[subjectId] ?: SubjectExtra()
                extra.grades.add(grade)
                extras[subjectId] = extra
                store.saveSubjectExtras(extras)
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(requireContext())
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun startNewQuarter() {
        val store = (activity as? MainActivity)?.store ?: return
        val lang = store.language
        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.t(lang, "newQuarter"))
            .setMessage(AppStrings.t(lang, "newQuarterConfirm"))
            .setPositiveButton(AppStrings.t(lang, "newQuarterAction")) { _, _ ->
                store.startNewQuarter()
                Toast.makeText(requireContext(), AppStrings.t(lang, "newQuarterDone"), Toast.LENGTH_LONG).show()
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(requireContext())
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun addExam() {
        val store = (activity as? MainActivity)?.store ?: return
        val lang = store.language
        val subject = TextInputEditText(requireContext()).apply { hint = AppStrings.t(lang, "examSubjectHint") }
        val date = TextInputEditText(requireContext()).apply {
            hint = AppStrings.t(lang, "taskDueDate")
            setText(LocalDate.now().toString())
        }
        val topic = TextInputEditText(requireContext()).apply { hint = AppStrings.t(lang, "examTopicHint") }
        val fields = LinearLayout(requireContext()).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(UiKit.dp(requireContext(), 24), 0, UiKit.dp(requireContext(), 24), 0)
            addView(subject)
            addView(date)
            addView(topic)
        }
        AlertDialog.Builder(requireContext())
            .setTitle(AppStrings.t(lang, "examAdd"))
            .setView(fields)
            .setPositiveButton(AppStrings.t(lang, "save")) { _, _ ->
                val name = subject.text?.toString()?.trim().orEmpty()
                val examDate = date.text?.toString()?.trim().orEmpty()
                if (name.isBlank() || !examDate.matches(Regex("\\d{4}-\\d{2}-\\d{2}"))) {
                    Toast.makeText(requireContext(), AppStrings.t(lang, "examInvalid"), Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val config = store.rawConfig ?: JsonObject()
                val exams = if (config.has("exams") && config.get("exams").isJsonArray) {
                    config.getAsJsonArray("exams")
                } else {
                    JsonArray().also { config.add("exams", it) }
                }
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
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun editExamExam(store: ConfigStore, exam: ExamEntry) {
        val lang = store.language
        val scale = store.gradeScale
        val input = TextInputEditText(requireContext()).apply {
            hint = ExtraStrings.t(lang, "gradeHintScale", scale)
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(exam.grade?.toString().orEmpty())
        }
        AlertDialog.Builder(requireContext())
            .setTitle(exam.subject)
            .setView(input)
            .setPositiveButton(AppStrings.t(lang, "save")) { _, _ ->
                val value = input.text?.toString()?.replace(",", ".")?.toDoubleOrNull()
                if (value == null || !GradeScale.inRange(value, scale)) {
                    Toast.makeText(requireContext(), ExtraStrings.t(lang, "gradesInvalidScale", scale), Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                updateExam(store, exam.id) { it.addProperty("grade", value.toString()) }
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun deleteExam(store: ConfigStore, exam: ExamEntry) {
        val lang = store.language
        AlertDialog.Builder(requireContext())
            .setTitle(exam.subject)
            .setMessage(AppStrings.t(lang, "delete") + "?")
            .setPositiveButton(AppStrings.t(lang, "delete")) { _, _ ->
                val config = store.rawConfig ?: return@setPositiveButton
                val exams = config.getAsJsonArray("exams") ?: return@setPositiveButton
                val kept = JsonArray()
                exams.forEach { element ->
                    if (element.isJsonObject && element.asJsonObject.get("id")?.asString != exam.id) {
                        kept.add(element)
                    }
                }
                config.add("exams", kept)
                store.rawConfig = config
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(requireContext())
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }

    private fun updateExam(store: ConfigStore, id: String, update: (JsonObject) -> Unit) {
        val config = store.rawConfig ?: return
        val exams = config.getAsJsonArray("exams") ?: return
        exams.forEach { element ->
            if (element.isJsonObject && element.asJsonObject.get("id")?.asString == id) {
                update(element.asJsonObject)
            }
        }
        config.add("exams", exams)
        store.rawConfig = config
        refresh()
        StudentPlannerWidgetProvider.requestUpdate(requireContext())
    }
}

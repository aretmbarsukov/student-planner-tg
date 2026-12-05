package com.studentplanner.widget

import android.graphics.Color
import android.graphics.Typeface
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

class GradesFragment : Fragment(), Refreshable {

    private var cardGpa: LinearLayout? = null
    private var cardAttendance: LinearLayout? = null
    private var cardExams: LinearLayout? = null
    private var gpaValue: TextView? = null
    private var gpaTargetLabel: TextView? = null
    private var attendanceValue: TextView? = null
    private var attendanceLimitLabel: TextView? = null
    private var subjectsContainer: LinearLayout? = null
    private var examsList: TextView? = null

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
        inflater.inflate(R.layout.fragment_grades, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        cardGpa = view.findViewById(R.id.card_gpa)
        cardAttendance = view.findViewById(R.id.card_attendance)
        cardExams = view.findViewById(R.id.card_exams)
        gpaValue = view.findViewById(R.id.gpa_value)
        gpaTargetLabel = view.findViewById(R.id.gpa_target)
        attendanceValue = view.findViewById(R.id.attendance_value)
        attendanceLimitLabel = view.findViewById(R.id.attendance_limit_label)
        subjectsContainer = view.findViewById(R.id.subjects_grades)
        examsList = view.findViewById(R.id.exams_list)

        view.findViewById<MaterialButton>(R.id.btn_add_exam).setOnClickListener { addExam() }
        cardGpa?.setOnClickListener { editGpaTarget() }
        cardAttendance?.setOnClickListener { editAttendanceLimit() }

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
            if (counts.absent >= store.attendanceLimit && store.attendanceLimit > 0) {
                Toast.makeText(requireContext(), "Увага: досягнуто безпечний ліміт пропусків", Toast.LENGTH_LONG).show()
            }
            refresh()
            StudentPlannerWidgetProvider.requestUpdate(requireContext())
        }
        refresh()
    }

    override fun refresh() {
        val store = (activity as? MainActivity)?.store ?: return
        val ctx = requireContext()
        val surface = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorSurface, Color.WHITE)
        val outline = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOutline, 0xFFD6DFEC.toInt())
        val onSurface = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOnSurface, 0xFF111827.toInt())
        val onMuted = UiStyle.attrColor(ctx, com.google.android.material.R.attr.colorOnSurfaceVariant, 0xFF6B7280.toInt())
        val accent = UiStyle.parseColorSafe(ThemePalettes.byId(store.themeId).accent, 0xFF2563EB.toInt())

        cardGpa?.background = UiStyle.roundedBox(ctx, surface, 20f, outline, 1f)
        cardAttendance?.background = UiStyle.roundedBox(ctx, surface, 20f, outline, 1f)
        cardExams?.background = UiStyle.roundedBox(ctx, surface, 20f, outline, 1f)

        val extras = store.getSubjectExtras()
        val importedGrades = store.rawConfig?.getAsJsonArray("exams")?.mapNotNull { item ->
            if (!item.isJsonObject) null else item.asJsonObject.get("grade")?.asString?.toDoubleOrNull()
        }.orEmpty()
        val allGrades = (extras.values.flatMap { it.grades } + importedGrades).filter { it in 0.0..10.0 }
        val average = allGrades.takeIf { it.isNotEmpty() }?.average()
        gpaValue?.text = average?.let { "%.2f".format(it) } ?: "—"

        val target = store.gpaTarget
        val needed = if (target > 0) (target * (allGrades.size + 1) - allGrades.sum()).coerceAtLeast(0.0) else 0.0
        gpaTargetLabel?.text = when {
            target <= 0 -> "Задати ціль ✎"
            needed > 10 -> "Ціль %.1f · >10 балів".format(target)
            else -> "Ціль %.1f · треба %.1f".format(target, needed)
        }

        val attendance = store.getSubjectAttendance()
        val present = attendance.values.sumOf { it.present } + store.attendance.present
        val absent = attendance.values.sumOf { it.absent } + store.attendance.absent
        val total = present + absent
        attendanceValue?.text = if (total == 0) "—" else "${(present * 100) / total}%"
        attendanceLimitLabel?.text = "Був $present · Проп. $absent (ліміт ${store.attendanceLimit}) ✎"

        val exams = store.rawConfig?.getAsJsonArray("exams")?.mapNotNull { item ->
            if (!item.isJsonObject) null else {
                val exam = item.asJsonObject
                val date = exam.get("dateISO")?.asString ?: ""
                if (date >= LocalDate.now().toString()) {
                    "• $date — ${exam.get("subject")?.asString ?: "Іспит"}" +
                        (exam.get("topic")?.asString?.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: "")
                } else null
            }
        }.orEmpty()
        examsList?.text = exams.take(6).joinToString("\n").ifBlank { "Немає запланованих іспитів" }

        val container = subjectsContainer ?: return
        container.removeAllViews()
        val subjects = store.rawConfig?.getAsJsonObject("schedule")?.getAsJsonArray("subjects")
        if (subjects == null || subjects.size() == 0) {
            container.addView(TextView(ctx).apply {
                text = "Імпортуй розклад, щоб бачити оцінки по предметах"
                setTextColor(onMuted)
                setPadding(UiStyle.dp(ctx, 16f), UiStyle.dp(ctx, 16f), UiStyle.dp(ctx, 16f), UiStyle.dp(ctx, 16f))
                background = UiStyle.roundedBox(ctx, surface, 18f, outline, 1f)
            })
            return
        }

        subjects.forEach { element ->
            if (!element.isJsonObject) return@forEach
            val subject = element.asJsonObject
            val id = subject.get("id")?.asString ?: subject.get("name")?.asString ?: return@forEach
            val name = subject.get("name")?.asString ?: id
            val subjColor = UiStyle.parseColorSafe(subject.get("color")?.asString, accent)
            val subjectExtra = extras[id] ?: SubjectExtra()
            val counts = attendance[id] ?: Attendance()
            addSubjectRow(container, id, name, subjColor, subjectExtra, counts, store, surface, outline, onSurface, onMuted)
        }
    }

    private fun addSubjectRow(
        container: LinearLayout,
        subjectId: String,
        subjectName: String,
        subjColor: Int,
        extra: SubjectExtra,
        counts: Attendance,
        store: ConfigStore,
        surface: Int,
        outline: Int,
        onSurface: Int,
        onMuted: Int
    ) {
        val ctx = requireContext()
        val card = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(UiStyle.dp(ctx, 16f), UiStyle.dp(ctx, 14f), UiStyle.dp(ctx, 16f), UiStyle.dp(ctx, 12f))
            background = UiStyle.roundedBox(ctx, surface, 20f, outline, 1f)
        }

        val topRow = LinearLayout(ctx).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        topRow.addView(View(ctx).apply {
            background = UiStyle.roundedBox(ctx, subjColor, 999f)
        }, LinearLayout.LayoutParams(UiStyle.dp(ctx, 10f), UiStyle.dp(ctx, 10f)).apply {
            marginEnd = UiStyle.dp(ctx, 10f)
        })
        topRow.addView(TextView(ctx).apply {
            text = subjectName
            textSize = 15.5f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(onSurface)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        val avg = extra.grades.takeIf { it.isNotEmpty() }?.average()
        if (avg != null) {
            topRow.addView(TextView(ctx).apply {
                text = "%.2f".format(avg)
                textSize = 12.5f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(subjColor)
                setPadding(UiStyle.dp(ctx, 10f), UiStyle.dp(ctx, 4f), UiStyle.dp(ctx, 10f), UiStyle.dp(ctx, 4f))
                background = UiStyle.roundedBox(ctx, UiStyle.withAlpha(subjColor, 28), 999f)
            })
        }
        card.addView(topRow)

        if (extra.grades.isNotEmpty()) {
            card.addView(TextView(ctx).apply {
                text = "Оцінки: ${extra.grades.joinToString(" · ") { "%.1f".format(it) }}"
                textSize = 13f
                setTextColor(onMuted)
                setPadding(0, UiStyle.dp(ctx, 6f), 0, 0)
            })
        }

        val overLimit = store.attendanceLimit > 0 && counts.absent >= store.attendanceLimit
        card.addView(TextView(ctx).apply {
            text = "Відвідано: ${counts.present} · Пропусків: ${counts.absent}" + if (overLimit) "  ⚠ Ліміт" else ""
            textSize = 13f
            setTextColor(if (overLimit) 0xFFEF4444.toInt() else onMuted)
            setPadding(0, UiStyle.dp(ctx, 4f), 0, UiStyle.dp(ctx, 10f))
        })

        val actions = LinearLayout(ctx).apply { orientation = LinearLayout.HORIZONTAL }
        val tonalBg = UiStyle.withAlpha(subjColor, 28)
        actions.addView(UiStyle.tonalButton(ctx, "+ Оцінка", tonalBg, subjColor).apply {
            setOnClickListener { addGrade(subjectId) }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = UiStyle.dp(ctx, 6f)
        })
        actions.addView(UiStyle.tonalButton(ctx, "✓ Був", tonalBg, onSurface).apply {
            setOnClickListener {
                val values = store.getSubjectAttendance()
                val current = values[subjectId] ?: Attendance()
                current.present += 1
                values[subjectId] = current
                store.saveSubjectAttendance(values)
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(ctx)
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = UiStyle.dp(ctx, 6f)
        })
        actions.addView(UiStyle.outlinedButton(ctx, "✕ Проп.", outline, onMuted).apply {
            setOnClickListener {
                val values = store.getSubjectAttendance()
                val current = values[subjectId] ?: Attendance()
                current.absent += 1
                values[subjectId] = current
                store.saveSubjectAttendance(values)
                if (current.absent >= store.attendanceLimit && store.attendanceLimit > 0) {
                    Toast.makeText(ctx, "Увага: $subjectName — досягнуто ліміт пропусків", Toast.LENGTH_LONG).show()
                }
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(ctx)
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        card.addView(actions)
        container.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = UiStyle.dp(ctx, 10f)
        })
    }

    private fun editGpaTarget() {
        val store = (activity as? MainActivity)?.store ?: return
        val ctx = requireContext()
        val input = TextInputEditText(ctx).apply {
            hint = "Наприклад: 9.0 (від 0 до 10)"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            if (store.gpaTarget > 0) setText("%.1f".format(store.gpaTarget))
        }
        val wrap = LinearLayout(ctx).apply {
            setPadding(UiStyle.dp(ctx, 20f), UiStyle.dp(ctx, 8f), UiStyle.dp(ctx, 20f), 0)
            addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        AlertDialog.Builder(ctx)
            .setTitle("Цільовий GPA")
            .setView(wrap)
            .setPositiveButton("Зберегти") { _, _ ->
                val v = input.text?.toString()?.toDoubleOrNull()
                if (v != null && v in 0.0..10.0) {
                    store.gpaTarget = v
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(ctx)
                }
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }

    private fun editAttendanceLimit() {
        val store = (activity as? MainActivity)?.store ?: return
        val ctx = requireContext()
        val input = TextInputEditText(ctx).apply {
            hint = "Безпечний ліміт пропусків"
            inputType = InputType.TYPE_CLASS_NUMBER
            setText(store.attendanceLimit.toString())
        }
        val wrap = LinearLayout(ctx).apply {
            setPadding(UiStyle.dp(ctx, 20f), UiStyle.dp(ctx, 8f), UiStyle.dp(ctx, 20f), 0)
            addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        AlertDialog.Builder(ctx)
            .setTitle("Ліміт пропусків на предмет")
            .setView(wrap)
            .setPositiveButton("Зберегти") { _, _ ->
                val v = input.text?.toString()?.toIntOrNull()
                if (v != null && v >= 0) {
                    store.attendanceLimit = v
                    refresh()
                    StudentPlannerWidgetProvider.requestUpdate(ctx)
                }
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }

    private fun addGrade(subjectId: String) {
        val ctx = requireContext()
        val input = TextInputEditText(ctx).apply {
            hint = "0–10"
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        val wrap = LinearLayout(ctx).apply {
            setPadding(UiStyle.dp(ctx, 20f), UiStyle.dp(ctx, 8f), UiStyle.dp(ctx, 20f), 0)
            addView(input, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        AlertDialog.Builder(ctx)
            .setTitle("Додати оцінку")
            .setView(wrap)
            .setPositiveButton("Зберегти") { _, _ ->
                val grade = input.text?.toString()?.replace(',', '.')?.toDoubleOrNull()
                if (grade == null || grade !in 0.0..10.0) {
                    Toast.makeText(ctx, "Введи оцінку від 0 до 10", Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                val store = (activity as MainActivity).store
                val extras = store.getSubjectExtras()
                val extra = extras[subjectId] ?: SubjectExtra()
                extra.grades.add(grade)
                extras[subjectId] = extra
                store.saveSubjectExtras(extras)
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(ctx)
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }

    private fun addExam() {
        val ctx = requireContext()
        val subject = TextInputEditText(ctx).apply { hint = "Предмет / назва контрольної" }
        val date = TextInputEditText(ctx).apply {
            hint = "Дата YYYY-MM-DD"
            setText(LocalDate.now().plusDays(1).toString())
        }
        val topic = TextInputEditText(ctx).apply { hint = "Тема (необов'язково)" }
        val fields = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(UiStyle.dp(ctx, 20f), UiStyle.dp(ctx, 8f), UiStyle.dp(ctx, 20f), 0)
            addView(subject)
            addView(date)
            addView(topic)
        }
        AlertDialog.Builder(ctx)
            .setTitle("Додати іспит або контрольну")
            .setView(fields)
            .setPositiveButton("Зберегти") { _, _ ->
                val name = subject.text?.toString()?.trim().orEmpty()
                val examDate = date.text?.toString()?.trim().orEmpty()
                if (name.isBlank() || !examDate.matches(Regex("\\d{4}-\\d{2}-\\d{2}"))) {
                    Toast.makeText(ctx, "Вкажи предмет і дату YYYY-MM-DD", Toast.LENGTH_SHORT).show()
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
                StudentPlannerWidgetProvider.requestUpdate(ctx)
            }
            .setNegativeButton("Скасувати", null)
            .show()
    }
}

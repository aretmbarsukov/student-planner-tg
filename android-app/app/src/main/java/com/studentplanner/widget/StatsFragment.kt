package com.studentplanner.widget

import android.os.Bundle
import android.text.InputType
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.fragment.app.Fragment
import com.google.android.material.button.MaterialButton
import com.google.android.material.textfield.TextInputEditText
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

class StatsFragment : Fragment(), Refreshable {

    private var container: LinearLayout? = null

    // The fragment outlives its views on the back stack: drop them so a late refresh
    // does not touch a dead layout or keep it in memory.
    override fun onDestroyView() {
        container = null
        super.onDestroyView()
    }

    override fun onCreateView(inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?): View =
        inflater.inflate(R.layout.fragment_stats, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        super.onViewCreated(view, savedInstanceState)
        container = view.findViewById(R.id.stats_container)
        refresh()
    }

    override fun refresh() {
        val activity = activity as? MainActivity ?: return
        val store = activity.store
        val lang = store.language
        val root = container ?: return
        root.removeAllViews()
        val context = requireContext()
        val stats = ScheduleEngine.weekStats(store)
        val today = LocalDate.now()

        root.addView(UiKit.label(context, AppStrings.t(lang, "statsTitle"), 24f, UiKit.onSurface(context), true).apply {
            // Mini App h1: 24px, tight letter-spacing.
            if (UiStyle.isApple(context)) letterSpacing = -0.03f
        })
        val weekStart = today.minusDays((today.dayOfWeek.value - 1).toLong())
        val range = "${AppStrings.shortDate(lang, weekStart)} – ${AppStrings.shortDate(lang, weekStart.plusDays(6))}"
        root.addView(UiKit.label(context, "${AppStrings.t(lang, "statsWeek", stats.weekNumber)} · $range", 14f, UiKit.secondary(context)).apply {
            setPadding(0, UiKit.dp(context, 6), 0, 0)
        })

        addSpacer(root, 16)
        val hero = card(context)
        hero.addView(UiKit.label(context, "${stats.loadPercent}%", 34f, loadColor(stats.loadPercent), true))
        hero.addView(UiKit.label(context, AppStrings.t(lang, "statsLoad"), 12f, UiKit.secondary(context)))
        hero.addView(UiKit.label(
            context,
            CountText.lessonsAndDuration(lang, stats.lessonsTotal, stats.minutesTotal.toLong()),
            13f,
            UiKit.onSurface(context)
        ))
        hero.addView(progress(context, stats.loadPercent))
        root.addView(hero)

        addSpacer(root, 12)
        val goalCard = card(context)
        val goalLabel = UiKit.label(
            context,
            "${AppStrings.t(lang, "statsTasksDone")}: ${stats.doneThisWeek} / ${stats.taskGoal}",
            14f,
            UiKit.onSurface(context),
            true
        )
        goalLabel.setOnClickListener { editNumber(store, "weeklyTaskGoal", AppStrings.t(lang, "weeklyTaskGoal"), store.weeklyTaskGoal) }
        goalCard.addView(goalLabel)
        goalCard.addView(progress(context, (stats.goalRate * 100).toInt()))
        val studyLabel = UiKit.label(
            context,
            "${AppStrings.t(lang, "weeklyStudyGoal")}: ${stats.minutesTotal / 60.0} / ${store.weeklyStudyGoalHours}",
            13f,
            UiKit.secondary(context)
        )
        studyLabel.setOnClickListener {
            editNumber(store, "weeklyStudyGoalHours", AppStrings.t(lang, "weeklyStudyGoal"), store.weeklyStudyGoalHours)
        }
        goalCard.addView(studyLabel)
        root.addView(goalCard)

        addSpacer(root, 12)
        val metrics = card(context)
        metrics.addView(metricRow(context, AppStrings.t(lang, "statsAverage"),
            stats.averageGrade?.let { String.format(Locale.US, "%.2f", it) } ?: "—"))
        metrics.addView(metricRow(context, AppStrings.t(lang, "statsAttendance"),
            stats.attendancePercent?.let { "$it%" } ?: "—"))
        metrics.addView(metricRow(context, AppStrings.t(lang, "statsStreak"), stats.streak.toString()))
        metrics.addView(metricRow(context, AppStrings.t(lang, "statsExams"),
            "${stats.weekExams}${stats.weekAverage?.let { " · " + String.format(Locale.US, "%.1f", it) } ?: ""}"))
        metrics.addView(metricRow(context, AppStrings.t(lang, "statsGoal"),
            "${stats.completedDue}/${stats.dueThisWeek}"))
        root.addView(metrics)

        addSpacer(root, 16)
        root.addView(UiKit.label(context, AppStrings.t(lang, "statsTitle"), 15f, UiKit.onSurface(context), true))
        val maxLessons = stats.days.maxOfOrNull { it.lessons }?.coerceAtLeast(1) ?: 1
        stats.days.forEach { day ->
            val row = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = android.view.Gravity.CENTER_VERTICAL
                setPadding(0, UiKit.dp(context, 4), 0, UiKit.dp(context, 4))
            }
            row.addView(UiKit.label(context, AppStrings.weekdayShort(lang, day.date), 12f,
                if (day.date == today) UiKit.accent(context) else UiKit.secondary(context)), LinearLayout.LayoutParams(UiKit.dp(context, 44), ViewGroup.LayoutParams.WRAP_CONTENT))
            val bar = ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
                max = maxLessons
                progress = day.lessons
                progressTintList = android.content.res.ColorStateList.valueOf(UiKit.accent(context))
            }
            row.addView(bar, LinearLayout.LayoutParams(0, UiKit.dp(context, 8), 1f))
            row.addView(UiKit.label(context, "${day.lessons}", 12f, UiKit.onSurface(context)), LinearLayout.LayoutParams(UiKit.dp(context, 30), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                marginStart = UiKit.dp(context, 8)
            })
            root.addView(row)
        }
        if (stats.topSubject != null) {
            root.addView(UiKit.label(context, AppStrings.t(lang, "statsTopSubject", stats.topSubject), 12f, UiKit.secondary(context)))
        }

        addSpacer(root, 16)
        val settingsCard = card(context)
        settingsCard.addView(UiKit.label(context, AppStrings.t(lang, "weekendStats"), 14f, UiKit.onSurface(context), true))
        val weekendSpinner = Spinner(context)
        val modes = listOf("auto", "always", "off")
        val labels = listOf(
            AppStrings.t(lang, "weekendAuto"),
            AppStrings.t(lang, "weekendAlways"),
            AppStrings.t(lang, "weekendOff")
        )
        weekendSpinner.adapter = android.widget.ArrayAdapter(
            context, android.R.layout.simple_spinner_item, labels
        ).also { it.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
        weekendSpinner.setSelection(modes.indexOf(store.weekendStats).coerceAtLeast(0))
        weekendSpinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, v: View?, position: Int, id: Long) {
                if (modes[position] != store.weekendStats) {
                    store.weekendStats = modes[position]
                    StudentPlannerWidgetProvider.requestUpdate(context)
                }
            }
        }
        settingsCard.addView(weekendSpinner)
        root.addView(settingsCard)

        addSpacer(root, 12)
        val debugCard = card(context)
        debugCard.addView(UiKit.label(context, AppStrings.t(lang, "debugState"), 14f, UiKit.onSurface(context), true))
        val debugSpinner = Spinner(context)
        val debugValues = listOf("", "in_lesson", "big_break", "weekend_recap", "exam_tomorrow")
        val debugLabels = listOf(
            AppStrings.t(lang, "debugOff"),
            AppStrings.t(lang, "debugInLesson"),
            AppStrings.t(lang, "debugBreak"),
            AppStrings.t(lang, "debugWeekend"),
            AppStrings.t(lang, "debugExam")
        )
        debugSpinner.adapter = android.widget.ArrayAdapter(
            context, android.R.layout.simple_spinner_item, debugLabels
        ).also { it.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
        debugSpinner.setSelection(debugValues.indexOf(store.debugState).coerceAtLeast(0))
        debugSpinner.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(parent: android.widget.AdapterView<*>?, v: View?, position: Int, id: Long) {
                if (debugValues[position] != store.debugState) {
                    store.debugState = debugValues[position]
                    StudentPlannerWidgetProvider.requestUpdate(context)
                }
            }
        }
        debugCard.addView(debugSpinner)
        root.addView(debugCard)
    }

    private fun card(context: android.content.Context): LinearLayout =
        LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(UiKit.dp(context, 14), UiKit.dp(context, 14), UiKit.dp(context, 14), UiKit.dp(context, 14))
            background = UiStyle.cardBackground(context)
        }

    private fun metricRow(context: android.content.Context, label: String, value: String): View {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, UiKit.dp(context, 3), 0, UiKit.dp(context, 3))
        }
        row.addView(UiKit.label(context, label, 13f, UiKit.secondary(context)), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(UiKit.label(context, value, 13f, UiKit.onSurface(context), true))
        return row
    }

    private fun progress(context: android.content.Context, percent: Int): ProgressBar =
        ProgressBar(context, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = percent.coerceIn(0, 100)
            progressTintList = android.content.res.ColorStateList.valueOf(UiKit.accent(context))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(context, 6)).apply {
                topMargin = UiKit.dp(context, 8)
            }
        }

    private fun addSpacer(root: LinearLayout, height: Int) {
        val view = View(requireContext())
        root.addView(view, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, UiKit.dp(requireContext(), height)))
    }

    private fun loadColor(percent: Int): Int {
        val context = requireContext()
        return when {
            percent >= 85 -> UiKit.error(context)
            percent >= 65 -> 0xFFF59E0B.toInt()
            else -> UiKit.accent(context)
        }
    }

    private fun editNumber(store: ConfigStore, key: String, title: String, current: Int) {
        val lang = store.language
        val input = TextInputEditText(requireContext()).apply {
            inputType = InputType.TYPE_CLASS_NUMBER
            setText(current.toString())
        }
        AlertDialog.Builder(requireContext())
            .setTitle(title)
            .setView(input)
            .setPositiveButton(AppStrings.t(lang, "save")) { _, _ ->
                val value = input.text?.toString()?.toIntOrNull()
                if (value == null) {
                    Toast.makeText(requireContext(), AppStrings.t(lang, "statsNoData"), Toast.LENGTH_SHORT).show()
                    return@setPositiveButton
                }
                when (key) {
                    "weeklyTaskGoal" -> store.weeklyTaskGoal = value
                    "weeklyStudyGoalHours" -> store.weeklyStudyGoalHours = value
                }
                refresh()
                StudentPlannerWidgetProvider.requestUpdate(requireContext())
            }
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .show()
    }
}

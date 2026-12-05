package com.studentplanner.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.util.Log
import android.view.View
import android.widget.RemoteViews
import com.google.gson.JsonObject
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter

class StudentPlannerWidgetProvider : AppWidgetProvider() {

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WidgetRefreshWorker.schedule(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        androidx.work.WorkManager.getInstance(context)
            .cancelUniqueWork("student_planner_widget_refresh")
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        appWidgetIds.forEach { updateWidget(context, appWidgetManager, it) }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_UPDATE || intent.action == AppWidgetManager.ACTION_APPWIDGET_UPDATE) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, StudentPlannerWidgetProvider::class.java))
            onUpdate(context, manager, ids)
        }
    }

    companion object {
        const val ACTION_UPDATE = "com.studentplanner.widget.ACTION_UPDATE"
        private const val TAG = "StudentPlannerWidget"
        private val timeFormatter = DateTimeFormatter.ofPattern("HH:mm")

        fun requestUpdate(context: Context) {
            val intent = Intent(context, StudentPlannerWidgetProvider::class.java).apply { action = ACTION_UPDATE }
            context.sendBroadcast(intent)
        }

        fun updateWidget(context: Context, manager: AppWidgetManager, appWidgetId: Int) {
            val store = ConfigStore(context)
            val palette = ThemePalettes.byId(store.themeId)
            val views = RemoteViews(context.packageName, R.layout.widget_student_planner)
            val config = store.rawConfig
            views.setInt(R.id.widget_root, "setBackgroundColor", Color.parseColor(palette.background))
            listOf(
                R.id.widget_title, R.id.widget_current, R.id.widget_next, R.id.widget_timer,
                R.id.widget_content, R.id.widget_stats, R.id.widget_left_column, R.id.widget_right_column,
                R.id.widget_footer
            )
                .forEach { views.setTextColor(it, Color.parseColor(palette.primaryText)) }
            views.setTextColor(R.id.widget_current, Color.parseColor(palette.accent))
            listOf(
                R.id.widget_current, R.id.widget_content, R.id.widget_stats,
                R.id.widget_left_column, R.id.widget_right_column
            ).forEach { views.setInt(it, "setBackgroundColor", Color.parseColor(palette.card)) }
            listOf(R.id.widget_next, R.id.widget_timer, R.id.widget_footer)
                .forEach { views.setTextColor(it, Color.parseColor(palette.secondaryText)) }

            val profile = config?.getAsJsonObject("profile")
            views.setTextViewText(R.id.widget_title, profile?.get("group")?.asString ?: "Student Planner")
            views.setViewVisibility(R.id.widget_content, View.VISIBLE)
            if (config == null) {
                views.setTextViewText(R.id.widget_current, "Імпортуй розклад у застосунку")
                views.setTextViewText(R.id.widget_next, "")
                views.setTextViewText(R.id.widget_timer, "")
                views.setTextViewText(R.id.widget_content, "")
                views.setTextViewText(R.id.widget_stats, "")
                views.setViewVisibility(R.id.widget_columns, View.GONE)
                views.setViewVisibility(R.id.widget_footer, View.GONE)
            } else {
                renderConfiguredWidget(views, config, store)
            }

            val openIntent = Intent(context, MainActivity::class.java)
            val pending = PendingIntent.getActivity(
                context, 0, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_root, pending)
            manager.updateAppWidget(appWidgetId, views)
        }

        private fun renderConfiguredWidget(views: RemoteViews, config: JsonObject, store: ConfigStore) {
            try {
                val schedule = config.getAsJsonObject("schedule") ?: JsonObject()
                val settings = config.getAsJsonObject("settings")
                val layout = settings?.getAsJsonObject("layout")
                val debugState = settings?.get("debugState")?.asString.orEmpty()
                val slots = schedule.getAsJsonArray("slots")
                val subjects = schedule.getAsJsonArray("subjects")
                val subjectsById = subjects?.mapNotNull { item ->
                    if (!item.isJsonObject) null else {
                        val subject = item.asJsonObject
                        (subject.get("id")?.asString ?: subject.get("name")?.asString.orEmpty()) to subject
                    }
                }?.toMap().orEmpty()
                val activeDays = schedule.getAsJsonArray("activeDays")?.mapNotNull { it.asInt }?.ifEmpty { listOf(1, 2, 3, 4, 5) }
                    ?: listOf(1, 2, 3, 4, 5)
                val today = LocalDate.now()
                val day = if (debugState in setOf("in_lesson", "big_break", "weekend_recap", "exam_tomorrow")) activeDays.firstOrNull() ?: 1
                    else today.dayOfWeek.value % 7
                val timetable = schedule.getAsJsonObject("timetable")?.getAsJsonArray(day.toString())
                val lessons = (0 until (slots?.size() ?: 0)).mapNotNull { index ->
                    val slot = slots?.get(index)?.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapNotNull null
                    val id = timetable?.get(index)?.takeUnless { it.isJsonNull }?.asString
                    val subject = id?.let { subjectsById[it] }
                    val name = subject?.get("name")?.asString ?: "Заняття ${index + 1}"
                    Triple(slot, name, subject)
                }

                var now = LocalTime.now()
                if (debugState == "in_lesson" && lessons.isNotEmpty()) {
                    val start = LocalTime.parse(lessons.first().first.get("start").asString, timeFormatter)
                    val end = LocalTime.parse(lessons.first().first.get("end").asString, timeFormatter)
                    now = start.plusMinutes(Duration.between(start, end).toMinutes() / 2)
                } else if (debugState == "big_break") {
                    val pause = schedule.getAsJsonArray("breaks")?.firstOrNull { it.isJsonObject }?.asJsonObject
                    if (pause != null) {
                        val start = LocalTime.parse(pause.get("start").asString, timeFormatter)
                        val end = LocalTime.parse(pause.get("end").asString, timeFormatter)
                        now = start.plusMinutes(Duration.between(start, end).toMinutes() / 2)
                    }
                } else if (debugState == "exam_tomorrow") {
                    now = LocalTime.of(12, 0)
                } else if (debugState == "weekend_recap") {
                    now = LocalTime.of(23, 0)
                }

                val showRooms = layout?.get("showRooms")?.asBoolean ?: true
                val showTeachers = layout?.get("showTeachers")?.asBoolean ?: false
                fun label(lesson: Triple<com.google.gson.JsonObject, String, com.google.gson.JsonObject?>): String {
                    val slot = lesson.first
                    val details = listOfNotNull(
                        if (showRooms) lesson.third?.get("room")?.asString?.takeIf { it.isNotBlank() } else null,
                        if (showTeachers) lesson.third?.get("teacher")?.asString?.takeIf { it.isNotBlank() } else null
                    ).joinToString(" · ")
                    return "${lesson.second} ${slot.get("start").asString}–${slot.get("end").asString}" +
                        if (details.isBlank()) "" else " · $details"
                }
                val current = lessons.firstOrNull { lesson ->
                    val start = LocalTime.parse(lesson.first.get("start").asString, timeFormatter)
                    val end = LocalTime.parse(lesson.first.get("end").asString, timeFormatter)
                    !now.isBefore(start) && now.isBefore(end)
                }
                val next = lessons.firstOrNull { lesson -> now.isBefore(LocalTime.parse(lesson.first.get("start").asString, timeFormatter)) }
                val target = current?.first?.get("end")?.asString
                    ?: next?.first?.get("start")?.asString.orEmpty()
                val remaining = target.takeIf { it.isNotBlank() }?.let {
                    Duration.between(now, LocalTime.parse(it, timeFormatter)).toMinutes().coerceAtLeast(0)
                }
                val heroMode = layout?.get("heroMode")?.asString ?: "ring"
                if (heroMode == "hidden") {
                    views.setViewVisibility(R.id.widget_current, View.GONE)
                    views.setViewVisibility(R.id.widget_next, View.GONE)
                    views.setViewVisibility(R.id.widget_timer, View.GONE)
                } else {
                    views.setViewVisibility(R.id.widget_current, View.VISIBLE)
                    views.setViewVisibility(R.id.widget_next, View.VISIBLE)
                    views.setViewVisibility(R.id.widget_timer, if (heroMode == "ring" && remaining != null) View.VISIBLE else View.GONE)
                    views.setTextViewText(R.id.widget_current, current?.let(::label) ?: if (next != null) "Наступне: ${label(next)}" else "Сьогодні занять немає")
                    views.setTextViewText(R.id.widget_next, if (current != null) "Далі: ${next?.let(::label) ?: "кінець дня"}" else "")
                    views.setTextViewText(R.id.widget_timer, remaining?.let { "Залишилось ${it} хв" } ?: "")
                    if (heroMode == "minimal_text") views.setTextViewTextSize(R.id.widget_current, android.util.TypedValue.COMPLEX_UNIT_SP, 20f)
                    else views.setTextViewTextSize(R.id.widget_current, android.util.TypedValue.COMPLEX_UNIT_SP, 16f)
                }

                val activeTasks = buildList {
                    store.getTasks().filterNot { it.done }.forEach { add(it.title) }
                    config.getAsJsonArray("tasks")?.forEach { item ->
                        if (item.isJsonObject && item.asJsonObject.get("done")?.asBoolean != true) {
                            item.asJsonObject.get("title")?.asString?.takeIf { it.isNotBlank() }?.let(::add)
                        }
                    }
                }.distinct().take(3)
                val tomorrow = today.plusDays(1)
                val upcomingExams = config.getAsJsonArray("exams")?.mapNotNull { item ->
                    if (!item.isJsonObject) null else {
                        val exam = item.asJsonObject
                        val date = exam.get("dateISO")?.asString
                        if (date != null && date >= today.toString()) {
                            date to (exam.get("subject")?.asString ?: "Іспит")
                        } else null
                    }
                }?.sortedBy { it.first }?.take(3).orEmpty()
                val debugExams = if (debugState == "exam_tomorrow" && upcomingExams.isEmpty()) {
                    listOf(tomorrow.toString() to "Test exam")
                } else upcomingExams
                val breakText = if (layout?.get("showBreaks")?.asBoolean != false) {
                    schedule.getAsJsonArray("breaks")?.firstOrNull { item ->
                        if (!item.isJsonObject) false else {
                            val pause = item.asJsonObject
                            val start = LocalTime.parse(pause.get("start").asString, timeFormatter)
                            val end = LocalTime.parse(pause.get("end").asString, timeFormatter)
                            !now.isAfter(end)
                        }
                    }?.let { item ->
                        val pause = item.asJsonObject
                        "Перерва ${pause.get("start").asString}–${pause.get("end").asString}"
                    }
                } else null
                fun renderBlock(block: String): String? = when (block) {
                    "timeline" -> current?.let { "Зараз: ${label(it)}" }
                        ?: next?.let { "Розклад: ${label(it)}" }
                    "tasks" -> activeTasks.takeIf { it.isNotEmpty() }?.let { "Завдання: ${it.joinToString(", ")}" }
                    "exams" -> debugExams.takeIf { it.isNotEmpty() }?.let { "Іспити: ${it.joinToString(", ") { exam -> exam.second }}" }
                    "next_day" -> {
                        val nextDay = activeDays.firstOrNull { it > day } ?: activeDays.firstOrNull()
                        nextDay?.let { weekday ->
                            val nextSlots = schedule.getAsJsonObject("timetable")?.getAsJsonArray(weekday.toString())
                            val nextSubjectId = nextSlots?.firstOrNull { !it.isJsonNull }?.asString
                            val nextSubject = nextSubjectId?.let { subjectsById[it]?.get("name")?.asString }
                            "Наступний навчальний день: ${listOf("Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб")[weekday]}" +
                                (nextSubject?.let { " · $it" } ?: "")
                        }
                    }
                    "free_windows" -> {
                        val gap = lessons.zipWithNext().firstOrNull { pair ->
                            val end = LocalTime.parse(pair.first.first.get("end").asString, timeFormatter)
                            val start = LocalTime.parse(pair.second.first.get("start").asString, timeFormatter)
                            Duration.between(end, start).toMinutes() > 0
                        }
                        gap?.let { pair -> "Вікно: ${pair.first.first.get("end").asString}–${pair.second.first.get("start").asString}" }
                    }
                    else -> null
                }
                fun blocks(key: String) = layout?.getAsJsonArray(key)
                    ?.mapNotNull { if (it.isJsonPrimitive) it.asString else null }
                    ?.distinct()
                    .orEmpty()
                var leftContent = blocks("leftBlocks").mapNotNull(::renderBlock).toMutableList()
                var rightContent = blocks("rightBlocks").mapNotNull(::renderBlock).toMutableList()
                if (debugState == "weekend_recap") leftContent.add(0, "Підсумок навчального тижня")
                if (blocks("leftBlocks").isEmpty() && blocks("rightBlocks").isEmpty()) {
                    leftContent = listOf("timeline", "tasks", "exams").mapNotNull(::renderBlock).toMutableList()
                }
                if (breakText != null) leftContent.add(0, breakText)

                if (layout?.get("showStatsRow")?.asBoolean != false) {
                    val importedGrades = config.getAsJsonArray("exams")?.mapNotNull { item ->
                        if (!item.isJsonObject) null else item.asJsonObject.get("grade")?.asString?.toDoubleOrNull()
                    }.orEmpty()
                    val grades = (store.getSubjectExtras().values.flatMap { it.grades } + importedGrades)
                        .filter { it in 0.0..10.0 }
                    val average = grades.takeIf { it.isNotEmpty() }?.average()
                    val attendance = store.getSubjectAttendance().values
                    val attended = attendance.sumOf { it.present } + store.attendance.present
                    val missed = attendance.sumOf { it.absent } + store.attendance.absent
                    val tileValues = mapOf(
                        "tasks" to activeTasks.size.toString(),
                        "exams" to debugExams.size.toString(),
                        "load" to "${lessons.size}",
                        "streak" to "—",
                        "lessons_left" to lessons.count {
                            LocalTime.parse(it.first.get("end").asString, timeFormatter).isAfter(now)
                        }.toString(),
                        "gpa" to (average?.let { "%.1f".format(it) } ?: "—"),
                        "attendance" to if (attended + missed == 0) "—" else "${(attended * 100) / (attended + missed)}%"
                    )
                    val tileNames = mapOf(
                        "tasks" to "Завд.", "exams" to "Ісп.", "load" to "Навантаж.", "streak" to "Серія",
                        "lessons_left" to "Залишилось", "gpa" to "GPA", "attendance" to "Відвід."
                    )
                    val tileIds = layout?.getAsJsonArray("statTiles")?.mapNotNull {
                        if (it.isJsonPrimitive) it.asString else null
                    } ?: listOf("tasks", "exams", "load")
                    views.setTextViewText(
                        R.id.widget_stats,
                        tileIds.take(3).joinToString(" · ") { id -> "${tileNames[id] ?: id} ${tileValues[id] ?: "—"}" }
                    )
                    views.setViewVisibility(R.id.widget_stats, View.VISIBLE)
                } else {
                    views.setTextViewText(R.id.widget_stats, "")
                    views.setViewVisibility(R.id.widget_stats, View.GONE)
                }

                val useColumns = leftContent.isNotEmpty() && rightContent.isNotEmpty()
                views.setViewVisibility(R.id.widget_columns, if (useColumns) View.VISIBLE else View.GONE)
                views.setViewVisibility(R.id.widget_content, if (useColumns) View.GONE else View.VISIBLE)
                if (useColumns) {
                    views.setTextViewText(R.id.widget_left_column, leftContent.joinToString("\n"))
                    views.setTextViewText(R.id.widget_right_column, rightContent.joinToString("\n"))
                } else {
                    val fullWidth = (leftContent + rightContent).distinct()
                    views.setTextViewText(R.id.widget_content, fullWidth.joinToString("\n"))
                }
                views.setViewVisibility(R.id.widget_tasks, View.GONE)
                views.setViewVisibility(R.id.widget_break, View.GONE)
                views.setViewVisibility(R.id.widget_exams, View.GONE)
                views.setViewVisibility(R.id.widget_footer, if (layout?.get("showFooter")?.asBoolean != false) View.VISIBLE else View.GONE)
                views.setTextViewText(R.id.widget_footer, if (layout?.get("showFooter")?.asBoolean != false) "Student Planner · ${LocalDate.now().format(DateTimeFormatter.ofPattern("EEE, d MMM"))}" else "")
            } catch (error: Exception) {
                Log.e(TAG, "Failed to render widget from imported config", error)
                views.setTextViewText(R.id.widget_current, "Не вдалося прочитати розклад")
                views.setTextViewText(R.id.widget_content, "")
            }
        }
    }
}

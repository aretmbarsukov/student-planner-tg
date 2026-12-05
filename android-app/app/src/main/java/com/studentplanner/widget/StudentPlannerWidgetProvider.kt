package com.studentplanner.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.os.Bundle
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.core.graphics.ColorUtils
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

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle
    ) {
        super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
        updateWidget(context, appWidgetManager, appWidgetId)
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

        private fun createRoundedCardBitmap(
            width: Int,
            height: Int,
            radius: Float,
            colorStart: Int,
            colorEnd: Int,
            borderColor: Int,
            strokeWidth: Float,
            glowColor: Int? = null
        ): Bitmap {
            val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            val rect = RectF(strokeWidth, strokeWidth, width - strokeWidth, height - strokeWidth)

            val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                shader = LinearGradient(
                    0f, 0f, width.toFloat(), height.toFloat(),
                    colorStart, colorEnd, Shader.TileMode.CLAMP
                )
            }
            canvas.drawRoundRect(rect, radius, radius, fillPaint)

            if (glowColor != null) {
                val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    shader = RadialGradient(
                        width * 0.85f, height * 0.12f, width * 0.65f,
                        ColorUtils.setAlphaComponent(glowColor, 45),
                        Color.TRANSPARENT,
                        Shader.TileMode.CLAMP
                    )
                }
                canvas.save()
                val clipPath = android.graphics.Path().apply { addRoundRect(rect, radius, radius, android.graphics.Path.Direction.CW) }
                canvas.clipPath(clipPath)
                canvas.drawRect(rect, glowPaint)
                canvas.restore()
            }

            val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.STROKE
                this.strokeWidth = strokeWidth
                color = ColorUtils.setAlphaComponent(borderColor, 140)
            }
            canvas.drawRoundRect(rect, radius, radius, borderPaint)
            return bmp
        }

        fun updateWidget(context: Context, manager: AppWidgetManager, appWidgetId: Int) {
            val store = ConfigStore(context)
            val palette = ThemePalettes.byId(store.themeId)
            val views = RemoteViews(context.packageName, R.layout.widget_student_planner)
            val options = manager.getAppWidgetOptions(appWidgetId)
            val minHeightDp = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 180)
            val isCompact = minHeightDp in 1..145

            val bg1 = Color.parseColor(palette.background)
            val bg2 = Color.parseColor(palette.bg2)
            val cardColor = Color.parseColor(palette.card)
            val borderColor = Color.parseColor(palette.border)
            val primaryText = Color.parseColor(palette.primaryText)
            val secondaryText = Color.parseColor(palette.secondaryText)
            val accentColor = Color.parseColor(palette.accent)

            val outerBmp = createRoundedCardBitmap(320, 200, 26f, bg1, bg2, borderColor, 1.5f, accentColor)
            val cardBmp = createRoundedCardBitmap(240, 88, 18f, cardColor, cardColor, borderColor, 1.0f)
            val pillBmp = createRoundedCardBitmap(104, 52, 16f, cardColor, cardColor, borderColor, 1.0f)

            views.setImageViewBitmap(R.id.widget_bg_image, outerBmp)
            views.setImageViewBitmap(R.id.widget_hero_bg, cardBmp)
            views.setImageViewBitmap(R.id.widget_kpi_1_bg, pillBmp)
            views.setImageViewBitmap(R.id.widget_kpi_2_bg, pillBmp)
            views.setImageViewBitmap(R.id.widget_kpi_3_bg, pillBmp)
            views.setImageViewBitmap(R.id.widget_left_bg, cardBmp)
            views.setImageViewBitmap(R.id.widget_right_bg, cardBmp)
            views.setImageViewBitmap(R.id.widget_content_bg, cardBmp)

            listOf(
                R.id.widget_title, R.id.widget_current,
                R.id.widget_kpi_1_val, R.id.widget_kpi_2_val, R.id.widget_kpi_3_val,
                R.id.widget_left_column, R.id.widget_right_column, R.id.widget_content
            ).forEach { views.setTextColor(it, primaryText) }

            listOf(
                R.id.widget_date, R.id.widget_next, R.id.widget_timer,
                R.id.widget_kpi_1_lbl, R.id.widget_kpi_2_lbl, R.id.widget_kpi_3_lbl,
                R.id.widget_footer
            ).forEach { views.setTextColor(it, secondaryText) }

            views.setTextColor(R.id.widget_status_pill, accentColor)

            val config = store.rawConfig
            val profile = config?.getAsJsonObject("profile")
            views.setTextViewText(R.id.widget_title, profile?.get("group")?.asString?.takeIf { it.isNotBlank() } ?: "Student Planner")
            views.setTextViewText(R.id.widget_date, LocalDate.now().format(DateTimeFormatter.ofPattern("EEE, d MMM")))

            if (config == null) {
                views.setViewVisibility(R.id.widget_hero_card, View.VISIBLE)
                views.setTextViewText(R.id.widget_status_pill, "● ГОТОВИЙ ДО РОБОТИ")
                views.setTextViewText(R.id.widget_current, "Торкнись, щоб додати розклад")
                views.setTextViewText(R.id.widget_next, "Можна завантажити .json або демо за 1 дотик")
                views.setTextViewText(R.id.widget_timer, "")
                views.setViewVisibility(R.id.widget_stats_row, View.GONE)
                views.setViewVisibility(R.id.widget_columns, View.GONE)
                views.setViewVisibility(R.id.widget_content_card, View.GONE)
                views.setViewVisibility(R.id.widget_footer, View.GONE)
            } else {
                renderConfiguredWidget(views, config, store, isCompact)
            }

            fun openTabIntent(tabIndex: Int, reqCode: Int): PendingIntent {
                val intent = Intent(context, MainActivity::class.java).apply {
                    putExtra(MainActivity.EXTRA_TAB, tabIndex)
                    flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
                return PendingIntent.getActivity(
                    context, reqCode, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            }
            views.setOnClickPendingIntent(R.id.widget_root, openTabIntent(0, 100))
            views.setOnClickPendingIntent(R.id.widget_stats_row, openTabIntent(1, 101))
            manager.updateAppWidget(appWidgetId, views)
        }

        private fun renderConfiguredWidget(
            views: RemoteViews,
            config: JsonObject,
            store: ConfigStore,
            isCompact: Boolean
        ) {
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
                    val id = if (timetable != null && index < timetable.size()) timetable[index].takeUnless { it.isJsonNull }?.asString else null
                    val subject = id?.let { subjectsById[it] } ?: return@mapNotNull null
                    val name = subject.get("name")?.asString ?: "Заняття ${index + 1}"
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
                fun label(lesson: Triple<JsonObject, String, JsonObject?>): String {
                    val slot = lesson.first
                    val details = listOfNotNull(
                        if (showRooms) lesson.third?.get("room")?.asString?.takeIf { it.isNotBlank() } else null,
                        if (showTeachers) lesson.third?.get("teacher")?.asString?.takeIf { it.isNotBlank() } else null
                    ).joinToString(" · ")
                    return "${lesson.second} (${slot.get("start").asString}–${slot.get("end").asString})" +
                        if (details.isBlank()) "" else " · $details"
                }

                val current = lessons.firstOrNull { lesson ->
                    val start = LocalTime.parse(lesson.first.get("start").asString, timeFormatter)
                    val end = LocalTime.parse(lesson.first.get("end").asString, timeFormatter)
                    !now.isBefore(start) && now.isBefore(end)
                }
                val next = lessons.firstOrNull { lesson -> now.isBefore(LocalTime.parse(lesson.first.get("start").asString, timeFormatter)) }
                val target = current?.first?.get("end")?.asString ?: next?.first?.get("start")?.asString.orEmpty()
                val remaining = target.takeIf { it.isNotBlank() }?.let {
                    Duration.between(now, LocalTime.parse(it, timeFormatter)).toMinutes().coerceAtLeast(1)
                }

                val heroMode = layout?.get("heroMode")?.asString ?: "ring"
                if (heroMode == "hidden") {
                    views.setViewVisibility(R.id.widget_hero_card, View.GONE)
                } else {
                    views.setViewVisibility(R.id.widget_hero_card, View.VISIBLE)
                    views.setTextViewText(
                        R.id.widget_status_pill,
                        when {
                            current != null -> "● ЗАРАЗ ТРИВАЄ"
                            next != null -> "⏭ НАСТУПНЕ"
                            else -> "✨ ВІЛЬНИЙ ЧАС"
                        }
                    )
                    views.setTextViewText(
                        R.id.widget_current,
                        current?.let { it.second } ?: next?.second ?: "Сьогодні занять немає"
                    )
                    val subLine = when {
                        current != null -> {
                            val room = if (showRooms) current.third?.get("room")?.asString?.takeIf { it.isNotBlank() }?.let { " · ауд. $it" } ?: "" else ""
                            "${current.first.get("start").asString}–${current.first.get("end").asString}$room" +
                                (next?.let { "  •  Далі: ${it.second}" } ?: "")
                        }
                        next != null -> label(next)
                        else -> "Гарного відпочинку!"
                    }
                    views.setTextViewText(R.id.widget_next, subLine)
                    views.setViewVisibility(R.id.widget_timer, if (heroMode == "ring" && remaining != null) View.VISIBLE else View.GONE)
                    views.setTextViewText(R.id.widget_timer, remaining?.let { "⏱ $it хв" } ?: "")
                    views.setTextViewTextSize(
                        R.id.widget_current,
                        TypedValue.COMPLEX_UNIT_SP,
                        if (heroMode == "minimal_text") 18f else 16f
                    )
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
                    listOf(tomorrow.toString() to "Контрольна")
                } else upcomingExams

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
                        "tasks" to "Завдання", "exams" to "Іспити", "load" to "Заняття", "streak" to "Серія",
                        "lessons_left" to "Залиш.", "gpa" to "GPA", "attendance" to "Відвід."
                    )
                    val tileIds = layout?.getAsJsonArray("statTiles")?.mapNotNull {
                        if (it.isJsonPrimitive) it.asString else null
                    } ?: listOf("tasks", "exams", "load")

                    val valIds = listOf(R.id.widget_kpi_1_val, R.id.widget_kpi_2_val, R.id.widget_kpi_3_val)
                    val lblIds = listOf(R.id.widget_kpi_1_lbl, R.id.widget_kpi_2_lbl, R.id.widget_kpi_3_lbl)
                    for (i in 0..2) {
                        val id = tileIds.getOrElse(i) { listOf("tasks", "exams", "load")[i] }
                        views.setTextViewText(valIds[i], tileValues[id] ?: "—")
                        views.setTextViewText(lblIds[i], tileNames[id] ?: id)
                    }
                    views.setViewVisibility(R.id.widget_stats_row, View.VISIBLE)
                } else {
                    views.setViewVisibility(R.id.widget_stats_row, View.GONE)
                }

                if (isCompact) {
                    views.setViewVisibility(R.id.widget_columns, View.GONE)
                    views.setViewVisibility(R.id.widget_content_card, View.GONE)
                    views.setViewVisibility(R.id.widget_footer, View.GONE)
                    return
                }

                val breakText = if (layout?.get("showBreaks")?.asBoolean != false) {
                    schedule.getAsJsonArray("breaks")?.firstOrNull { item ->
                        if (!item.isJsonObject) false else {
                            val end = LocalTime.parse(item.asJsonObject.get("end").asString, timeFormatter)
                            !now.isAfter(end)
                        }
                    }?.let { item ->
                        val pause = item.asJsonObject
                        "☕ Перерва ${pause.get("start").asString}–${pause.get("end").asString}"
                    }
                } else null

                fun renderBlock(block: String): String? = when (block) {
                    "timeline" -> current?.let { "▶ Зараз: ${it.second}" }
                        ?: next?.let { "⏭ Далі: ${label(it)}" }
                    "tasks" -> activeTasks.takeIf { it.isNotEmpty() }?.let { "✓ Завдання:\n• ${it.joinToString("\n• ")}" }
                    "exams" -> debugExams.takeIf { it.isNotEmpty() }?.let { "📝 Іспити:\n• ${it.joinToString("\n• ") { e -> e.second }}" }
                    "next_day" -> {
                        val nextDay = activeDays.firstOrNull { it > day } ?: activeDays.firstOrNull()
                        nextDay?.let { weekday ->
                            val nextSlots = schedule.getAsJsonObject("timetable")?.getAsJsonArray(weekday.toString())
                            val nextSubjectId = nextSlots?.firstOrNull { !it.isJsonNull }?.asString
                            val nextSubject = nextSubjectId?.let { subjectsById[it]?.get("name")?.asString }
                            "📅 ${listOf("Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб")[weekday]}" +
                                (nextSubject?.let { ": $it" } ?: "")
                        }
                    }
                    "free_windows" -> {
                        val gap = lessons.zipWithNext().firstOrNull { pair ->
                            val end = LocalTime.parse(pair.first.first.get("end").asString, timeFormatter)
                            val start = LocalTime.parse(pair.second.first.get("start").asString, timeFormatter)
                            Duration.between(end, start).toMinutes() > 0
                        }
                        gap?.let { pair -> "🕊 Вікно: ${pair.first.first.get("end").asString}–${pair.second.first.get("start").asString}" }
                    }
                    else -> null
                }

                fun blocks(key: String) = layout?.getAsJsonArray(key)
                    ?.mapNotNull { if (it.isJsonPrimitive) it.asString else null }
                    ?.distinct()
                    .orEmpty()

                var leftContent = blocks("leftBlocks").mapNotNull(::renderBlock).toMutableList()
                var rightContent = blocks("rightBlocks").mapNotNull(::renderBlock).toMutableList()
                if (debugState == "weekend_recap") leftContent.add(0, "📊 Підсумок тижня")
                if (blocks("leftBlocks").isEmpty() && blocks("rightBlocks").isEmpty()) {
                    leftContent = listOf("timeline", "tasks", "exams").mapNotNull(::renderBlock).toMutableList()
                }
                if (breakText != null) leftContent.add(0, breakText)

                val useColumns = leftContent.isNotEmpty() && rightContent.isNotEmpty()
                val fullWidth = (leftContent + rightContent).distinct()
                views.setViewVisibility(R.id.widget_columns, if (useColumns) View.VISIBLE else View.GONE)
                views.setViewVisibility(R.id.widget_content_card, if (!useColumns && fullWidth.isNotEmpty()) View.VISIBLE else View.GONE)

                if (useColumns) {
                    views.setTextViewText(R.id.widget_left_column, leftContent.joinToString("\n"))
                    views.setTextViewText(R.id.widget_right_column, rightContent.joinToString("\n"))
                } else if (fullWidth.isNotEmpty()) {
                    views.setTextViewText(R.id.widget_content, fullWidth.joinToString("\n"))
                }

                val showFooter = layout?.get("showFooter")?.asBoolean != false
                views.setViewVisibility(R.id.widget_footer, if (showFooter) View.VISIBLE else View.GONE)
                views.setTextViewText(R.id.widget_footer, if (showFooter) "Student Planner" else "")
            } catch (error: Exception) {
                Log.e(TAG, "Failed to render widget from imported config", error)
                views.setTextViewText(R.id.widget_current, "Не вдалося прочитати розклад")
                views.setViewVisibility(R.id.widget_columns, View.GONE)
                views.setViewVisibility(R.id.widget_content_card, View.GONE)
            }
        }
    }
}

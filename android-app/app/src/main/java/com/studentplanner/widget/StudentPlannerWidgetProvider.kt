package com.studentplanner.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.os.BatteryManager
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import com.google.gson.JsonObject
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import java.util.Locale

private fun JsonObject.objectOrNull(key: String): JsonObject? =
    if (has(key) && get(key).isJsonObject) getAsJsonObject(key) else null

private fun JsonObject.arrayOrNull(key: String) =
    if (has(key) && get(key).isJsonArray) getAsJsonArray(key) else null

private fun JsonObject.stringOrNull(key: String): String? =
    if (has(key) && get(key).isJsonPrimitive && !get(key).isJsonNull) get(key).asString else null

class StudentPlannerWidgetProvider : AppWidgetProvider() {

    override fun onEnabled(context: Context) {
        super.onEnabled(context)
        WidgetRefreshWorker.schedule(context)
    }

    override fun onDisabled(context: Context) {
        super.onDisabled(context)
        androidx.work.WorkManager.getInstance(context)
            .cancelUniqueWork(WidgetRefreshWorker.WORK_NAME)
        WidgetClock.cancel(context)
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        appWidgetIds.forEach { updateWidget(context, appWidgetManager, it) }
        if (appWidgetIds.isNotEmpty()) WidgetClock.schedule(context)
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

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        super.onDeleted(context, appWidgetIds)
        val store = ConfigStore(context)
        appWidgetIds.forEach { store.setWidgetDate(it, null) }
    }

    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            ACTION_UPDATE -> {
                // Drawing the backgrounds takes long enough to stutter the app it is sent from:
                // render off the main thread, one redraw at a time.
                val pending = goAsync()
                val app = context.applicationContext
                renderer.execute {
                    try {
                        updateAll(app)
                    } finally {
                        pending.finish()
                    }
                }
                return
            }
            ACTION_NAV -> {
                handleNavigation(context, intent, intent.getIntExtra(EXTRA_DIR, 0))
                return
            }
            ACTION_TODAY -> {
                handleNavigation(context, intent, 0)
                return
            }
        }
        super.onReceive(context, intent)
    }

    companion object {
        const val ACTION_UPDATE = "com.studentplanner.widget.ACTION_UPDATE"
        const val ACTION_NAV = "com.studentplanner.widget.ACTION_NAV"
        const val ACTION_TODAY = "com.studentplanner.widget.ACTION_TODAY"
        private const val EXTRA_WIDGET_ID = "widget_id"
        private const val EXTRA_DIR = "day_direction"
        private const val EXTRA_TARGET_DATE = "target_date"
        private const val TAG = "StudentPlannerWidget"
        private const val UPDATE_HINT_REQUEST = 0x3000_0002
        private const val DATED_OPEN_REQUEST = 0x2000_0000
        private val renderer = java.util.concurrent.Executors.newSingleThreadExecutor()

        private val lessonViewIds = intArrayOf(
            R.id.widget_lesson_1, R.id.widget_lesson_2, R.id.widget_lesson_3, R.id.widget_lesson_4,
            R.id.widget_lesson_5, R.id.widget_lesson_6, R.id.widget_lesson_7, R.id.widget_lesson_8,
            R.id.widget_lesson_9, R.id.widget_lesson_10
        )

        fun requestUpdate(context: Context) {
            val intent = Intent(context, StudentPlannerWidgetProvider::class.java).apply {
                action = ACTION_UPDATE
            }
            context.sendBroadcast(intent)
        }

        private fun updateAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val provider = ComponentName(context, StudentPlannerWidgetProvider::class.java)
            manager.getAppWidgetIds(provider).forEach { id ->
                // One broken widget must not stop the others from redrawing.
                try {
                    updateWidget(context, manager, id)
                } catch (error: Exception) {
                    DevTools.error(TAG, "Failed to update widget", error)
                }
            }
            // The next lesson start or end, or midnight: not just every 15 minutes.
            if (manager.getAppWidgetIds(provider).isNotEmpty()) WidgetClock.schedule(context)
        }

        private fun handleNavigation(context: Context, intent: Intent, direction: Int) {
            val id = intent.getIntExtra(EXTRA_WIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            if (id == AppWidgetManager.INVALID_APPWIDGET_ID) return
            val store = ConfigStore(context)
            val today = LocalDate.now()
            if (direction == 0) {
                store.setWidgetDate(id, null)
            } else {
                val base = store.widgetDate(id) ?: today
                val target = base.plusDays(direction.toLong())
                store.setWidgetDate(id, target.takeUnless { it == today })
            }
            updateWidget(context, AppWidgetManager.getInstance(context), id)
        }

        fun updateWidget(context: Context, manager: AppWidgetManager, appWidgetId: Int) {
            val store = ConfigStore(context)
            val lang = store.language
            val layout = store.layoutSnapshot()
            val options = runCatching { manager.getAppWidgetOptions(appWidgetId) }.getOrNull()
            val size = WidgetSizing.detect(options, layout.widgetSize)
            val palette = resolvePalette(context, store)
            // "full" layout: the classic widget with blocks, over the catalog style's own background.
            palette.catalog?.takeIf { it.tweaks.layout != "full" }?.let { theme ->
                try {
                    renderCatalog(context, manager, appWidgetId, store, theme, options, size)
                    return
                } catch (error: Exception) {
                    // A broken pack or picture must not leave an empty widget: the classic one is drawn.
                    DevTools.error(TAG, "Failed to render catalog style", error)
                }
            }
            val views = RemoteViews(context.packageName, R.layout.widget_student_planner)
            val config = store.rawConfig

            drawSurface(context, views, options, size, palette, store)

            val openIntent = Intent(context, MainActivity::class.java)
            val openPending = PendingIntent.getActivity(
                context, 0, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_root, openPending)

            if (config == null) {
                renderEmpty(views, lang, palette)
            } else {
                try {
                    val viewDate = renderWidget(context, views, store, config, lang, layout, size, appWidgetId)
                    val datedIntent = Intent(context, MainActivity::class.java).apply {
                        putExtra(EXTRA_TARGET_DATE, viewDate.toString())
                    }
                    val datedPending = PendingIntent.getActivity(
                        // One per widget: a shared code made every widget open the date of the last one drawn.
                        context, DATED_OPEN_REQUEST + appWidgetId, datedIntent,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    views.setOnClickPendingIntent(R.id.widget_root, datedPending)
                    showUpdateHint(context, views, lang)
                } catch (error: Exception) {
                    DevTools.error(TAG, "Failed to render widget", error)
                    views.setTextViewText(R.id.widget_current, AppStrings.t(lang, "widgetError"))
                    views.setTextColor(R.id.widget_current, Color.parseColor(palette.accent))
                    views.setViewVisibility(R.id.widget_timer, View.GONE)
                    views.setViewVisibility(R.id.widget_next_lesson, View.GONE)
                    views.setViewVisibility(R.id.widget_lessons_header, View.GONE)
                    views.setViewVisibility(R.id.widget_ring, View.GONE)
                    views.setViewVisibility(R.id.widget_lessons_card, View.GONE)
                    lessonViewIds.forEach { views.setViewVisibility(it, View.GONE) }
                    views.setViewVisibility(R.id.widget_stats, View.GONE)
                    views.setViewVisibility(R.id.widget_columns, View.GONE)
                    views.setViewVisibility(R.id.widget_content, View.GONE)
                    views.setViewVisibility(R.id.widget_footer, View.GONE)
                }
            }

            views.setContentDescription(R.id.widget_prev, AppStrings.t(lang, "prevDay"))
            views.setContentDescription(R.id.widget_next, AppStrings.t(lang, "nextDay"))
            views.setContentDescription(R.id.widget_today, AppStrings.t(lang, "today"))
            views.setOnClickPendingIntent(R.id.widget_prev, navigationPending(context, appWidgetId, -1))
            views.setOnClickPendingIntent(R.id.widget_next, navigationPending(context, appWidgetId, 1))
            views.setOnClickPendingIntent(R.id.widget_today, navigationPending(context, appWidgetId, 0))
            manager.updateAppWidget(appWidgetId, views)
        }

        /**
         * While a newer version waits, the title says so and a tap on it opens the update.
         * The rest of the widget opens the timetable as usual.
         */
        private fun showUpdateHint(context: Context, views: RemoteViews, lang: String) {
            AppUpdater.availableVersion(context) ?: return
            views.setTextViewText(R.id.widget_title, ExtraStrings.t(lang, "updWidget"))
            views.setOnClickPendingIntent(
                R.id.widget_title,
                Reminders.openAppIntent(context, UPDATE_HINT_REQUEST) { putExtra(UpdateCheckWorker.EXTRA_OPEN_UPDATE, true) }
            )
        }

        private fun navigationPending(context: Context, appWidgetId: Int, direction: Int): PendingIntent {
            val intent = Intent(context, StudentPlannerWidgetProvider::class.java).apply {
                action = if (direction == 0) ACTION_TODAY else ACTION_NAV
                putExtra(EXTRA_WIDGET_ID, appWidgetId)
                putExtra(EXTRA_DIR, direction)
            }
            val requestCode = appWidgetId * 16 + (direction + 2)
            return PendingIntent.getBroadcast(
                context, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun batteryLevel(context: Context): Int? {
            return try {
                val manager = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
                val level = manager?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
                if (level in 0..100) level else null
            } catch (_: Exception) {
                null
            }
        }

        private fun resolvePalette(context: Context, store: ConfigStore): ThemePalette {
            val systemDark =
                (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
                    Configuration.UI_MODE_NIGHT_YES
            return ThemePalettes.withAccent(ThemePalettes.byId(store.themeId, systemDark, store.styleTweaksJson), store.accent)
        }

        private fun drawSurface(
            context: Context,
            views: RemoteViews,
            options: Bundle?,
            size: WidgetSizeProfile,
            palette: ThemePalette,
            store: ConfigStore
        ) {
            val (width, height) = WidgetSizing.backgroundSize(options, size)
            // A catalog style in the "full" layout keeps its background: car, scrim and frame.
            val catalogBitmap = palette.catalog?.let { catalog ->
                runCatching {
                    CatalogWidget.surfaceBitmap(
                        context, ThemePack.get(), catalog, CatalogWidget.family(size),
                        width.coerceIn(60, 500).toDouble(), height.coerceIn(60, 800).toDouble(), store.backgroundImageUri
                    )
                }.getOrNull()
            }
            val bitmap = catalogBitmap
                ?: WidgetBackground.bitmap(context, width, height, palette, store.bgStyle, store.cardRadius, store.backgroundImageUri)
            views.setImageViewBitmap(R.id.widget_bg, bitmap)
            val radius = store.cardRadius
            val navPill = WidgetBackground.cardBitmap(context, 32, 32, palette, "pill", palette.pill)
            val todayPill = WidgetBackground.cardBitmap(context, 26, 26, palette, "pill", palette.pill)
            views.setImageViewBitmap(R.id.widget_prev_bg, navPill)
            views.setImageViewBitmap(R.id.widget_next_bg, navPill)
            views.setImageViewBitmap(R.id.widget_today_bg, todayPill)
            views.setImageViewBitmap(
                R.id.widget_hero_bg,
                WidgetBackground.cardBitmap(context, width, 105, palette, radius)
            )
            views.setImageViewBitmap(
                R.id.widget_lessons_bg,
                WidgetBackground.cardBitmap(context, width, 180, palette, radius)
            )
            val tileBg = WidgetBackground.cardBitmap(context, 110, 62, palette, radius, palette.cardAlt)
            views.setImageViewBitmap(R.id.widget_kpi_1_bg, tileBg)
            views.setImageViewBitmap(R.id.widget_kpi_2_bg, tileBg)
            views.setImageViewBitmap(R.id.widget_kpi_3_bg, tileBg)
            val blockBg = WidgetBackground.cardBitmap(context, maxOf(90, width / 2), 110, palette, radius, palette.card)
            views.setImageViewBitmap(R.id.widget_left_bg, blockBg)
            views.setImageViewBitmap(R.id.widget_right_bg, blockBg)
            views.setImageViewBitmap(
                R.id.widget_content_bg,
                WidgetBackground.cardBitmap(context, width, 90, palette, radius, palette.card)
            )
            views.setTextColor(R.id.widget_title, Color.parseColor(palette.primaryText))
            views.setTextColor(R.id.widget_day_label, Color.parseColor(palette.secondaryText))
            views.setTextColor(R.id.widget_prev, Color.parseColor(palette.secondaryText))
            views.setTextColor(R.id.widget_next, Color.parseColor(palette.secondaryText))
            views.setTextColor(R.id.widget_today, Color.parseColor(palette.secondaryText))
            views.setTextColor(R.id.widget_current, Color.parseColor(palette.primaryText))
            views.setTextColor(R.id.widget_status_pill, Color.parseColor(palette.accent))
            views.setTextColor(R.id.widget_timer, Color.parseColor(palette.secondaryText))
            views.setTextColor(R.id.widget_next_lesson, Color.parseColor(palette.secondaryText))
            views.setTextColor(R.id.widget_lessons_header, Color.parseColor(palette.secondaryText))
            lessonViewIds.forEach { views.setTextColor(it, Color.parseColor(palette.primaryText)) }
            views.setTextColor(R.id.widget_stats, Color.parseColor(palette.primaryText))
            views.setViewVisibility(R.id.widget_stats, View.GONE)
            views.setTextColor(R.id.widget_left_column, Color.parseColor(palette.primaryText))
            views.setTextColor(R.id.widget_right_column, Color.parseColor(palette.primaryText))
            views.setTextColor(R.id.widget_content, Color.parseColor(palette.primaryText))
            views.setTextColor(R.id.widget_footer, Color.parseColor(palette.secondaryText))
            listOf(R.id.widget_kpi_1_val, R.id.widget_kpi_2_val, R.id.widget_kpi_3_val)
                .forEach { views.setTextColor(it, Color.parseColor(palette.primaryText)) }
            listOf(R.id.widget_kpi_1_lbl, R.id.widget_kpi_2_lbl, R.id.widget_kpi_3_lbl)
                .forEach { views.setTextColor(it, Color.parseColor(palette.textMuted)) }
            views.setViewVisibility(R.id.widget_ring, View.GONE)
            views.setViewVisibility(R.id.widget_lessons_card, View.GONE)
        }

        private fun renderEmpty(views: RemoteViews, lang: String, palette: ThemePalette) {
            views.setTextViewText(R.id.widget_title, AppStrings.t(lang, "appName"))
            views.setTextViewText(R.id.widget_day_label, "")
            views.setTextViewText(R.id.widget_current, AppStrings.t(lang, "widgetNoData"))
            views.setTextViewTextSize(
                R.id.widget_current, android.util.TypedValue.COMPLEX_UNIT_SP, 14f
            )
            views.setTextViewText(R.id.widget_timer, "")
            views.setTextViewText(R.id.widget_next_lesson, "")
            views.setViewVisibility(R.id.widget_timer, View.GONE)
            views.setViewVisibility(R.id.widget_next_lesson, View.GONE)
            views.setViewVisibility(R.id.widget_ring, View.GONE)
            views.setViewVisibility(R.id.widget_lessons_header, View.GONE)
            views.setViewVisibility(R.id.widget_lessons_card, View.GONE)
            views.setViewVisibility(R.id.widget_stats, View.GONE)
            views.setViewVisibility(R.id.widget_columns, View.GONE)
            views.setViewVisibility(R.id.widget_content, View.GONE)
            views.setViewVisibility(R.id.widget_footer, View.GONE)
            lessonViewIds.forEach { views.setViewVisibility(it, View.GONE) }
            views.setTextColor(R.id.widget_current, Color.parseColor(palette.accent))
        }

        private fun renderWidget(
            context: Context,
            views: RemoteViews,
            store: ConfigStore,
            config: JsonObject,
            lang: String,
            layout: WidgetLayout,
            size: WidgetSizeProfile,
            appWidgetId: Int
        ): LocalDate {
            val today = LocalDate.now()
            val debug = store.debugState
            val (nowDate, now, viewDate) = renderClock(store, appWidgetId)

            val viewingToday = viewDate == nowDate
            val day = ScheduleEngine.resolve(store, viewDate)
            val profile = config.objectOrNull("profile")
            val group = profile?.stringOrNull("group").orEmpty()
            val use12h = store.use12Hour
            val palette = resolvePalette(context, store)
            val accent = Color.parseColor(palette.accent)

            views.setTextViewText(R.id.widget_title, group.ifBlank { AppStrings.t(lang, "appName") })
            val relativeLabel = when (viewDate) {
                today -> AppStrings.t(lang, "today")
                today.plusDays(1) -> AppStrings.t(lang, "tomorrow")
                today.minusDays(1) -> AppStrings.t(lang, "yesterday")
                else -> AppStrings.shortDate(lang, viewDate)
            }
            views.setTextViewText(
                R.id.widget_day_label,
                if (size == WidgetSizeProfile.SQUARE) "" else relativeLabel
            )
            views.setViewVisibility(
                R.id.widget_day_label,
                if (size == WidgetSizeProfile.SQUARE) View.GONE else View.VISIBLE
            )

            // Holidays without a lesson added for the date: the hero counts the days left.
            val vacation = day.vacation?.takeIf { !day.isSchoolDay }
            val current = if (viewingToday) ScheduleEngine.currentLesson(day, now) else null
            val next = if (viewingToday) ScheduleEngine.nextLesson(day, now) else null
            val activeBreak = if (viewingToday) ScheduleEngine.activeBreak(day, now) else null

            // A tall widget with a busy day switches to a compact body so every
            // lesson stays visible instead of being clipped at the bottom.
            var denseLessons = false
            var hideStats = false

            // ---- Hero -----------------------------------------------------
            val heroMode = layout.heroMode
            if (heroMode == "hidden") {
                views.setViewVisibility(R.id.widget_hero_card, View.GONE)
                views.setViewVisibility(R.id.widget_current, View.GONE)
                views.setViewVisibility(R.id.widget_timer, View.GONE)
                views.setViewVisibility(R.id.widget_next_lesson, View.GONE)
                views.setViewVisibility(R.id.widget_ring, View.GONE)
            } else {
                views.setViewVisibility(R.id.widget_hero_card, View.VISIBLE)
                val hero: String
                val secondary: String
                if (vacation != null) {
                    hero = SchoolCalendar.title(vacation, lang)
                    secondary = SchoolCalendar.countdown(vacation, viewDate, lang)
                } else if (!day.isSchoolDay) {
                    hero = AppStrings.t(lang, "widgetDayOff")
                    secondary = ""
                } else if (day.lessons.isEmpty()) {
                    hero = AppStrings.t(lang, "widgetNoLessons")
                    secondary = ""
                } else if (!viewingToday) {
                    hero = day.lessons[0].name
                    secondary = AppStrings.time(day.lessons[0].start.hour, day.lessons[0].start.minute, use12h)
                } else if (current != null) {
                    hero = current.name
                    secondary = if (layout.showRooms && current.room.isNotBlank()) current.room
                    else if (layout.showTeachers && current.teacher.isNotBlank()) current.teacher
                    else next?.let { AppStrings.t(lang, "widgetNext", lessonLabel(it, layout, use12h)) }.orEmpty()
                } else if (activeBreak != null && next != null) {
                    hero = next.name
                    secondary = AppStrings.time(next.start.hour, next.start.minute, use12h)
                } else if (next != null) {
                    hero = next.name
                    secondary = AppStrings.time(next.start.hour, next.start.minute, use12h)
                } else {
                    hero = AppStrings.t(lang, "widgetEndOfDay")
                    secondary = ""
                }
                views.setViewVisibility(R.id.widget_current, View.VISIBLE)
                views.setTextViewText(R.id.widget_current, hero)
                views.setTextColor(R.id.widget_current, Color.parseColor(palette.primaryText))
                views.setTextViewText(
                    R.id.widget_status_pill,
                    when {
                        current != null -> "● #${current.slot} · ${AppStrings.time(current.start.hour, current.start.minute, use12h)}"
                        activeBreak != null -> "☕ ${AppStrings.time(activeBreak.start.hour, activeBreak.start.minute, use12h)}–${AppStrings.time(activeBreak.end.hour, activeBreak.end.minute, use12h)}"
                        next != null -> "● #${next.slot} · ${AppStrings.time(next.start.hour, next.start.minute, use12h)}"
                        vacation != null -> ExtraStrings.t(lang, "vacationBadge")
                        else -> AppStrings.t(lang, "widgetFree").uppercase(AppStrings.locale(lang))
                    }
                )
                val activeColor = (current ?: next)?.color?.takeIf { it.isNotBlank() } ?: palette.accent
                views.setTextColor(R.id.widget_status_pill, WidgetBackground.parse(activeColor))
                val heroSize = when {
                    heroMode == "minimal_text" -> 18f
                    heroMode == "compact" -> 14f
                    size == WidgetSizeProfile.SQUARE -> 13f
                    size == WidgetSizeProfile.WIDE -> 15f
                    else -> 16f
                }
                views.setTextViewTextSize(
                    R.id.widget_current, android.util.TypedValue.COMPLEX_UNIT_SP, heroSize
                )

                if (secondary.isNotEmpty() && heroMode != "compact") {
                    views.setViewVisibility(R.id.widget_next_lesson, View.VISIBLE)
                    views.setTextViewText(R.id.widget_next_lesson, secondary)
                } else {
                    views.setViewVisibility(R.id.widget_next_lesson, View.GONE)
                }

                val timerText = when {
                    current != null -> AppStrings.t(
                        lang, "widgetMinLeft",
                        Duration.between(now, current.end).toMinutes().coerceAtLeast(0)
                    )
                    activeBreak != null -> AppStrings.t(
                        lang, "widgetBreak",
                        AppStrings.time(activeBreak.start.hour, activeBreak.start.minute, use12h),
                        AppStrings.time(activeBreak.end.hour, activeBreak.end.minute, use12h)
                    )
                    next != null -> AppStrings.t(
                        lang, "widgetStartsIn",
                        Duration.between(now, next.start).toMinutes().coerceAtLeast(0)
                    )
                    else -> ""
                }
                if (timerText.isNotEmpty() && size != WidgetSizeProfile.SQUARE) {
                    views.setViewVisibility(R.id.widget_timer, View.VISIBLE)
                    views.setTextViewText(R.id.widget_timer, timerText)
                } else {
                    views.setViewVisibility(R.id.widget_timer, View.GONE)
                }
                if (heroMode == "compact") {
                    views.setViewVisibility(R.id.widget_status_pill, View.GONE)
                    views.setViewVisibility(R.id.widget_timer, View.GONE)
                    val compactExtra = timerText.ifEmpty { if (vacation != null) secondary else "" }
                    views.setTextViewText(
                        R.id.widget_current,
                        if (compactExtra.isNotEmpty()) "$hero  ·  $compactExtra" else hero
                    )
                    views.setInt(R.id.widget_current, "setMaxLines", 1)
                }

                val showRing = heroMode == "ring"
                views.setViewVisibility(R.id.widget_ring, if (showRing) View.VISIBLE else View.GONE)
                views.setViewVisibility(
                    R.id.widget_hero_bg,
                    if (heroMode == "minimal_text") View.GONE else View.VISIBLE
                )
                if (showRing) {
                    val ringLesson = current ?: next
                    val totalSeconds = when {
                        current != null -> Duration.between(current.start, current.end).seconds
                        activeBreak != null -> Duration.between(activeBreak.start, activeBreak.end).seconds
                        else -> 0L
                    }.coerceAtLeast(1L)
                    val elapsedSeconds = when {
                        current != null -> Duration.between(current.start, now).seconds
                        activeBreak != null -> Duration.between(activeBreak.start, now).seconds
                        else -> 0L
                    }.coerceAtLeast(0L)
                    val targetTime = when {
                        current != null -> current.end
                        activeBreak != null -> activeBreak.end
                        next != null -> next.start
                        else -> null
                    }
                    val weekStats = ScheduleEngine.weekStats(store, today)
                    val vacationLeft = vacation?.daysLeft(viewDate)
                    val ringProgress = when {
                        vacation != null && vacationLeft != null ->
                            (vacation.totalDays - vacationLeft).toFloat() / vacation.totalDays
                        current != null || activeBreak != null ->
                            (elapsedSeconds.toFloat() / totalSeconds).coerceIn(0f, 1f)
                        next != null -> 0f
                        else -> weekStats.goalRate.toFloat()
                    }
                    val ringLabel = if (vacationLeft != null) {
                        vacationLeft.toString()
                    } else if (targetTime != null) {
                        val remaining = Duration.between(now, targetTime).seconds.coerceAtLeast(0)
                        ((remaining + 59) / 60).toString()
                    } else {
                        weekStats.doneThisWeek.toString()
                    }
                    val ringSub = if (vacationLeft != null) {
                        ExtraStrings.t(lang, "daysShort")
                    } else if (targetTime != null) {
                        when (lang) {
                            "ru" -> "мин"
                            "en", "es" -> "min"
                            else -> "хв"
                        }
                    } else {
                        "/${weekStats.taskGoal}"
                    }
                    val ringColor = ringLesson?.color?.takeIf { it.isNotBlank() } ?: palette.accent
                    views.setImageViewBitmap(
                        R.id.widget_ring,
                        WidgetBackground.progressRing(
                            context,
                            50,
                            ringProgress,
                            ringColor,
                            palette.trackBg,
                            ringLabel,
                            ringSub,
                            palette.primaryText,
                            palette.textMuted
                        )
                    )
                }
            }

            // ---- Lesson list ----------------------------------------------
            lessonViewIds.forEach { views.setViewVisibility(it, View.GONE) }
            views.setViewVisibility(R.id.widget_lessons_header, View.GONE)
            val capacity = if (layout.lessonsPerDay > 0) {
                minOf(size.lessonCapacity, layout.lessonsPerDay)
            } else {
                size.lessonCapacity
            }
            val showLessonList = capacity >= 2 && day.lessons.isNotEmpty() && size != WidgetSizeProfile.SQUARE
            if (showLessonList) {
                val display = buildLessonDisplay(day, current, now, viewingToday, capacity, layout.lessonsPerDay)
                denseLessons = size == WidgetSizeProfile.TALL && display.size >= 4
                hideStats = size == WidgetSizeProfile.TALL && display.size >= 8
                views.setViewVisibility(
                    R.id.widget_lessons_card,
                    if (display.isNotEmpty()) View.VISIBLE else View.GONE
                )
                if (display.isNotEmpty() && !size.isCompact && !denseLessons) {
                    views.setViewVisibility(R.id.widget_lessons_header, View.VISIBLE)
                    views.setTextViewText(
                        R.id.widget_lessons_header,
                        "${AppStrings.t(lang, "tabSchedule").uppercase(AppStrings.locale(lang))} · ${day.lessons.size}"
                    )
                }
                if (denseLessons) {
                    // Compact hero: title + time only, no ring/pill/next line.
                    views.setViewVisibility(R.id.widget_ring, View.GONE)
                    views.setViewVisibility(R.id.widget_status_pill, View.GONE)
                    views.setViewVisibility(R.id.widget_timer, View.GONE)
                    views.setViewVisibility(R.id.widget_next_lesson, View.GONE)
                    views.setTextViewTextSize(
                        R.id.widget_current, android.util.TypedValue.COMPLEX_UNIT_SP, 14f
                    )
                    views.setInt(R.id.widget_current, "setMaxLines", 1)
                }
                val lessonTextSize = when {
                    display.size >= 10 -> 9f
                    display.size >= 8 -> 9.5f
                    display.size >= 6 -> 10f
                    size == WidgetSizeProfile.WIDE -> 10.5f
                    else -> 11f
                }
                display.forEachIndexed { index, lesson ->
                    if (index >= lessonViewIds.size) return@forEachIndexed
                    val viewId = lessonViewIds[index]
                    val text = buildString {
                        append(if (lesson == current) "▶ " else "   ")
                        append(lessonLabel(lesson, layout, use12h))
                    }
                    views.setViewVisibility(viewId, View.VISIBLE)
                    views.setTextViewText(viewId, text)
                    val passed = viewingToday && lesson.end.isBefore(now)
                    views.setTextColor(
                        viewId,
                        when {
                            lesson == current -> accent
                            passed -> Color.parseColor(palette.secondaryText)
                            else -> Color.parseColor(palette.primaryText)
                        }
                    )
                    views.setTextViewTextSize(
                        viewId,
                        android.util.TypedValue.COMPLEX_UNIT_SP,
                        lessonTextSize
                    )
                }
            }

            // ---- Stats row -------------------------------------------------
            val tasks = activeTaskTitles(store, config)
            val exams = ScheduleEngine.examEntries(store).toMutableList()
            if (debug == "exam_tomorrow" && exams.none { it.date == today.plusDays(1) }) {
                exams.add(ExamEntry("debug", "Test exam", today.plusDays(1), "", null))
            }
            val upcomingExams = exams.filter { it.grade == null && it.date != null && it.date >= today }
                .sortedBy { it.date }
            val average = ScheduleEngine.averageGrade(store)
            val attendance = ScheduleEngine.attendancePercent(store)
            val lessonsLeft = if (viewingToday) day.lessons.count { it.end.isAfter(now) } else day.lessons.size
            val tileValues = mapOf(
                "tasks" to tasks.size.toString(),
                "exams" to upcomingExams.size.toString(),
                "load" to day.lessons.size.toString(),
                "streak" to ScheduleEngine.streak(store, today).toString(),
                "lessons_left" to lessonsLeft.toString(),
                "gpa" to (average?.let { String.format(Locale.US, "%.1f", it) } ?: "—"),
                "attendance" to (attendance?.let { "$it%" } ?: "—")
            )
            val tileNames = mapOf(
                "tasks" to AppStrings.t(lang, "statTasks"),
                "exams" to AppStrings.t(lang, "statExams"),
                "load" to AppStrings.t(lang, "statLoad"),
                "streak" to AppStrings.t(lang, "statStreak"),
                "lessons_left" to AppStrings.t(lang, "statLessonsLeft"),
                "gpa" to AppStrings.t(lang, "statGpa"),
                "attendance" to AppStrings.t(lang, "statAttendance")
            )
            if (size.showsStats && layout.showStatsRow && !hideStats) {
                views.setViewVisibility(R.id.widget_stats, View.VISIBLE)
                views.setViewVisibility(R.id.widget_stats_row, View.VISIBLE)
                views.setTextViewText(
                    R.id.widget_stats,
                    layout.statTiles.take(3).joinToString("   ") { id ->
                        "${tileNames[id] ?: id} ${tileValues[id] ?: "—"}"
                    }
                )
                val valueIds = listOf(R.id.widget_kpi_1_val, R.id.widget_kpi_2_val, R.id.widget_kpi_3_val)
                val labelIds = listOf(R.id.widget_kpi_1_lbl, R.id.widget_kpi_2_lbl, R.id.widget_kpi_3_lbl)
                layout.statTiles.take(3).forEachIndexed { index, id ->
                    views.setTextViewText(valueIds[index], tileValues[id] ?: "—")
                    views.setTextViewText(labelIds[index], tileNames[id] ?: id)
                }
            } else {
                views.setViewVisibility(R.id.widget_stats, View.GONE)
                views.setViewVisibility(R.id.widget_stats_row, View.GONE)
            }

            // ---- Optional blocks / columns ---------------------------------
            val tiles = mutableMapOf<String, String>()
            tiles["timeline"] = buildString {
                val anchor = current ?: next
                if (anchor != null) append(AppStrings.t(lang, "widgetNext", lessonLabel(anchor, layout, use12h)))
            }
            tiles["tasks"] = tasks.take(3).takeIf { it.isNotEmpty() }
                ?.joinToString(", ")?.let { AppStrings.t(lang, "widgetTasks", it) } ?: ""
            tiles["exams"] = upcomingExams.take(2).takeIf { it.isNotEmpty() }
                ?.joinToString(", ") { exam ->
                    val date = exam.date
                    val prefix = if (date != null) AppStrings.shortDate(lang, date) + " " else ""
                    "$prefix${exam.subject}"
                }?.let { AppStrings.t(lang, "widgetExams", it) } ?: ""
            tiles["next_day"] = buildNextDayText(store, viewDate, lang, use12h)
            tiles["free_windows"] = buildFreeWindowsText(day, lang, use12h)

            val contentLines = mutableListOf<String>()
            if (size.showsBlocks && !denseLessons) {
                val leftLines = layout.leftBlocks.mapNotNull { id -> tiles[id]?.takeIf { it.isNotBlank() } }
                val rightLines = layout.rightBlocks.mapNotNull { id -> tiles[id]?.takeIf { it.isNotBlank() } }
                if (leftLines.isNotEmpty() && rightLines.isNotEmpty()) {
                    views.setViewVisibility(R.id.widget_columns, View.VISIBLE)
                    views.setViewVisibility(R.id.widget_content, View.GONE)
                    views.setViewVisibility(R.id.widget_content_card, View.GONE)
                    views.setTextViewText(R.id.widget_left_column, leftLines.joinToString("\n"))
                    views.setTextViewText(R.id.widget_right_column, rightLines.joinToString("\n"))
                } else {
                    contentLines.addAll((leftLines + rightLines).distinct())
                    views.setViewVisibility(R.id.widget_columns, View.GONE)
                }
            } else {
                views.setViewVisibility(R.id.widget_columns, View.GONE)
            }

            if (ScheduleEngine.shouldShowWeekendRecap(store, today) && viewingToday &&
                contentLines.isEmpty() && debug != "in_lesson" && debug != "big_break"
            ) {
                val stats = ScheduleEngine.weekStats(store, today)
                contentLines.add(
                    "${AppStrings.t(lang, "statsWeek", stats.weekNumber)} · " +
                        "${CountText.lessons(lang, stats.lessonsTotal)} · " +
                        "${stats.doneThisWeek}/${stats.taskGoal}"
                )
            }
            if (debug == "weekend_recap") {
                val stats = ScheduleEngine.weekStats(store, today)
                contentLines.add(
                    0,
                    "${AppStrings.t(lang, "statsWeek", stats.weekNumber)} · " +
                        "${CountText.lessons(lang, stats.lessonsTotal)} · " +
                        "${AppStrings.t(lang, "statsLoad")} ${stats.loadPercent}%"
                )
            }
            if (contentLines.isNotEmpty() && size.showsBlocks) {
                views.setViewVisibility(R.id.widget_content, View.VISIBLE)
                views.setViewVisibility(R.id.widget_content_card, View.VISIBLE)
                views.setTextViewText(R.id.widget_content, contentLines.distinct().joinToString("\n"))
            } else {
                views.setViewVisibility(R.id.widget_content, View.GONE)
                views.setViewVisibility(R.id.widget_content_card, View.GONE)
            }

            // ---- Footer ----------------------------------------------------
            if (size.showsFooter && layout.showFooter && !denseLessons) {
                val battery = if (store.showBattery) batteryLevel(context) else null
                val footer = buildString {
                    append(
                        AppStrings.t(
                            lang, "widgetFooter",
                            AppStrings.shortDate(lang, viewDate),
                            day.lessons.size
                        )
                    )
                    if (battery != null) {
                        append("  ·  ")
                        append(AppStrings.t(lang, "widgetBattery", battery))
                    }
                    if (tasks.isNotEmpty()) {
                        append("  ·  ")
                        append("✓ ${tasks.size}")
                    }
                }
                views.setViewVisibility(R.id.widget_footer, View.VISIBLE)
                views.setTextViewText(R.id.widget_footer, footer)
            } else {
                views.setViewVisibility(R.id.widget_footer, View.GONE)
            }
            views.setTextColor(
                R.id.widget_today,
                Color.parseColor(if (store.widgetDate(appWidgetId) != null) palette.accent else palette.secondaryText)
            )
            return viewDate
        }

        /** Today, the time and the day shown; the dev tools can simulate a lesson or a break. */
        private fun renderClock(store: ConfigStore, appWidgetId: Int): Triple<LocalDate, LocalTime, LocalDate> {
            val today = LocalDate.now()
            val debug = store.debugState
            var nowDate = today
            var now = LocalTime.now()
            var viewDate = store.widgetDate(appWidgetId) ?: today

            if (debug == "in_lesson" || debug == "big_break" || debug == "exam_tomorrow") {
                val active = ScheduleEngine.activeDays(store).minOrNull() ?: 1
                val todayDow = today.dayOfWeek.value % 7
                val diff = ((active - todayDow) + 7) % 7
                nowDate = today.plusDays(diff.toLong())
                viewDate = nowDate
                val simulatedDay = ScheduleEngine.resolve(store, nowDate)
                when (debug) {
                    "in_lesson" -> simulatedDay.lessons.firstOrNull()?.let { lesson ->
                        val minutes = Duration.between(lesson.start, lesson.end).toMinutes()
                        now = lesson.start.plusMinutes(minutes / 2)
                    }
                    "big_break" -> simulatedDay.breaks.firstOrNull()?.let { brk ->
                        val minutes = Duration.between(brk.start, brk.end).toMinutes()
                        now = brk.start.plusMinutes(minutes / 2)
                    }
                    else -> now = LocalTime.of(12, 0)
                }
            } else if (debug == "weekend_recap") {
                now = LocalTime.of(23, 0)
                viewDate = nowDate
            }
            return Triple(nowDate, now, viewDate)
        }

        /** Real widget size in dp, or the size profile's own when the launcher gives none. */
        private fun widgetSizeDp(options: Bundle?, size: WidgetSizeProfile): Pair<Double, Double> {
            val width = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 0) ?: 0
            val height = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) ?: 0
            return if (width > 40 && height > 40) {
                width.coerceAtMost(600).toDouble() to height.coerceAtMost(900).toDouble()
            } else {
                size.dimensionsDp.first.toDouble() to size.dimensionsDp.second.toDouble()
            }
        }

        /**
         * A catalog style: the whole widget is drawn by CatalogWidget, as the iPhone
         * draws it. Returns the day shown, or null when there is no timetable yet.
         */
        private fun renderCatalog(
            context: Context,
            manager: AppWidgetManager,
            appWidgetId: Int,
            store: ConfigStore,
            theme: ThemeEngine.Theme,
            options: Bundle?,
            size: WidgetSizeProfile
        ) {
            val pack = ThemePack.get()
            val lang = store.language
            val config = store.rawConfig
            val layout = store.layoutSnapshot()
            val family = CatalogWidget.family(size)
            val (widthDp, heightDp) = widgetSizeDp(options, size)
            val (nowDate, now, viewDate) = renderClock(store, appWidgetId)
            val inputs = CatalogWidget.Inputs(lang, store.use12Hour, layout.showRooms, layout.showTeachers)
            val model = if (config == null) {
                CatalogWidget.Model(
                    label = "", labelAccent = false, icon = "📘", subject = AppStrings.t(lang, "widgetNoData"),
                    time = "", sub = "", timer = null, dots = emptyList(), cardHeader = ThemeEngine.text(pack, lang, "later"),
                    cardRows = emptyList(), cardEmpty = "", listHeader = "", list = emptyList(), listActive = -1,
                    dayDate = viewDate, dayLessons = emptyList()
                )
            } else {
                CatalogWidget.model(pack, config, inputs, family, nowDate, now, viewDate)
            }
            val debug = store.debugState
            val tasks = if (config != null) activeTaskTitles(store, config) else emptyList()
            val exams = ScheduleEngine.examEntries(store).toMutableList()
            if (debug == "exam_tomorrow" && exams.none { it.date == nowDate.plusDays(1) }) {
                exams.add(ExamEntry("debug", "Test exam", nowDate.plusDays(1), "", null))
            }
            val upcomingExams = exams.filter { it.grade == null && it.date != null && it.date >= nowDate }.sortedBy { it.date }
            val weekLine = if (debug == "weekend_recap" || (debug.isEmpty() && ScheduleEngine.shouldShowWeekendRecap(store, nowDate))) {
                val stats = ScheduleEngine.weekStats(store, nowDate)
                mapOf<String, Any>("n" to stats.weekNumber, "l" to stats.lessonsTotal, "d" to stats.doneThisWeek, "g" to stats.taskGoal)
            } else null
            val tileIds = layout.statTiles.take(3)
            val extras = CatalogWidget.Extras(
                tileValues = CatalogWidget.tileValues(
                    tasks.size, upcomingExams.size, ScheduleEngine.streak(store, nowDate),
                    ScheduleEngine.averageGrade(store), ScheduleEngine.attendancePercent(store), model, nowDate, now
                ),
                tileIds = tileIds,
                blockLines = if (family == "large" && config != null) {
                    CatalogWidget.blockLines(
                        pack, config, lang, store.use12Hour, layout.leftBlocks + layout.rightBlocks,
                        tasks, upcomingExams.firstOrNull(), model, weekLine
                    )
                } else emptyList(),
                title = config?.objectOrNull("profile")?.stringOrNull("group")?.takeIf { it.isNotBlank() }
                    ?: AppStrings.t(lang, "appName"),
                footer = CatalogWidget.footer(pack, lang, model, if (store.showBattery) batteryLevel(context) else null, tasks.size),
                showTiles = layout.showStatsRow,
                showFooter = layout.showFooter,
                viewingToday = viewDate == nowDate,
                viewDate = viewDate,
                today = nowDate
            )
            val views = CatalogWidget.views(
                context, pack, theme, model, extras, lang, family, widthDp, heightDp,
                store.backgroundImageUri, nowDate, now
            )
            val openIntent = Intent(context, MainActivity::class.java).apply {
                if (config != null) putExtra(EXTRA_TARGET_DATE, viewDate.toString())
            }
            views.setOnClickPendingIntent(
                R.id.catalog_root,
                PendingIntent.getActivity(
                    context, DATED_OPEN_REQUEST + appWidgetId, openIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            )
            views.setContentDescription(R.id.catalog_prev, AppStrings.t(lang, "prevDay"))
            views.setContentDescription(R.id.catalog_next, AppStrings.t(lang, "nextDay"))
            views.setContentDescription(R.id.catalog_today, AppStrings.t(lang, "today"))
            views.setOnClickPendingIntent(R.id.catalog_prev, navigationPending(context, appWidgetId, -1))
            views.setOnClickPendingIntent(R.id.catalog_next, navigationPending(context, appWidgetId, 1))
            views.setOnClickPendingIntent(R.id.catalog_today, navigationPending(context, appWidgetId, 0))
            manager.updateAppWidget(appWidgetId, views)
        }

        private fun buildLessonDisplay(
            day: DaySchedule,
            current: Lesson?,
            now: LocalTime,
            viewingToday: Boolean,
            capacity: Int,
            lessonsPerDay: Int
        ): List<Lesson> {
            val lessons = day.lessons
            if (lessons.isEmpty()) return emptyList()
            // A normal school day fits entirely: show the whole timetable so
            // nothing is hidden at the bottom of the widget.
            if (lessons.size <= capacity) return lessons
            if (!viewingToday) return lessons.take(capacity)
            if (lessonsPerDay == 0) return lessons.take(capacity)
            val currentIndex = if (current != null) lessons.indexOf(current) else -1
            if (currentIndex >= 0) return lessons.drop(currentIndex).take(capacity)
            val nextIndex = lessons.indexOfFirst { now.isBefore(it.start) }
            if (nextIndex >= 0) return lessons.drop(nextIndex).take(capacity)
            return lessons.takeLast(capacity)
        }

        private fun lessonLabel(lesson: Lesson, layout: WidgetLayout, use12h: Boolean): String {
            val start = AppStrings.time(lesson.start.hour, lesson.start.minute, use12h)
            val end = AppStrings.time(lesson.end.hour, lesson.end.minute, use12h)
            val details = mutableListOf<String>()
            if (layout.showRooms && lesson.room.isNotBlank()) details.add(lesson.room)
            if (layout.showTeachers && lesson.teacher.isNotBlank()) details.add(lesson.teacher)
            val suffix = if (details.isEmpty()) "" else " · " + details.joinToString(" · ")
            return "$start–$end  ${lesson.name}$suffix"
        }

        private fun activeTaskTitles(store: ConfigStore, config: JsonObject): List<String> {
            val result = LinkedHashSet<String>()
            store.getTasks()
                .filterNot { it.done }
                .sortedBy { it.due ?: "9999-12-31" }
                .forEach { result.add(it.title) }
            config.arrayOrNull("tasks")?.forEach { element ->
                if (element.isJsonObject) {
                    val task = element.asJsonObject
                    if (task.get("done")?.asBoolean != true) {
                        task.stringOrNull("title")?.takeIf { it.isNotBlank() }?.let { result.add(it) }
                    }
                }
            }
            return result.toList()
        }

        private fun buildNextDayText(
            store: ConfigStore,
            from: LocalDate,
            lang: String,
            use12h: Boolean
        ): String {
            val nextDate = ScheduleEngine.findNextSchoolDate(store, from, 1, requireLessons = true)
            val nextDay = ScheduleEngine.resolve(store, nextDate)
            val first = nextDay.lessons.firstOrNull() ?: return ""
            // After the holidays the next lessons can be weeks away: then the date is shown too.
            val day = if (ChronoUnit.DAYS.between(from, nextDate) > 6) AppStrings.shortDate(lang, nextDate)
            else AppStrings.weekdayShort(lang, nextDate)
            val time = AppStrings.time(first.start.hour, first.start.minute, use12h)
            return "${AppStrings.t(lang, "blockNextDay")}: $day $time · ${first.name}"
        }

        private fun buildFreeWindowsText(day: DaySchedule, lang: String, use12h: Boolean): String {
            val windows = ScheduleEngine.freeWindows(day.lessons, day.breaks)
            val first = windows.firstOrNull() ?: return ""
            val start = AppStrings.time(first.first.hour, first.first.minute, use12h)
            val end = AppStrings.time(first.second.hour, first.second.minute, use12h)
            return AppStrings.t(lang, "widgetWindow", start, end)
        }
    }
}

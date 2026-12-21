package com.studentplanner.widget

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import java.time.Duration
import java.time.LocalDateTime
import java.time.ZoneId

/**
 * Redraws the widget when what it shows changes: at each lesson and break start
 * and end, a few minutes apart during school hours (for the "N min" countdown),
 * and at midnight. The 15-minute WorkManager refresh stays as the fallback.
 *
 * Uses an inexact alarm with a short window: no exact-alarm permission, and it
 * never wakes the phone (RTC, not RTC_WAKEUP); a sleeping phone shows the right
 * state as soon as the screen turns on.
 */
object WidgetClock {

    private const val REQUEST_CODE = 0x3000_0010
    private const val WINDOW_MS = 60_000L
    /** How often the countdown moves while a lesson or break is running. */
    val COUNTDOWN_STEP: Duration = Duration.ofMinutes(5)

    /** The next moment the widget should be redrawn after [now]. Pure, unit-tested. */
    fun nextRefresh(today: DaySchedule, now: LocalDateTime): LocalDateTime {
        val midnight = now.toLocalDate().plusDays(1).atStartOfDay()
        if (today.date != now.toLocalDate()) return midnight
        val time = now.toLocalTime()
        val boundaries = buildList {
            today.lessons.forEach { add(it.start); add(it.end) }
            today.breaks.forEach { add(it.start); add(it.end) }
        }
        val nextBoundary = boundaries.filter { it.isAfter(time) }.minOrNull()
            ?.let { now.toLocalDate().atTime(it) }
        val busy = ScheduleEngine.currentLesson(today, time) != null ||
            ScheduleEngine.activeBreak(today, time) != null
        val countdown = if (busy) now.plus(COUNTDOWN_STEP) else null
        return listOfNotNull(nextBoundary, countdown, midnight).minOrNull() ?: midnight
    }

    /** Plans the next redraw; a later call replaces the earlier plan. */
    fun schedule(context: Context, store: ConfigStore = ConfigStore(context), now: LocalDateTime = LocalDateTime.now()) {
        val alarms = context.getSystemService(AlarmManager::class.java) ?: return
        val today = try {
            ScheduleEngine.resolve(store, now.toLocalDate())
        } catch (_: Exception) {
            null
        }
        val at = if (today == null) now.toLocalDate().plusDays(1).atStartOfDay() else nextRefresh(today, now)
        val millis = at.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
        try {
            alarms.setWindow(AlarmManager.RTC, millis, WINDOW_MS, pendingUpdate(context))
        } catch (error: Exception) {
            DevTools.error("WidgetClock", "Could not plan the next widget refresh", error)
        }
    }

    fun cancel(context: Context) {
        context.getSystemService(AlarmManager::class.java)?.cancel(pendingUpdate(context))
    }

    private fun pendingUpdate(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context,
        REQUEST_CODE,
        Intent(context, StudentPlannerWidgetProvider::class.java)
            .setAction(StudentPlannerWidgetProvider.ACTION_UPDATE),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
}

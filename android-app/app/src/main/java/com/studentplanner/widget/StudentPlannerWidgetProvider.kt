package com.studentplanner.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.widget.RemoteViews
import java.time.LocalTime
import java.time.format.DateTimeFormatter

class StudentPlannerWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) {
            updateWidget(context, appWidgetManager, id)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_UPDATE || intent.action == AppWidgetManager.ACTION_APPWIDGET_UPDATE) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, StudentPlannerWidgetProvider::class.java))
            onUpdate(context, mgr, ids)
        }
    }

    companion object {
        const val ACTION_UPDATE = "com.studentplanner.widget.ACTION_UPDATE"

        fun requestUpdate(context: Context) {
            val intent = Intent(context, StudentPlannerWidgetProvider::class.java).apply {
                action = ACTION_UPDATE
            }
            context.sendBroadcast(intent)
        }

        fun updateWidget(context: Context, manager: AppWidgetManager, appWidgetId: Int) {
            val store = ConfigStore(context)
            val theme = ThemePalettes.byId(store.themeId)
            val views = RemoteViews(context.packageName, R.layout.widget_student_planner)

            views.setInt(R.id.widget_root, "setBackgroundColor", Color.parseColor(theme.background))
            views.setTextColor(R.id.widget_title, Color.parseColor(theme.primaryText))
            views.setTextColor(R.id.widget_current, Color.parseColor(theme.accent))
            views.setTextColor(R.id.widget_next, Color.parseColor(theme.secondaryText))
            views.setTextColor(R.id.widget_timer, Color.parseColor(theme.secondaryText))
            views.setTextColor(R.id.widget_tasks, Color.parseColor(theme.primaryText))

            val cfg = store.rawConfig
            val group = cfg?.getAsJsonObject("profile")?.get("group")?.asString ?: "Student Planner"
            views.setTextViewText(R.id.widget_title, group)

            var currentText = "—"
            var nextText = "—"
            var timerText = ""

            if (cfg != null) {
                try {
                    val schedule = cfg.getAsJsonObject("schedule")
                    val slots = schedule.getAsJsonArray("slots")
                    val subjects = schedule.getAsJsonArray("subjects")
                    val names = subjects?.mapNotNull { it.asJsonObject.get("name")?.asString } ?: emptyList()
                    val now = LocalTime.now()
                    val fmt = DateTimeFormatter.ofPattern("HH:mm")
                    for (i in 0 until (slots?.size() ?: 0)) {
                        val slot = slots!![i].asJsonObject
                        val start = LocalTime.parse(slot.get("start").asString, fmt)
                        val end = LocalTime.parse(slot.get("end").asString, fmt)
                        val name = names.getOrNull(i % names.size.coerceAtLeast(1)) ?: "Заняття"
                        if (!now.isBefore(start) && now.isBefore(end)) {
                            currentText = "$name  ${slot.get("start").asString}–${slot.get("end").asString}"
                            val minsLeft = java.time.Duration.between(now, end).toMinutes()
                            timerText = "залишилось ${minsLeft} хв"
                        } else if (now.isBefore(start) && nextText == "—") {
                            nextText = "$name  ${slot.get("start").asString}"
                        }
                    }
                } catch (_: Exception) {}
            }

            views.setTextViewText(R.id.widget_current, currentText)
            views.setTextViewText(R.id.widget_next, "Далі: $nextText")
            views.setTextViewText(R.id.widget_timer, timerText)

            val tasks = store.getTasks().filter { !it.done }.take(2)
            val taskLine = if (tasks.isEmpty()) "" else "Завдання: " + tasks.joinToString(", ") { it.title }
            views.setTextViewText(R.id.widget_tasks, taskLine)

            val openIntent = Intent(context, MainActivity::class.java)
            val pending = PendingIntent.getActivity(
                context, 0, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_root, pending)

            manager.updateAppWidget(appWidgetId, views)
        }
    }
}

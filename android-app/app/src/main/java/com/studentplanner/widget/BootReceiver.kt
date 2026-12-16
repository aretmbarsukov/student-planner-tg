package com.studentplanner.widget

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action == Intent.ACTION_BOOT_COMPLETED) {
            // Alarms do not survive a restart.
            Reminders.reschedule(context)
            val manager = android.appwidget.AppWidgetManager.getInstance(context)
            val provider = android.content.ComponentName(context, StudentPlannerWidgetProvider::class.java)
            if (manager.getAppWidgetIds(provider).isNotEmpty()) {
                WidgetRefreshWorker.schedule(context)
                StudentPlannerWidgetProvider.requestUpdate(context)
            }
        }
    }
}

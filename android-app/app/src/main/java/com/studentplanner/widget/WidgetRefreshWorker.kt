package com.studentplanner.widget

import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

class WidgetRefreshWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        // The look picked in the bot, at most every 30 minutes; the timetable is not touched.
        StyleSync.ensureSplitBackup(applicationContext)
        runCatching { StyleSync.sync(applicationContext) }
        val manager = AppWidgetManager.getInstance(applicationContext)
        val provider = ComponentName(applicationContext, StudentPlannerWidgetProvider::class.java)
        StudentPlannerWidgetProvider().onUpdate(
            applicationContext,
            manager,
            manager.getAppWidgetIds(provider)
        )
        // Tasks marked done on the widget change what is due next.
        Reminders.reschedule(applicationContext)
        return Result.success()
    }

    companion object {
        const val WORK_NAME = "student_planner_widget_refresh"

        /** After an app update pass UPDATE so the stored work switches to the new definition. */
        fun schedule(
            context: Context,
            policy: ExistingPeriodicWorkPolicy = ExistingPeriodicWorkPolicy.KEEP
        ) {
            val request = PeriodicWorkRequestBuilder<WidgetRefreshWorker>(15L, TimeUnit.MINUTES).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                policy,
                request
            )
        }
    }
}

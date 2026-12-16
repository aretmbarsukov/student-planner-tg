package com.studentplanner.widget

import android.appwidget.AppWidgetManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import androidx.work.ExistingPeriodicWorkPolicy
import kotlin.concurrent.thread

/**
 * Runs right after the app is updated in place. Existing home-screen widgets keep
 * their ids, so they only need to be redrawn with the new code and layouts.
 */
class PackageReplacedReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
        val app = context.applicationContext
        val pending = goAsync()
        thread(name = "package-replaced") {
            try {
                restoreWidgets(app)
            } finally {
                pending.finish()
            }
        }
    }

    private fun restoreWidgets(context: Context) {
        // Every step is isolated: unreadable settings must not stop the widgets from redrawing.
        val config = step("config") { ConfigStore(context).storedConfigStatus() }
        val theme = step("theme") { "${ConfigStore(context).themeId}/${AppearancePrefs(context).theme}" }
        val ids = step("widget ids") {
            AppWidgetManager.getInstance(context)
                .getAppWidgetIds(ComponentName(context, StudentPlannerWidgetProvider::class.java))
        }
        // Unknown ids (null) are treated as "maybe": the update is a no-op without widgets.
        if (ids == null || ids.isNotEmpty()) {
            step("widget update") { StudentPlannerWidgetProvider.requestUpdate(context) }
            step("periodic refresh") {
                WidgetRefreshWorker.schedule(context, ExistingPeriodicWorkPolicy.UPDATE)
            }
        }
        step("reminders") { Reminders.reschedule(context) }
        step("update check") { UpdateCheckWorker.schedule(context, ExistingPeriodicWorkPolicy.UPDATE) }
        DevTools.info(
            "App updated to ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE}): " +
                "widgets ${ids?.size ?: "?"}, config ${config ?: "?"}, theme ${theme ?: "?"}"
        )
    }

    private fun <T> step(name: String, block: () -> T): T? = try {
        block()
    } catch (error: Exception) {
        DevTools.error(TAG, "After update: $name failed", error)
        null
    }

    private companion object {
        const val TAG = "PackageReplaced"
    }
}

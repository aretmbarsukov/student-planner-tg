package com.studentplanner.widget

import android.Manifest
import android.app.NotificationManager
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/**
 * Looks for a new release in the background, so people who mostly use the widget
 * hear about updates too. Tells about each version once, if notifications are allowed.
 */
class UpdateCheckWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val release = AppUpdater.checkInBackground(applicationContext) ?: return Result.success()
        // The widget shows the update even where notifications are off.
        StudentPlannerWidgetProvider.requestUpdate(applicationContext)
        notifyOnce(applicationContext, release)
        return Result.success()
    }

    private fun notifyOnce(context: Context, release: ReleaseInfo) {
        val notices = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (notices.getString(KEY_NOTIFIED, null) == release.version) return
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        val lang = ConfigStore(context).language
        Reminders.ensureChannel(context, lang, CHANNEL_ID, "channelUpdates", NotificationManager.IMPORTANCE_DEFAULT)
        val version = release.version.removePrefix("v").removePrefix("V")
        val text = ExtraStrings.t(lang, "updNotifText")
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_planner)
            .setContentTitle(ExtraStrings.t(lang, "updNotifTitle", version))
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(Reminders.openAppIntent(context, NOTIFICATION_ID) { putExtra(EXTRA_OPEN_UPDATE, true) })
            .build()
        NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, notification)
        notices.edit().putString(KEY_NOTIFIED, release.version).apply()
    }

    companion object {
        private const val WORK_NAME = "student_planner_update_check"
        private const val PREFS = "update_notice"
        private const val KEY_NOTIFIED = "notified_version"
        private const val CHANNEL_ID = "updates"
        private const val NOTIFICATION_ID = 0x3000_0001

        /** Set on the notification's intent: MainActivity opens the update right away. */
        const val EXTRA_OPEN_UPDATE = "open_update"

        fun schedule(context: Context, policy: ExistingPeriodicWorkPolicy = ExistingPeriodicWorkPolicy.KEEP) {
            val request = PeriodicWorkRequestBuilder<UpdateCheckWorker>(6L, TimeUnit.HOURS)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(WORK_NAME, policy, request)
        }
    }
}

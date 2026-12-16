package com.studentplanner.widget

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.gson.JsonObject
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.concurrent.thread

/** What the person turned on. Everything is off by default. */
data class ReminderSettings(val lessonMinutes: Int = 0, val tasks: Boolean = false, val exams: Boolean = false) {
    val enabled: Boolean get() = lessonMinutes > 0 || tasks || exams

    companion object {
        val LESSON_OPTIONS = listOf(0, 5, 10, 15)

        fun of(lessonMinutes: Int, tasks: Boolean, exams: Boolean) =
            ReminderSettings(lessonMinutes.takeIf { it in LESSON_OPTIONS } ?: 0, tasks, exams)
    }
}

/** One notification. [key] stays the same while the time and the text stay the same. */
data class ReminderPlan(val key: String, val at: LocalDateTime, val title: String, val body: String) {
    val notificationId: Int get() = 0x4000_0000 or (key.hashCode() and 0x0FFF_FFFF)
}

/** Pure planning from the stored config: no Android classes, covered by ReminderPlannerTest. */
object ReminderPlanner {
    const val LIMIT = 30
    const val LESSON_DAYS = 3L
    const val HORIZON_DAYS = 14L
    const val EVENING_HOUR = 19

    /** A reminder that the system delivered late is still shown up to this late. */
    const val GRACE_MINUTES = 15L

    /** A task without a time is kept with this time. */
    private const val UNTIMED = "23:59"

    fun plan(
        config: JsonObject?,
        settings: ReminderSettings,
        lang: String?,
        now: LocalDateTime,
        use12h: Boolean
    ): List<ReminderPlan> {
        if (config == null || !settings.enabled) return emptyList()
        val from = now.minusMinutes(GRACE_MINUTES)
        val until = now.plusDays(HORIZON_DAYS)
        val plans = mutableListOf<ReminderPlan>()
        fun add(kind: String, at: LocalDateTime, title: String, body: String) {
            if (at.isBefore(from) || at.isAfter(until)) return
            plans += ReminderPlan("$kind|$at|$title|$body", at, title, body)
        }

        if (settings.lessonMinutes > 0) {
            for (offset in 0 until LESSON_DAYS) {
                val date = now.toLocalDate().plusDays(offset)
                for (lesson in ScheduleEngine.resolve(config, date).lessons) {
                    val time = AppStrings.time(lesson.start.hour, lesson.start.minute, use12h)
                    add(
                        "lesson",
                        date.atTime(lesson.start).minusMinutes(settings.lessonMinutes.toLong()),
                        ExtraStrings.t(lang, "notifLesson", lesson.name, settings.lessonMinutes),
                        if (lesson.room.isBlank()) ExtraStrings.t(lang, "notifLessonBody", time)
                        else ExtraStrings.t(lang, "notifLessonBodyRoom", time, lesson.room)
                    )
                }
            }
        }

        if (settings.tasks) {
            for (task in records(config, "tasks")) {
                if (task.bool("done")) continue
                val title = task.text("title").trim()
                val date = task.date("dateISO") ?: continue
                if (title.isEmpty()) continue
                val rawTime = task.text("dueTime").ifBlank { UNTIMED }
                val time = ScheduleEngine.parseTime(rawTime) ?: continue
                if (!date.atTime(time).isAfter(now)) continue
                val subject = task.text("subject").trim()
                val untimed = rawTime == UNTIMED
                val body = if (untimed) ExtraStrings.t(lang, "notifTaskTomorrow")
                else ExtraStrings.t(lang, "notifTaskAt", AppStrings.time(time.hour, time.minute, use12h))
                add(
                    "task",
                    if (untimed) date.minusDays(1).atTime(EVENING_HOUR, 0) else date.atTime(time).minusHours(1),
                    ExtraStrings.t(lang, "notifTask", title),
                    if (subject.isEmpty()) body else "$body · $subject"
                )
            }
        }

        if (settings.exams) {
            for (exam in records(config, "exams")) {
                if (exam.text("grade").isNotBlank()) continue
                val date = exam.date("dateISO") ?: continue
                if (date.isBefore(now.toLocalDate())) continue
                val subject = exam.text("subject").trim()
                if (subject.isEmpty()) continue
                val topic = exam.text("topic").trim()
                add(
                    "exam",
                    date.minusDays(1).atTime(EVENING_HOUR, 0),
                    ExtraStrings.t(lang, "notifExam", subject),
                    if (topic.isEmpty()) ExtraStrings.t(lang, "notifExamBody")
                    else ExtraStrings.t(lang, "notifExamBodyTopic", topic)
                )
            }
        }

        return plans.distinctBy { it.key }.sortedBy { it.at }.take(LIMIT)
    }

    private fun records(config: JsonObject, key: String): List<JsonObject> =
        config.get(key)?.takeIf { it.isJsonArray }?.asJsonArray
            ?.filter { it.isJsonObject }?.map { it.asJsonObject }.orEmpty()

    private fun JsonObject.text(key: String): String =
        get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()

    private fun JsonObject.bool(key: String): Boolean =
        get(key)?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asBoolean }.getOrNull() } ?: false

    private fun JsonObject.date(key: String): LocalDate? =
        runCatching { LocalDate.parse(text(key)) }.getOrNull()
}

/**
 * Shows reminders with one alarm at a time: when it rings, everything due is shown
 * and the alarm moves to the next reminder. Planning reads the data every time,
 * so a task marked done or a changed timetable needs no extra bookkeeping.
 */
object Reminders {
    const val CHANNEL_ID = "reminders"
    const val ACTION_FIRE = "com.studentplanner.widget.action.REMINDER"
    private const val TAG = "Reminders"
    private const val PREFS = "reminders"
    private const val KEY_LESSONS = "lesson_minutes"
    private const val KEY_TASKS = "tasks"
    private const val KEY_EXAMS = "exams"
    private const val KEY_SHOWN = "shown"

    /** Shown together with what is due at the same moment. */
    private const val DUE_WINDOW_SECONDS = 30L

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun settings(context: Context): ReminderSettings = prefs(context).let {
        ReminderSettings.of(it.getInt(KEY_LESSONS, 0), it.getBoolean(KEY_TASKS, false), it.getBoolean(KEY_EXAMS, false))
    }

    /** Saves the choice; reminders that are already due are not shown for it. */
    fun save(context: Context, settings: ReminderSettings) {
        prefs(context).edit()
            .putInt(KEY_LESSONS, settings.lessonMinutes)
            .putBoolean(KEY_TASKS, settings.tasks)
            .putBoolean(KEY_EXAMS, settings.exams)
            .apply()
        reschedule(context, showDue = false)
    }

    fun canNotify(context: Context): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED)

    /** Shows what is due and sets the alarm for the next reminder. Safe to call often; never throws. */
    @Synchronized
    fun reschedule(context: Context, showDue: Boolean = true) {
        val app = context.applicationContext
        try {
            val alarms = app.getSystemService(AlarmManager::class.java) ?: return
            val alarm = alarmIntent(app)
            val settings = settings(app)
            if (!settings.enabled) {
                alarms.cancel(alarm)
                return
            }
            val store = ConfigStore(app)
            val now = LocalDateTime.now()
            val plans = ReminderPlanner.plan(store.rawConfig, settings, store.language, now, store.use12Hour)
            val shown = prefs(app).getStringSet(KEY_SHOWN, null).orEmpty()
            val soon = now.plusSeconds(DUE_WINDOW_SECONDS)
            val due = plans.filter { !it.at.isAfter(soon) && it.key !in shown }
            if (showDue) due.forEach { show(app, store.language, it) }
            // Only keys still in the plan are kept, so the set stays small.
            val planned = plans.map { it.key }.toSet()
            prefs(app).edit().putStringSet(KEY_SHOWN, (shown + due.map { it.key }).filter { it in planned }.toSet()).apply()

            val next = plans.firstOrNull { it.at.isAfter(soon) }
            if (next == null) {
                alarms.cancel(alarm)
                return
            }
            val at = next.at.atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
                alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
            } else {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm)
            }
        } catch (error: Exception) {
            DevTools.error(TAG, "Reminders could not be scheduled", error)
        }
    }

    private fun alarmIntent(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context,
        0,
        Intent(context, ReminderReceiver::class.java).setAction(ACTION_FIRE),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    fun ensureChannel(context: Context, lang: String?, id: String, nameKey: String, importance: Int) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        // Creating it again only renames it, e.g. after the language changed.
        manager.createNotificationChannel(NotificationChannel(id, ExtraStrings.t(lang, nameKey), importance))
    }

    fun openAppIntent(context: Context, requestCode: Int, extras: Intent.() -> Unit = {}): PendingIntent =
        PendingIntent.getActivity(
            context,
            requestCode,
            Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .apply(extras),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )

    private fun show(context: Context, lang: String?, plan: ReminderPlan) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) return
        ensureChannel(context, lang, CHANNEL_ID, "channelReminders", NotificationManager.IMPORTANCE_HIGH)
        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_planner)
            .setContentTitle(plan.title)
            .setContentText(plan.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(plan.body))
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openAppIntent(context, plan.notificationId))
            .build()
        NotificationManagerCompat.from(context).notify(plan.notificationId, notification)
    }
}

/** The reminder alarm, and clock or time zone changes that move every reminder. Not exported. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action
        if (action != Reminders.ACTION_FIRE &&
            action != Intent.ACTION_TIME_CHANGED &&
            action != Intent.ACTION_TIMEZONE_CHANGED
        ) return
        val app = context.applicationContext
        val pending = goAsync()
        thread(name = "reminders") {
            try {
                Reminders.reschedule(app)
            } finally {
                pending.finish()
            }
        }
    }
}

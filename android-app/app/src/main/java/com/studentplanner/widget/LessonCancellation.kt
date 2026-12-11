package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.temporal.TemporalAdjusters

/**
 * Hides lessons without touching the base timetable. A cancellation is a flag on
 * schedule.overrides["YYYY-MM-DD"].slots["N"], which the widgets already respect,
 * so it expires with its date and works offline. All functions edit [JsonObject]
 * configs in place and return true when something changed.
 */
object LessonCancellation {

    const val SCOPE_DAY = "day"
    const val SCOPE_WEEK = "week"

    private const val KEY_CANCELLED = "cancelled"
    private const val KEY_SCOPE = "cancelScope"
    private const val KEY_GROUP = "cancelGroup"
    private const val KEY_TIME = "cancelledAt"
    private val CANCEL_KEYS = listOf(KEY_CANCELLED, KEY_SCOPE, KEY_GROUP, KEY_TIME)
    private const val KEEP_DAYS = 30L

    fun isCancelled(override: JsonObject?): Boolean =
        override?.get(KEY_CANCELLED)?.let { it.isJsonPrimitive && it.asBoolean } == true

    fun describe(lesson: Lesson, override: JsonObject?): CancelledLesson = CancelledLesson(
        lesson = lesson,
        scope = override.string(KEY_SCOPE).ifEmpty { SCOPE_DAY },
        groupId = override.string(KEY_GROUP)
    )

    /** Last day covered by a "this week" cancellation. */
    fun endOfWeek(date: LocalDate): LocalDate =
        date.with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY))

    /** Hides one lesson on one date. */
    fun cancelDay(config: JsonObject, date: LocalDate, slot: Int, groupId: String, nowMillis: Long): Boolean {
        val schedule = config.child("schedule") ?: return false
        if (ScheduleEngine.resolve(config, date).lessons.none { it.slot == slot }) return false
        mark(schedule, date, slot, SCOPE_DAY, groupId, nowMillis)
        return true
    }

    /** Hides every lesson of the same subject from [date] to Sunday inclusive. */
    fun cancelWeek(config: JsonObject, date: LocalDate, slot: Int, groupId: String, nowMillis: Long): Boolean {
        val schedule = config.child("schedule") ?: return false
        val target = ScheduleEngine.resolve(config, date).lessons.firstOrNull { it.slot == slot } ?: return false
        var day = date
        while (!day.isAfter(endOfWeek(date))) {
            ScheduleEngine.resolve(config, day).lessons
                .filter { (day == date && it.slot == slot) || teaches(schedule, day, it, target.subjectId) }
                .forEach { mark(schedule, day, it.slot, SCOPE_WEEK, groupId, nowMillis) }
            day = day.plusDays(1)
        }
        return true
    }

    /**
     * Empties the timetable cell (weekday + slot) of the lesson. The other alternating
     * week is emptied too when it holds the same subject. The subject itself stays.
     */
    fun removeForever(config: JsonObject, date: LocalDate, slot: Int): Boolean {
        val schedule = config.child("schedule") ?: return false
        val lesson = ScheduleEngine.resolve(config, date).lessons.firstOrNull { it.slot == slot }
        if (lesson == null || lesson.isOverride) return false
        val slots = schedule.get("slots") as? JsonArray ?: return false
        val index = (0 until slots.size()).firstOrNull { ScheduleEngine.slotNumber(slots, it) == slot } ?: return false
        val dayKey = (date.dayOfWeek.value % 7).toString()
        val cleared = listOf("timetable", "timetableB").filter { key ->
            val cells = schedule.child(key)?.get(dayKey) as? JsonArray ?: return@filter false
            val sameSubject = index < cells.size() && cells[index].isJsonPrimitive &&
                cells[index].asString == lesson.subjectId
            if (sameSubject) cells[index] = JsonNull.INSTANCE
            sameSubject
        }
        datedOverrides(schedule)
            .filter { !it.isBefore(date) && it.dayOfWeek == date.dayOfWeek }
            .filter { (if (ScheduleEngine.usesWeekB(schedule, it)) "timetableB" else "timetable") in cleared }
            .forEach { day ->
                val override = slotOverrides(schedule, day)?.child(slot.toString())
                // A hidden replacement has its own content: dropping the flag would show it again.
                if (isCancelled(override) && !isReplacement(override)) unmark(schedule, day, slot.toString())
            }
        return cleared.isNotEmpty()
    }

    /** Brings a lesson back, with everything hidden by the same "this week" action. */
    fun restore(config: JsonObject, date: LocalDate, slot: Int): Boolean {
        val schedule = config.child("schedule") ?: return false
        val override = slotOverrides(schedule, date)?.child(slot.toString())
        if (!isCancelled(override)) return false
        val groupId = override.string(KEY_GROUP)
        if (groupId.isEmpty()) {
            unmark(schedule, date, slot.toString())
        } else {
            unmarkAll(schedule) { _, entry -> entry.string(KEY_GROUP) == groupId }
        }
        return true
    }

    /** Drops cancellations older than 30 days. Days off and replacements are kept. */
    fun cleanUp(config: JsonObject, today: LocalDate): Boolean {
        val schedule = config.child("schedule") ?: return false
        val oldest = today.minusDays(KEEP_DAYS)
        return unmarkAll(schedule) { day, _ -> day.isBefore(oldest) }
    }

    private fun teaches(schedule: JsonObject, date: LocalDate, lesson: Lesson, subjectId: String?): Boolean {
        if (subjectId == null || lesson.subjectId != subjectId) return false
        if (!lesson.isOverride) return true
        // A custom replacement inherits the base subject id but is a different lesson.
        return slotOverrides(schedule, date)?.child(lesson.slot.toString()).string("subjectId") == subjectId
    }

    private fun mark(schedule: JsonObject, date: LocalDate, slot: Int, scope: String, groupId: String, nowMillis: Long) {
        schedule.childOrCreate("overrides")
            .childOrCreate(date.toString())
            .childOrCreate("slots")
            .childOrCreate(slot.toString())
            .apply {
                addProperty(KEY_CANCELLED, true)
                addProperty(KEY_SCOPE, scope)
                addProperty(KEY_GROUP, groupId)
                addProperty(KEY_TIME, nowMillis)
            }
    }

    private fun unmarkAll(schedule: JsonObject, matches: (LocalDate, JsonObject) -> Boolean): Boolean {
        var changed = false
        datedOverrides(schedule).forEach { day ->
            val slots = slotOverrides(schedule, day) ?: return@forEach
            slots.keySet().toList().forEach { key ->
                val entry = slots.child(key)
                if (entry != null && isCancelled(entry) && matches(day, entry)) {
                    unmark(schedule, day, key)
                    changed = true
                }
            }
        }
        return changed
    }

    /** Clears the flag and any containers left empty: an empty slot entry would turn a free day into a school day. */
    private fun unmark(schedule: JsonObject, date: LocalDate, slotKey: String) {
        val overrides = schedule.child("overrides") ?: return
        val day = overrides.child(date.toString()) ?: return
        val slots = day.child("slots") ?: return
        val entry = slots.child(slotKey) ?: return
        CANCEL_KEYS.forEach { entry.remove(it) }
        if (entry.size() == 0) slots.remove(slotKey)
        val dayOff = day.get("isDayOff")?.let { it.isJsonPrimitive && it.asBoolean } == true
        if (slots.size() == 0 && !dayOff) overrides.remove(date.toString())
    }

    private fun isReplacement(override: JsonObject?): Boolean =
        override != null && (override.has("subject") || override.has("subjectId"))

    private fun datedOverrides(schedule: JsonObject): List<LocalDate> =
        schedule.child("overrides")?.keySet().orEmpty()
            .mapNotNull { key -> runCatching { LocalDate.parse(key) }.getOrNull() }

    private fun slotOverrides(schedule: JsonObject, date: LocalDate): JsonObject? =
        schedule.child("overrides")?.child(date.toString())?.child("slots")

    private fun JsonObject.child(key: String): JsonObject? = get(key) as? JsonObject

    private fun JsonObject.childOrCreate(key: String): JsonObject =
        child(key) ?: JsonObject().also { add(key, it) }

    private fun JsonObject?.string(key: String): String =
        this?.get(key)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
}

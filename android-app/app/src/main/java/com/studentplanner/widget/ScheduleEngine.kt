package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import java.time.DayOfWeek
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.WeekFields

data class Lesson(
    val slot: Int,
    val start: LocalTime,
    val end: LocalTime,
    val subjectId: String?,
    val name: String,
    val room: String,
    val teacher: String,
    val color: String,
    val isOverride: Boolean
)

/** A lesson hidden on one date, together with the action that hid it. */
data class CancelledLesson(
    val lesson: Lesson,
    val scope: String,
    val groupId: String
)

data class BreakTime(val start: LocalTime, val end: LocalTime)

data class DaySchedule(
    val date: LocalDate,
    val isSchoolDay: Boolean,
    val lessons: List<Lesson>,
    val breaks: List<BreakTime>,
    val cancelled: List<CancelledLesson> = emptyList(),
    /** The holidays this date belongs to; lessons can still be added for single dates. */
    val vacation: Vacation? = null
) {
    val isFreeDay: Boolean get() = !isSchoolDay || lessons.isEmpty()
}

data class DayStat(
    val date: LocalDate,
    val lessons: Int,
    val minutes: Int,
    val tasksDone: Int,
    val tasksDue: Int
)

data class ExamEntry(
    val id: String,
    val subject: String,
    val date: LocalDate?,
    val topic: String,
    val grade: Double?
)

data class WeekStats(
    val weekNumber: Int,
    val days: List<DayStat>,
    val lessonsTotal: Int,
    val minutesTotal: Int,
    val schoolDays: Int,
    val freeDays: Int,
    val topSubject: String?,
    val topSubjectCount: Int,
    val doneThisWeek: Int,
    val dueThisWeek: Int,
    val completedDue: Int,
    val taskGoal: Int,
    val goalRate: Double,
    val loadPercent: Int,
    val streak: Int,
    val upcomingExams: List<ExamEntry>,
    val weekExams: Int,
    val weekAverage: Double?,
    val averageGrade: Double?,
    val attendancePercent: Int?,
    val nextWeekLessons: Int
)

/**
 * Port of the iOS widget schedule maths: resolves a concrete day (including
 * alternating week B, active days and per-date overrides), finds the previous /
 * next school day for navigation and computes the weekly statistics.
 */
object ScheduleEngine {

    private val timeRegex = Regex("^(\\d{1,2}):(\\d{2})$")

    fun parseTime(value: String?): LocalTime? {
        val match = timeRegex.matchEntire(value?.trim() ?: return null) ?: return null
        val hour = match.groupValues[1].toIntOrNull() ?: return null
        val minute = match.groupValues[2].toIntOrNull() ?: return null
        if (hour !in 0..23 || minute !in 0..59) return null
        return LocalTime.of(hour, minute)
    }

    private fun obj(parent: JsonObject?, key: String): JsonObject? =
        if (parent != null && parent.has(key) && parent.get(key).isJsonObject) parent.getAsJsonObject(key) else null

    private fun array(parent: JsonObject?, key: String): JsonArray? =
        if (parent != null && parent.has(key) && parent.get(key).isJsonArray) parent.getAsJsonArray(key) else null

    private fun flag(parent: JsonObject?, key: String): Boolean =
        parent?.get(key)?.let { it.isJsonPrimitive && it.asBoolean } == true

    /** A plain value as text; null when it is missing, null, a list or an object, which asString would throw on. */
    private fun text(parent: JsonObject?, key: String): String? =
        parent?.get(key)?.takeIf { it.isJsonPrimitive }?.asString

    private fun subjectMap(config: JsonObject?): Map<String, JsonObject> {
        val schedule = obj(config, "schedule") ?: return emptyMap()
        val subjects = array(schedule, "subjects") ?: return emptyMap()
        val result = LinkedHashMap<String, JsonObject>()
        subjects.forEach { element ->
            if (!element.isJsonObject) return@forEach
            val subject = element.asJsonObject
            val id = subject.get("id")?.takeIf { it.isJsonPrimitive }?.asString
                ?: subject.get("name")?.takeIf { it.isJsonPrimitive }?.asString
            if (!id.isNullOrBlank()) result[id] = subject
        }
        return result
    }

    fun subjects(store: ConfigStore): Map<String, JsonObject> = subjectMap(store.rawConfig)

    fun activeDays(store: ConfigStore): Set<Int> = activeDays(store.rawConfig)

    private fun activeDays(config: JsonObject?): Set<Int> {
        val schedule = obj(config, "schedule") ?: return setOf(1, 2, 3, 4, 5)
        val days = array(schedule, "activeDays")?.mapNotNull {
            if (it.isJsonPrimitive && it.asJsonPrimitive.isNumber) it.asInt else null
        }?.filter { it in 0..6 }?.toSet().orEmpty()
        return days.ifEmpty { setOf(1, 2, 3, 4, 5) }
    }

    fun weekNumber(date: LocalDate): Int =
        date.get(WeekFields.ISO.weekOfWeekBasedYear())

    /** True when [date] is in a Week 2 of an alternating schedule, which uses timetableB. */
    fun usesWeekB(schedule: JsonObject, date: LocalDate): Boolean =
        flag(schedule, "alternatingWeeks") &&
            obj(schedule, "timetableB") != null &&
            SchoolCalendar.weekParity(schedule, date) == 1

    /** A lesson set for this one date that is not hidden. */
    private fun hasDatedLessons(override: JsonObject?): Boolean =
        obj(override, "slots")?.entrySet()?.any { (_, value) ->
            value.isJsonObject && value.asJsonObject.let { slot ->
                (slot.has("subject") || slot.has("subjectId")) && !LessonCancellation.isCancelled(slot)
            }
        } == true

    fun slotNumber(slots: JsonArray, index: Int): Int =
        slots[index].takeIf { it.isJsonObject }?.asJsonObject
            ?.get("slot")?.takeIf { it.isJsonPrimitive }?.let { runCatching { it.asInt }.getOrNull() } ?: (index + 1)

    fun isSchoolDay(config: JsonObject?, date: LocalDate): Boolean {
        val schedule = obj(config, "schedule") ?: return false
        val overrides = obj(schedule, "overrides")
        val override = overrides?.let { if (it.has(date.toString())) obj(it, date.toString()) else null }
        if (flag(override, "isDayOff")) return false
        if (SchoolCalendar.vacationOn(schedule, date) != null) return hasDatedLessons(override)
        val dow = date.dayOfWeek.value % 7
        val baseActive = activeDays(config).contains(dow)
        val overrideSlots = obj(override, "slots")
        if (!baseActive && overrideSlots != null && overrideSlots.size() > 0) return true
        return baseActive
    }

    fun resolve(store: ConfigStore, date: LocalDate): DaySchedule = resolve(store.rawConfig, date)

    fun resolve(config: JsonObject?, date: LocalDate): DaySchedule {
        val schedule = obj(config, "schedule")
        val vacation = SchoolCalendar.vacationOn(schedule, date)
        if (schedule == null || !isSchoolDay(config, date)) {
            return DaySchedule(date, false, emptyList(), emptyList(), vacation = vacation)
        }

        val timetable = if (usesWeekB(schedule, date)) obj(schedule, "timetableB") else obj(schedule, "timetable")
        val dayKey = (date.dayOfWeek.value % 7).toString()
        // During the holidays only lessons added for the date itself take place.
        val dayPlan = if (vacation != null) null else array(timetable, dayKey)
        val slots = array(schedule, "slots") ?: JsonArray()
        val subjects = subjectMap(config)
        val defaultRoom = config?.let { obj(it, "profile") }
            ?.get("defaultRoom")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        val overrides = obj(schedule, "overrides")
        val dayOverride = overrides?.let { if (it.has(date.toString())) obj(it, date.toString()) else null }
        val slotOverrides = obj(dayOverride, "slots")

        val lessons = mutableListOf<Lesson>()
        val cancelled = mutableListOf<CancelledLesson>()
        for (index in 0 until slots.size()) {
            val slot = slots[index].takeIf { it.isJsonObject }?.asJsonObject ?: continue
            val slotNumber = slotNumber(slots, index)
            val start = parseTime(text(slot, "start")) ?: continue
            val end = parseTime(text(slot, "end")) ?: continue
            val subjectId = dayPlan?.let { plan ->
                if (index < plan.size()) plan[index] else null
            }?.takeIf { it.isJsonPrimitive && !it.isJsonNull }?.asString
            val subject = subjectId?.let { subjects[it] }
            val override = slotOverrides?.let { if (it.has(slotNumber.toString())) obj(it, slotNumber.toString()) else null }
            val lesson = if (override != null && (override.has("subject") || override.has("subjectId"))) {
                val overrideSubjectId = text(override, "subjectId")
                val overrideSubject = overrideSubjectId?.let { subjects[it] }
                val overrideName = text(override, "subject")
                Lesson(
                    slot = slotNumber,
                    start = parseTime(text(override, "start")) ?: start,
                    end = parseTime(text(override, "end")) ?: end,
                    subjectId = overrideSubjectId ?: subjectId,
                    name = overrideName ?: text(overrideSubject, "name") ?: text(subject, "name") ?: "—",
                    room = text(override, "room")
                        ?: defaultRoom,
                    teacher = text(override, "teacher") ?: text(overrideSubject, "teacher") ?: "",
                    color = "#FF375F",
                    isOverride = true
                )
            } else if (subject != null) {
                Lesson(
                    slot = slotNumber,
                    start = start,
                    end = end,
                    subjectId = subjectId,
                    name = text(subject, "name") ?: "—",
                    room = text(subject, "room")?.takeIf { it.isNotBlank() } ?: defaultRoom,
                    teacher = text(subject, "teacher").orEmpty(),
                    color = text(subject, "color") ?: "#38BDF8",
                    isOverride = false
                )
            } else {
                continue
            }

            if (LessonCancellation.isCancelled(override)) {
                cancelled.add(LessonCancellation.describe(lesson, override))
            } else {
                lessons.add(lesson)
            }
        }

        val breaks = array(schedule, "breaks")?.mapNotNull { element ->
            if (!element.isJsonObject) return@mapNotNull null
            val brk = element.asJsonObject
            val start = parseTime(text(brk, "start"))
            val end = parseTime(text(brk, "end"))
            if (start != null && end != null) BreakTime(start, end) else null
        }.orEmpty()

        // A changed lesson time can move a lesson before an earlier slot: "next lesson"
        // and the countdown look for the first one in time order.
        val ordered = lessons.sortedWith(compareBy<Lesson>({ it.start }, { it.slot }))
        return DaySchedule(date, true, ordered, breaks.sortedBy { it.start }, cancelled, vacation)
    }

    fun findNextSchoolDate(store: ConfigStore, from: LocalDate, direction: Int, requireLessons: Boolean = true): LocalDate =
        findNextSchoolDate(store.rawConfig, from, direction, requireLessons)

    /** Looks up to 400 days ahead (or back), so summer holidays are crossed too. */
    fun findNextSchoolDate(config: JsonObject?, from: LocalDate, direction: Int, requireLessons: Boolean = true): LocalDate {
        var cursor = from
        repeat(400) {
            cursor = cursor.plusDays(if (direction >= 0) 1 else -1)
            val day = resolve(config, cursor)
            if (day.isSchoolDay && (!requireLessons || day.lessons.isNotEmpty())) return cursor
        }
        return cursor
    }

    fun currentLesson(schedule: DaySchedule, time: LocalTime): Lesson? =
        schedule.lessons.firstOrNull { !time.isBefore(it.start) && time.isBefore(it.end) }

    fun nextLesson(schedule: DaySchedule, time: LocalTime): Lesson? =
        schedule.lessons.firstOrNull { time.isBefore(it.start) }

    fun activeBreak(schedule: DaySchedule, time: LocalTime): BreakTime? =
        schedule.breaks.firstOrNull { !time.isBefore(it.start) && time.isBefore(it.end) }

    fun upcomingBreak(schedule: DaySchedule, time: LocalTime): BreakTime? =
        schedule.breaks.filter { !time.isAfter(it.end) && time.isBefore(it.start) }
            .minByOrNull { it.start }

    fun minutesUntil(target: LocalTime, now: LocalTime): Long =
        Duration.between(now, target).toMinutes().coerceAtLeast(0)

    fun freeWindows(lessons: List<Lesson>, breaks: List<BreakTime>, minMinutes: Long = 15): List<Pair<LocalTime, LocalTime>> {
        val busy = mutableListOf<Pair<LocalTime, LocalTime>>()
        lessons.forEach { if (it.end > it.start) busy.add(it.start to it.end) }
        breaks.forEach { if (it.end > it.start) busy.add(it.start to it.end) }
        if (busy.isEmpty()) return emptyList()
        busy.sortBy { it.first }
        val merged = mutableListOf<Pair<LocalTime, LocalTime>>()
        busy.forEach { (start, end) ->
            val last = merged.lastOrNull()
            if (last != null && !start.isAfter(last.second)) {
                merged[merged.lastIndex] = last.first to maxOf(last.second, end)
            } else {
                merged.add(start to end)
            }
        }
        val windows = mutableListOf<Pair<LocalTime, LocalTime>>()
        for (index in 0 until merged.size - 1) {
            val gapStart = merged[index].second
            val gapEnd = merged[index + 1].first
            if (Duration.between(gapStart, gapEnd).toMinutes() >= minMinutes) {
                windows.add(gapStart to gapEnd)
            }
        }
        return windows
    }

    fun examEntries(store: ConfigStore): List<ExamEntry> {
        val exams = store.rawConfig?.let { array(it, "exams") } ?: return emptyList()
        return exams.mapNotNull { element ->
            if (!element.isJsonObject) return@mapNotNull null
            val exam = element.asJsonObject
            val date = exam.get("dateISO")?.takeIf { it.isJsonPrimitive }?.asString?.let {
                runCatching { LocalDate.parse(it) }.getOrNull()
            }
            ExamEntry(
                id = text(exam, "id").orEmpty(),
                subject = text(exam, "subject") ?: "—",
                date = date,
                topic = text(exam, "topic").orEmpty(),
                grade = text(exam, "grade")?.replace(",", ".")?.toDoubleOrNull()
            )
        }
    }

    fun allGrades(store: ConfigStore): List<Double> {
        val extras = store.getSubjectExtras().values.flatMap { it.grades }
        val imported = examEntries(store).mapNotNull { it.grade }
        return (extras + imported).filter { GradeScale.inRange(it, store.gradeScale) }
    }

    fun averageGrade(store: ConfigStore): Double? =
        allGrades(store).takeIf { it.isNotEmpty() }?.average()

    fun attendanceTotals(store: ConfigStore): Pair<Int, Int> {
        val perSubject = store.getSubjectAttendance().values
        val present = perSubject.sumOf { it.present } + store.attendance.present
        val absent = perSubject.sumOf { it.absent } + store.attendance.absent
        return present to absent
    }

    fun attendancePercent(store: ConfigStore): Int? {
        val (present, absent) = attendanceTotals(store)
        val total = present + absent
        return if (total == 0) null else (present * 100) / total
    }

    fun streak(store: ConfigStore, today: LocalDate): Int {
        val doneDays = store.getTasks().mapNotNull { task ->
            if (!task.done) null else task.doneDate ?: LocalDate.now().toString()
        }.toSet()
        var cursor = today
        if (!doneDays.contains(cursor.toString())) cursor = cursor.minusDays(1)
        var streak = 0
        repeat(90) {
            if (doneDays.contains(cursor.toString())) {
                streak++
                cursor = cursor.minusDays(1)
            } else {
                return streak
            }
        }
        return streak
    }

    fun weekStats(store: ConfigStore, now: LocalDate = LocalDate.now()): WeekStats {
        val weekStart = now.minusDays((now.dayOfWeek.value - DayOfWeek.MONDAY.value).toLong())
        val tasks = store.getTasks()
        val doneByDay = tasks.filter { it.done }.mapNotNull { it.doneDate }.groupingBy { it }.eachCount()
        val dueByDay = tasks.mapNotNull { it.due }.groupingBy { it }.eachCount()

        val days = (0..6).map { offset ->
            val date = weekStart.plusDays(offset.toLong())
            val resolved = resolve(store, date)
            DayStat(
                date = date,
                lessons = resolved.lessons.size,
                minutes = resolved.lessons.sumOf { Duration.between(it.start, it.end).toMinutes().toInt() },
                tasksDone = doneByDay[date.toString()] ?: 0,
                tasksDue = dueByDay[date.toString()] ?: 0
            )
        }
        val weekStartISO = weekStart.toString()
        val weekEndISO = weekStart.plusDays(6).toString()
        val weekTasks = tasks.filter { it.due != null && it.due!! >= weekStartISO && it.due!! <= weekEndISO }
        val doneThisWeek = tasks.count {
            it.done && it.doneDate != null && it.doneDate!! >= weekStartISO && it.doneDate!! <= weekEndISO
        }
        val completedDue = weekTasks.count { it.done }
        val taskGoal = store.weeklyTaskGoal
        val goalRate = (doneThisWeek.toDouble() / taskGoal.coerceAtLeast(1)).coerceIn(0.0, 1.0)
        val targetMinutes = store.weeklyStudyGoalHours * 60
        val minutesTotal = days.sumOf { it.minutes }
        val loadPercent = ((minutesTotal.toDouble() / targetMinutes.coerceAtLeast(1)) * 100).toInt().coerceIn(0, 100)

        val subjectCount = mutableMapOf<String, Int>()
        days.forEach { day ->
            resolve(store, day.date).lessons.forEach { lesson ->
                subjectCount[lesson.name] = (subjectCount[lesson.name] ?: 0) + 1
            }
        }
        val top = subjectCount.maxByOrNull { it.value }

        val exams = examEntries(store)
        val upcoming = exams.filter { it.grade == null && it.date != null && it.date >= now }
            .sortedBy { it.date }
        val weekExamList = exams.filter { it.date != null && it.date >= weekStart && it.date <= weekStart.plusDays(6) }
        val gradedWeek = weekExamList.mapNotNull { it.grade }
        val nextWeekStart = weekStart.plusDays(7)
        val nextWeekLessons = (0..6).sumOf { offset ->
            resolve(store, nextWeekStart.plusDays(offset.toLong())).lessons.size
        }

        return WeekStats(
            weekNumber = weekNumber(now),
            days = days,
            lessonsTotal = days.sumOf { it.lessons },
            minutesTotal = minutesTotal,
            schoolDays = days.count { it.lessons > 0 },
            freeDays = days.count { it.lessons == 0 },
            topSubject = top?.key,
            topSubjectCount = top?.value ?: 0,
            doneThisWeek = doneThisWeek,
            dueThisWeek = weekTasks.size,
            completedDue = completedDue,
            taskGoal = taskGoal,
            goalRate = goalRate,
            loadPercent = loadPercent,
            streak = streak(store, now),
            upcomingExams = upcoming,
            weekExams = weekExamList.size,
            weekAverage = gradedWeek.takeIf { it.isNotEmpty() }?.average(),
            averageGrade = averageGrade(store),
            attendancePercent = attendancePercent(store),
            nextWeekLessons = nextWeekLessons
        )
    }

    fun shouldShowWeekendRecap(store: ConfigStore, now: LocalDate = LocalDate.now()): Boolean =
        shouldShowWeekendRecap(store.weekendStats, store.rawConfig, now)

    /** The automatic mode skips weekends in the holidays: there is no school week to sum up. */
    fun shouldShowWeekendRecap(mode: String, config: JsonObject?, now: LocalDate): Boolean = when (mode) {
        "off" -> false
        "always" -> true
        else -> (now.dayOfWeek == DayOfWeek.SATURDAY || now.dayOfWeek == DayOfWeek.SUNDAY) &&
            SchoolCalendar.vacationOn(obj(config, "schedule"), now) == null
    }

    fun isNight(store: ConfigStore, time: LocalTime, today: DaySchedule): Boolean {
        val hour = time.hour
        if (store.nightModeTrigger == "fixed_hour") return hour >= store.nightStartHour
        if (hour < store.morningEndHour) return true
        val lastEnd = today.lessons.maxOfOrNull { it.end } ?: return hour >= store.nightStartHour
        val afterClasses = !time.isBefore(lastEnd.plusMinutes(60)) && hour >= 16
        return afterClasses || hour >= store.nightStartHour
    }
}

package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import kotlin.random.Random

/**
 * Random timetables, holidays and dated changes on random days from 2026 to
 * 2028: the engine must answer for every one of them without an exception, and
 * its answers must agree with each other. Damaged saved data (wrong value types)
 * must not break it either. The seeds are fixed, so a failure can be replayed.
 */
class ScheduleEngineFuzzTest {

    private val start = LocalDate.of(2026, 1, 1)
    private val subjectIds = listOf("math", "bio", "art", "chem", "pe", "missing")
    private val langs = listOf("uk", "ru", "en", "es")

    private fun Random.chance(p: Double) = nextDouble() < p
    private fun <T> Random.pick(list: List<T>): T = list[nextInt(list.size)]
    private fun Random.day(): LocalDate = start.plusDays(nextLong(0, 3 * 366L))
    private fun time(minutes: Int): String = "%02d:%02d".format(minutes / 60, minutes % 60)

    /** A value of a wrong type, as damaged or hand-edited data may hold. */
    private fun Random.junk(): JsonElement = when (nextInt(6)) {
        0 -> JsonNull.INSTANCE
        1 -> JsonPrimitive("abc")
        2 -> JsonPrimitive(nextInt(-5, 900))
        3 -> JsonPrimitive(chance(0.5))
        4 -> JsonArray().apply { add("x"); add(2) }
        else -> JsonObject().apply { addProperty("x", 1) }
    }

    private fun Random.maybeJunk(damaged: Boolean, value: JsonElement): JsonElement =
        if (damaged && chance(0.08)) junk() else value

    private fun Random.config(damaged: Boolean): JsonObject {
        val slotCount = nextInt(1, 10)
        val slots = JsonArray()
        var minute = nextInt(7 * 60, 10 * 60)
        for (index in 0 until slotCount) {
            val length = pick(listOf(35, 40, 45, 80))
            slots.add(maybeJunk(damaged, JsonObject().apply {
                add("slot", maybeJunk(damaged, JsonPrimitive(index + 1)))
                add("start", maybeJunk(damaged, JsonPrimitive(time(minute))))
                add("end", maybeJunk(damaged, JsonPrimitive(time(minute + length))))
            }))
            minute += length + pick(listOf(0, 5, 10, 20))
        }
        val subjects = JsonArray()
        subjectIds.dropLast(1).forEach { id ->
            subjects.add(maybeJunk(damaged, JsonObject().apply {
                add("id", maybeJunk(damaged, JsonPrimitive(id)))
                add("name", maybeJunk(damaged, JsonPrimitive(id.uppercase())))
                add("room", maybeJunk(damaged, JsonPrimitive(if (chance(0.5)) "" else "12")))
                add("teacher", maybeJunk(damaged, JsonPrimitive("")))
                add("color", maybeJunk(damaged, JsonPrimitive("#38BDF8")))
            }))
        }
        val days = (0..6).filter { if (it == 0 || it == 6) chance(0.2) else chance(0.9) }
        fun week() = JsonObject().apply {
            days.forEach { day ->
                add(day.toString(), maybeJunk(damaged, JsonArray().apply {
                    repeat(nextInt(0, slotCount + 2)) { add(if (chance(0.15)) JsonNull.INSTANCE else JsonPrimitive(pick(subjectIds))) }
                }))
            }
        }
        val vacations = JsonArray()
        repeat(nextInt(0, 4)) {
            val from = day()
            vacations.add(maybeJunk(damaged, JsonObject().apply {
                add("from", maybeJunk(damaged, JsonPrimitive(from.toString())))
                add("to", maybeJunk(damaged, JsonPrimitive(from.plusDays(nextLong(-2, if (chance(0.2)) 250 else 15)).toString())))
                add("name", maybeJunk(damaged, JsonPrimitive(pick(listOf("", "Зимові", "x".repeat(60), "  Весняні\n канікули ")))))
            }))
        }
        val overrides = JsonObject()
        repeat(nextInt(0, 6)) {
            val slotsOverride = JsonObject()
            repeat(nextInt(0, 3)) {
                slotsOverride.add(nextInt(1, slotCount + 2).toString(), maybeJunk(damaged, when (nextInt(4)) {
                    0 -> JsonObject().apply { addProperty("cancelled", true) }
                    1 -> JsonObject().apply { addProperty("subjectId", pick(subjectIds)) }
                    2 -> JsonObject().apply {
                        addProperty("subject", "Консультація")
                        addProperty("start", "15:00")
                        addProperty("end", "15:45")
                    }
                    else -> JsonObject().apply { addProperty("subject", "Олімпіада"); addProperty("room", "1") }
                }))
            }
            overrides.add(day().toString(), maybeJunk(damaged, JsonObject().apply {
                add("isDayOff", maybeJunk(damaged, JsonPrimitive(chance(0.2))))
                add("slots", slotsOverride)
            }))
        }
        val breaks = JsonArray().apply {
            if (chance(0.5)) add(maybeJunk(damaged, JsonObject().apply { addProperty("start", "10:00"); addProperty("end", "10:20") }))
        }
        val schedule = JsonObject().apply {
            add("activeDays", maybeJunk(damaged, JsonArray().apply { days.forEach { add(it) } }))
            add("slots", maybeJunk(damaged, slots))
            add("breaks", maybeJunk(damaged, breaks))
            add("subjects", maybeJunk(damaged, subjects))
            add("timetable", maybeJunk(damaged, week()))
            add("timetableB", maybeJunk(damaged, week()))
            add("alternatingWeeks", maybeJunk(damaged, JsonPrimitive(chance(0.4))))
            if (chance(0.3)) add("weekAnchor", maybeJunk(damaged, JsonPrimitive(day().toString())))
            add("vacations", maybeJunk(damaged, vacations))
            add("overrides", maybeJunk(damaged, overrides))
        }
        return JsonObject().apply {
            add("profile", JsonObject().apply { add("defaultRoom", maybeJunk(damaged, JsonPrimitive("204"))) })
            add("schedule", schedule)
        }
    }

    private fun check(config: JsonObject, random: Random, label: String) {
        val schedule = config.getAsJsonObject("schedule")
        val vacations = SchoolCalendar.vacations(schedule)
        assertTrue(label, vacations.size <= SchoolCalendar.MAX_VACATIONS)
        vacations.forEach { vacation ->
            assertFalse(label, vacation.to.isBefore(vacation.from))
            assertTrue(label, ChronoUnit.DAYS.between(vacation.from, vacation.to) < SchoolCalendar.MAX_VACATION_DAYS)
            assertTrue(label, vacation.name.length <= SchoolCalendar.MAX_NAME)
        }
        repeat(12) {
            val date = random.day()
            val at = "$label, $date"
            val day = ScheduleEngine.resolve(config, date)
            assertEquals(at, ScheduleEngine.isSchoolDay(config, date), day.isSchoolDay)
            if (!day.isSchoolDay) assertTrue(at, day.lessons.isEmpty())
            if (day.vacation != null && day.isSchoolDay) {
                assertTrue("$at: only lessons added for the date take place in the holidays", day.lessons.all { it.isOverride })
            }
            day.vacation?.let { vacation ->
                assertTrue(at, vacation.contains(date))
                langs.forEach { lang ->
                    val text = SchoolCalendar.title(vacation, lang) + " " + SchoolCalendar.countdown(vacation, date, lang)
                    assertFalse("$at: $text", text.contains("null") || text.contains("%") || text.contains("{"))
                }
            }

            val next = ScheduleEngine.findNextSchoolDate(config, date, 1)
            assertTrue(at, next.isAfter(date) && !next.isAfter(date.plusDays(400)))
            if (ScheduleEngine.resolve(config, next).lessons.isNotEmpty() && ChronoUnit.DAYS.between(date, next) <= 40) {
                var cursor = date.plusDays(1)
                while (cursor.isBefore(next)) {
                    assertTrue("$at: $cursor has lessons before $next", ScheduleEngine.resolve(config, cursor).lessons.isEmpty())
                    cursor = cursor.plusDays(1)
                }
            }
            assertTrue(at, ScheduleEngine.findNextSchoolDate(config, date, -1).isBefore(date))

            val parity = SchoolCalendar.weekParity(schedule, date)
            assertTrue(at, parity == 0 || parity == 1)
            assertNotEquals(at, parity, SchoolCalendar.weekParity(schedule, date.plusWeeks(1)))

            assertFalse(at, ScheduleEngine.shouldShowWeekendRecap("off", config, date))
            assertTrue(at, ScheduleEngine.shouldShowWeekendRecap("always", config, date))
            val weekend = date.dayOfWeek == DayOfWeek.SATURDAY || date.dayOfWeek == DayOfWeek.SUNDAY
            assertEquals(at, weekend && day.vacation == null, ScheduleEngine.shouldShowWeekendRecap("auto", config, date))

            val now = LocalTime.of(random.nextInt(24), random.nextInt(60))
            ScheduleEngine.currentLesson(day, now)
            ScheduleEngine.nextLesson(day, now)
            ScheduleEngine.activeBreak(day, now)
            ScheduleEngine.upcomingBreak(day, now)
            ScheduleEngine.freeWindows(day.lessons, day.breaks).forEach { (from, to) -> assertTrue(at, from.isBefore(to)) }
        }
    }

    @Test
    fun randomTimetablesGiveConsistentAnswers() {
        val random = Random(20261216)
        repeat(300) { run -> check(random.config(damaged = false), random, "run $run") }
    }

    @Test
    fun damagedSavedDataDoesNotBreakTheEngine() {
        val random = Random(1216)
        repeat(300) { run -> check(random.config(damaged = true), random, "damaged run $run") }
    }

    @Test
    fun choosingTheCurrentWeekAlwaysHolds() {
        val random = Random(7)
        repeat(500) {
            val schedule = JsonObject()
            if (random.chance(0.5)) schedule.addProperty("weekAnchor", random.day().toString())
            val today = random.day()
            val week = random.nextInt(1, 3)
            SchoolCalendar.setCurrentWeek(schedule, today, week)
            assertEquals("$today, week $week", week - 1, SchoolCalendar.weekParity(schedule, today))
            assertEquals("$today, week $week", week - 1, SchoolCalendar.weekParity(schedule, today.with(DayOfWeek.SUNDAY)))
        }
    }
}

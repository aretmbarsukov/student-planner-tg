package com.studentplanner.widget

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.LocalTime

class WidgetClockTest {

    private val day = LocalDate.of(2027, 1, 11)

    private fun lesson(slot: Int, start: String, end: String) = Lesson(
        slot, LocalTime.parse(start), LocalTime.parse(end), "s$slot", "Lesson $slot", "", "", "#3b82f6", false
    )

    private val schedule = DaySchedule(
        date = day,
        isSchoolDay = true,
        lessons = listOf(lesson(1, "08:30", "09:15"), lesson(2, "09:25", "10:10")),
        breaks = listOf(BreakTime(LocalTime.parse("09:15"), LocalTime.parse("09:25")))
    )

    private fun at(time: String) = day.atTime(LocalTime.parse(time))

    @Test
    fun beforeSchoolTheNextRedrawIsTheFirstLesson() {
        assertEquals(at("08:30"), WidgetClock.nextRefresh(schedule, at("07:00")))
    }

    @Test
    fun duringALessonTheCountdownMovesEveryFewMinutes() {
        assertEquals(at("08:45"), WidgetClock.nextRefresh(schedule, at("08:40")))
        // The lesson end comes before the next countdown step.
        assertEquals(at("09:15"), WidgetClock.nextRefresh(schedule, at("09:12")))
    }

    @Test
    fun aBreakEndsExactlyWhenTheNextLessonStarts() {
        assertEquals(at("09:20"), WidgetClock.nextRefresh(schedule, at("09:15")))
        assertEquals(at("09:25"), WidgetClock.nextRefresh(schedule, at("09:22")))
    }

    @Test
    fun afterSchoolAndOnFreeDaysItIsMidnight() {
        val midnight = LocalDateTime.of(day.plusDays(1), LocalTime.MIDNIGHT)
        assertEquals(midnight, WidgetClock.nextRefresh(schedule, at("15:00")))
        val free = schedule.copy(lessons = emptyList(), breaks = emptyList())
        assertEquals(midnight, WidgetClock.nextRefresh(free, at("10:00")))
        assertEquals(midnight, WidgetClock.nextRefresh(schedule.copy(date = day.minusDays(1)), at("10:00")))
    }
}

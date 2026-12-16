package com.studentplanner.widget

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class SchoolCalendarTest {

    private val winter = """{"from": "2026-12-28", "to": "2027-01-11", "name": "Зимові канікули"}"""

    private fun config(vacations: String = "[]", extra: String = ""): JsonObject = JsonParser.parseString(
        """
        {
          "schedule": {
            "activeDays": [1, 2, 3, 4, 5],
            "slots": [
              {"slot": 1, "start": "08:30", "end": "09:15"},
              {"slot": 2, "start": "09:25", "end": "10:10"}
            ],
            "subjects": [
              {"id": "math", "name": "Math"},
              {"id": "bio", "name": "Biology"},
              {"id": "art", "name": "Art"}
            ],
            "timetable": {"1": ["math"], "2": ["bio"], "3": ["art"], "4": ["math"], "5": ["bio"]},
            "timetableB": {"1": ["art"], "2": ["bio"], "3": ["art"], "4": ["math"], "5": ["bio"]},
            "alternatingWeeks": true,
            $extra
            "vacations": $vacations,
            "overrides": {}
          }
        }
        """
    ).asJsonObject

    private fun schedule(config: JsonObject) = config.getAsJsonObject("schedule")
    private fun names(config: JsonObject, date: LocalDate) =
        ScheduleEngine.resolve(config, date).lessons.map { it.name }

    @Test
    fun `a holiday is not a school day and shows no lessons`() {
        val config = config("[$winter]")
        // Tuesday 29 December 2026.
        val day = ScheduleEngine.resolve(config, LocalDate.of(2026, 12, 29))
        assertFalse(day.isSchoolDay)
        assertTrue(day.lessons.isEmpty())
        assertEquals("Зимові канікули", day.vacation?.name)
        // The day before and the day after are ordinary days.
        assertEquals(listOf("Biology"), names(config, LocalDate.of(2026, 12, 22)))
        assertEquals(listOf("Biology"), names(config, LocalDate.of(2027, 1, 12)))
        assertNull(ScheduleEngine.resolve(config, LocalDate.of(2027, 1, 12)).vacation)
    }

    @Test
    fun `a lesson added for one date during the holidays is still shown, without the weekly ones`() {
        val config = config("[$winter]")
        schedule(config).getAsJsonObject("overrides").add(
            "2026-12-30",
            JsonParser.parseString("""{"slots": {"2": {"subject": "Consultation", "room": "12"}}}""")
        )
        val day = ScheduleEngine.resolve(config, LocalDate.of(2026, 12, 30))
        assertTrue(day.isSchoolDay)
        assertEquals(listOf("Consultation"), day.lessons.map { it.name })
        assertEquals("Зимові канікули", day.vacation?.name)
    }

    @Test
    fun `a hidden lesson or a day off does not open a holiday`() {
        val config = config("[$winter]")
        val overrides = schedule(config).getAsJsonObject("overrides")
        overrides.add("2026-12-30", JsonParser.parseString("""{"slots": {"1": {"subject": "Math", "cancelled": true}}}"""))
        overrides.add("2026-12-31", JsonParser.parseString("""{"isDayOff": true, "slots": {"1": {"subject": "Math"}}}"""))
        assertFalse(ScheduleEngine.isSchoolDay(config, LocalDate.of(2026, 12, 30)))
        assertFalse(ScheduleEngine.isSchoolDay(config, LocalDate.of(2026, 12, 31)))
    }

    @Test
    fun `broken holidays are skipped and the rest are sorted`() {
        val list = SchoolCalendar.vacations(schedule(config(
            """[
              {"from": "2027-03-29", "to": "2027-04-04", "name": "  Весняні   канікули  "},
              {"from": "2026-10-26", "to": "2026-11-01"},
              {"from": "2027-02-10", "to": "2027-02-01", "name": "backwards"},
              {"from": "2027-02-30", "to": "2027-03-02", "name": "no such date"},
              {"from": "2027-01-01", "to": "2027-12-31", "name": "too long"},
              {"from": 20270101, "to": "2027-01-02"},
              "2027-05-01",
              null
            ]"""
        )))
        assertEquals(listOf("2026-10-26", "2027-03-29"), list.map { it.from.toString() })
        assertEquals(listOf("", "Весняні канікули"), list.map { it.name })
    }

    @Test
    fun `at most 20 holidays are used and a missing list means none`() {
        val many = (1..25).joinToString(",") { day ->
            val date = LocalDate.of(2027, 5, 1).plusDays(day * 2L)
            """{"from": "$date", "to": "$date"}"""
        }
        assertEquals(SchoolCalendar.MAX_VACATIONS, SchoolCalendar.vacations(schedule(config("[$many]"))).size)
        assertTrue(SchoolCalendar.vacations(schedule(config("{}"))).isEmpty())
        assertTrue(SchoolCalendar.vacations(null).isEmpty())
    }

    @Test
    fun `days left count today and reach one on the last day`() {
        val vacation = SchoolCalendar.vacations(schedule(config("[$winter]"))).single()
        assertEquals(15, vacation.totalDays)
        assertEquals(14, vacation.daysLeft(LocalDate.of(2026, 12, 29)))
        assertEquals(1, vacation.daysLeft(LocalDate.of(2027, 1, 11)))
    }

    @Test
    fun `Week 1 and Week 2 keep alternating after a year with 53 calendar weeks`() {
        val schedule = schedule(config())
        val weekB = listOf(
            LocalDate.of(2026, 12, 14),
            LocalDate.of(2026, 12, 21),
            LocalDate.of(2026, 12, 28),
            LocalDate.of(2027, 1, 4),
            LocalDate.of(2027, 1, 11)
        ).map { ScheduleEngine.usesWeekB(schedule, it) }
        assertEquals(listOf(false, true, false, true, false), weekB)
    }

    @Test
    fun `the anchor from the builder decides which week is Week 1`() {
        // Any day of the week works: 13 January is a Wednesday.
        val schedule = schedule(config(extra = "\"weekAnchor\": \"2027-01-13\","))
        assertFalse(ScheduleEngine.usesWeekB(schedule, LocalDate.of(2027, 1, 11)))
        assertTrue(ScheduleEngine.usesWeekB(schedule, LocalDate.of(2027, 1, 4)))
        assertTrue(ScheduleEngine.usesWeekB(schedule, LocalDate.of(2027, 1, 18)))
        // A broken anchor falls back to the default one.
        val broken = schedule(config(extra = "\"weekAnchor\": \"13.01.2027\","))
        assertTrue(ScheduleEngine.usesWeekB(broken, LocalDate.of(2027, 1, 4)))
    }

    @Test
    fun `setting the current week moves the anchor to a Monday`() {
        val schedule = schedule(config())
        val wednesday = LocalDate.of(2026, 12, 16)
        SchoolCalendar.setCurrentWeek(schedule, wednesday, 2)
        assertEquals("2026-12-07", schedule.get("weekAnchor").asString)
        assertEquals(2, SchoolCalendar.weekParity(schedule, wednesday) + 1)
        assertTrue(ScheduleEngine.usesWeekB(schedule, LocalDate.of(2026, 12, 14)))
        SchoolCalendar.setCurrentWeek(schedule, wednesday, 1)
        assertEquals("2026-12-14", schedule.get("weekAnchor").asString)
        assertFalse(ScheduleEngine.usesWeekB(schedule, LocalDate.of(2026, 12, 14)))
    }

    @Test
    fun `holidays are written back in the same shape the builder uses`() {
        val schedule = schedule(config())
        SchoolCalendar.writeVacations(schedule, listOf(
            Vacation(LocalDate.of(2027, 6, 1), LocalDate.of(2027, 8, 31), "Літо"),
            Vacation(LocalDate.of(2026, 12, 28), LocalDate.of(2027, 1, 11), "")
        ))
        assertEquals(
            """[{"from":"2026-12-28","to":"2027-01-11","name":""},{"from":"2027-06-01","to":"2027-08-31","name":"Літо"}]""",
            schedule.get("vacations").toString()
        )
    }

    @Test
    fun `the next school day is found after long summer holidays`() {
        val config = config("""[{"from": "2027-06-01", "to": "2027-08-31", "name": "Літо"}]""")
        assertEquals(LocalDate.of(2027, 9, 1), ScheduleEngine.findNextSchoolDate(config, LocalDate.of(2027, 6, 15), 1))
    }

    @Test
    fun `no weekend summary during the holidays`() {
        val config = config("[$winter]")
        // Saturday 2 January 2027 is in the holidays, Saturday 16 January is not.
        assertFalse(ScheduleEngine.shouldShowWeekendRecap("auto", config, LocalDate.of(2027, 1, 2)))
        assertTrue(ScheduleEngine.shouldShowWeekendRecap("auto", config, LocalDate.of(2027, 1, 16)))
        assertTrue(ScheduleEngine.shouldShowWeekendRecap("always", config, LocalDate.of(2027, 1, 2)))
    }

    @Test
    fun `holiday titles and countdowns read naturally`() {
        val winterVacation = Vacation(LocalDate.of(2026, 12, 28), LocalDate.of(2027, 1, 11), "Зимові канікули")
        assertEquals("🎄 Зимові канікули", SchoolCalendar.title(winterVacation, "uk"))
        assertEquals("☀️ Канікули", SchoolCalendar.title(Vacation(LocalDate.of(2027, 6, 1), LocalDate.of(2027, 8, 31), ""), "uk"))
        assertEquals("🍂 Holidays", SchoolCalendar.title(Vacation(LocalDate.of(2026, 10, 26), LocalDate.of(2026, 11, 1), ""), "en"))
        assertEquals("ще 14 днів", SchoolCalendar.countdown(winterVacation, LocalDate.of(2026, 12, 29), "uk"))
        assertEquals("ещё 2 дня", SchoolCalendar.countdown(winterVacation, LocalDate.of(2027, 1, 10), "ru"))
        assertEquals("quedan 3 días", SchoolCalendar.countdown(winterVacation, LocalDate.of(2027, 1, 9), "es"))
        assertEquals("last day of the holidays", SchoolCalendar.countdown(winterVacation, LocalDate.of(2027, 1, 11), "en"))
    }
}

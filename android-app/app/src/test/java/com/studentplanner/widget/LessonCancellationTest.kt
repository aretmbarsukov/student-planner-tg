package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

class LessonCancellationTest {

    // ISO week 50 of 2026 (even, so timetableB applies when weeks alternate).
    private val monday = LocalDate.of(2026, 12, 7)
    private val tuesday = monday.plusDays(1)
    private val friday = monday.plusDays(4)
    private val saturday = monday.plusDays(5)

    private fun config(alternating: Boolean = false): JsonObject = JsonParser.parseString(
        """
        {
          "profile": {"defaultRoom": "204"},
          "schedule": {
            "activeDays": [1, 2, 3, 4, 5],
            "slots": [
              {"slot": 1, "start": "08:30", "end": "09:15"},
              {"slot": 2, "start": "09:25", "end": "10:10"},
              {"slot": 3, "start": "10:20", "end": "11:05"}
            ],
            "subjects": [
              {"id": "math", "name": "Math"},
              {"id": "bio", "name": "Biology"},
              {"id": "art", "name": "Art"}
            ],
            "timetable": {
              "1": ["math", "bio", "art"],
              "2": ["bio", "math", null],
              "5": ["math", null, "bio"]
            },
            "timetableB": {
              "1": ["math", "art", "bio"],
              "2": ["art", "math", null],
              "5": ["bio", null, "math"]
            },
            "alternatingWeeks": $alternating,
            "overrides": {}
          }
        }
        """
    ).asJsonObject

    private fun schedule(config: JsonObject) = config.getAsJsonObject("schedule")
    private fun overrides(config: JsonObject) = schedule(config).getAsJsonObject("overrides")
    private fun names(config: JsonObject, date: LocalDate) =
        ScheduleEngine.resolve(config, date).lessons.map { it.name }
    private fun hidden(config: JsonObject, date: LocalDate) =
        ScheduleEngine.resolve(config, date).cancelled.map { it.lesson.name }

    private fun cancelDay(config: JsonObject, date: LocalDate, slot: Int, group: String = "g1") =
        LessonCancellation.cancelDay(config, date, slot, group, 1_000L)
    private fun cancelWeek(config: JsonObject, date: LocalDate, slot: Int, group: String = "g1") =
        LessonCancellation.cancelWeek(config, date, slot, group, 1_000L)

    private fun putOverride(config: JsonObject, date: LocalDate, json: String) =
        overrides(config).add(date.toString(), JsonParser.parseString(json))

    // ---- Day -----------------------------------------------------------------

    @Test
    fun dayCancellationHidesOneLessonOnThatDateOnly() {
        val config = config()
        assertTrue(cancelDay(config, monday, 2))
        assertEquals(listOf("Math", "Art"), names(config, monday))
        assertEquals(listOf("Math", "Biology", "Art"), names(config, monday.plusDays(7)))
    }

    @Test
    fun cancelledLessonIsReportedWithItsDetails() {
        val config = config()
        cancelDay(config, monday, 2)
        val entry = ScheduleEngine.resolve(config, monday).cancelled.single()
        assertEquals("Biology", entry.lesson.name)
        assertEquals(2, entry.lesson.slot)
        assertEquals(LessonCancellation.SCOPE_DAY, entry.scope)
    }

    @Test
    fun cancellingAnEmptyOrAlreadyHiddenSlotDoesNothing() {
        val config = config()
        assertFalse(cancelDay(config, tuesday, 3))
        assertFalse(cancelDay(config, saturday, 1))
        assertEquals(0, overrides(config).size())
        assertTrue(cancelDay(config, monday, 1))
        assertFalse(cancelDay(config, monday, 1, "g2"))
    }

    // ---- Week ----------------------------------------------------------------

    @Test
    fun weekCancellationHidesTheSubjectUntilSunday() {
        val config = config()
        assertTrue(cancelWeek(config, monday, 1))
        assertEquals(listOf("Biology", "Art"), names(config, monday))
        assertEquals(listOf("Biology"), names(config, tuesday))
        assertEquals(listOf("Biology"), names(config, friday))
        assertEquals(listOf("Math", "Biology", "Art"), names(config, monday.plusDays(7)))
    }

    @Test
    fun weekCancellationKeepsDaysBeforeTheSelectedOne() {
        val config = config()
        cancelWeek(config, tuesday, 2)
        assertEquals(listOf("Math", "Biology", "Art"), names(config, monday))
        assertEquals(listOf("Biology"), names(config, tuesday))
        assertEquals(listOf("Biology"), names(config, friday))
    }

    @Test
    fun weekCancellationIncludesSunday() {
        val config = config()
        val sunday = monday.plusDays(6)
        putOverride(config, sunday, """{"slots": {"1": {"subjectId": "math", "subject": "Math"}}}""")
        cancelWeek(config, monday, 1)
        assertEquals(emptyList<String>(), names(config, sunday))
        assertEquals(listOf("Math"), hidden(config, sunday))
    }

    @Test
    fun weekCancellationKeepsAnotherLessonPutInPlaceOfTheSubject() {
        val config = config()
        putOverride(config, friday, """{"slots": {"1": {"subject": "Excursion"}}}""")
        cancelWeek(config, monday, 1)
        assertEquals(listOf("Excursion", "Biology"), names(config, friday))
    }

    @Test
    fun alternatingWeeksKeepTheirOrderAfterAWeekCancellation() {
        val config = config(alternating = true)
        cancelWeek(config, monday, 1)
        assertEquals(listOf("Art", "Biology"), names(config, monday))
        assertEquals(listOf("Biology"), names(config, friday))
        assertEquals(listOf("Math", "Biology", "Art"), names(config, monday.plusDays(7)))
        assertEquals(listOf("Math", "Art", "Biology"), names(config, monday.plusDays(14)))
    }

    @Test
    fun weekCancellationStopsAtTheYearBoundary() {
        val config = config()
        val week53 = LocalDate.of(2026, 12, 28)
        cancelWeek(config, week53, 1)
        assertEquals(listOf("Biology"), names(config, LocalDate.of(2027, 1, 1)))
        assertEquals(listOf("Math", "Biology", "Art"), names(config, LocalDate.of(2027, 1, 4)))
    }

    // ---- Restore -------------------------------------------------------------

    @Test
    fun restoreRemovesTheStoredException() {
        val config = config()
        cancelDay(config, monday, 2)
        assertTrue(LessonCancellation.restore(config, monday, 2))
        assertEquals(listOf("Math", "Biology", "Art"), names(config, monday))
        assertEquals(0, overrides(config).size())
        assertFalse(LessonCancellation.restore(config, monday, 2))
    }

    @Test
    fun restoringAWeekCancellationRestoresTheWholeWeekButNotOtherActions() {
        val config = config()
        cancelDay(config, friday, 3, "other")
        cancelWeek(config, monday, 1, "week")
        assertTrue(LessonCancellation.restore(config, tuesday, 2))
        assertEquals(listOf("Math", "Biology", "Art"), names(config, monday))
        assertEquals(listOf("Math"), names(config, friday))
    }

    @Test
    fun restoreBringsBackTheReplacementLesson() {
        val config = config()
        putOverride(config, monday, """{"slots": {"1": {"subject": "Excursion", "room": "Hall"}}}""")
        cancelDay(config, monday, 1)
        assertEquals(listOf("Biology", "Art"), names(config, monday))
        assertEquals(listOf("Excursion"), hidden(config, monday))
        LessonCancellation.restore(config, monday, 1)
        val lesson = ScheduleEngine.resolve(config, monday).lessons.first()
        assertEquals("Excursion", lesson.name)
        assertEquals("Hall", lesson.room)
    }

    @Test
    fun restoreWorksForCancellationsSavedBeforeThisFeature() {
        val config = config()
        putOverride(config, monday, """{"isDayOff": false, "slots": {"1": {"cancelled": true}, "2": {"cancelled": true}}}""")
        LessonCancellation.restore(config, monday, 1)
        assertEquals(listOf("Math", "Art"), names(config, monday))
    }

    @Test
    fun restoreDoesNotTurnADayOffIntoASchoolDay() {
        val config = config()
        putOverride(config, saturday, """{"slots": {"1": {"cancelled": true}}}""")
        LessonCancellation.restore(config, saturday, 1)
        assertFalse(ScheduleEngine.isSchoolDay(config, saturday))
    }

    // ---- Forever -------------------------------------------------------------

    @Test
    fun removeForeverKeepsTheOtherLessonsInTheirSlots() {
        val config = config()
        assertTrue(LessonCancellation.removeForever(config, monday, 1))
        val lessons = ScheduleEngine.resolve(config, monday.plusDays(7)).lessons
        assertEquals(listOf(2 to "Biology", 3 to "Art"), lessons.map { it.slot to it.name })
        assertEquals(listOf("Biology", "Math"), names(config, tuesday))
        assertEquals(3, schedule(config).getAsJsonArray("subjects").size())
    }

    @Test
    fun removeForeverClearsBothWeeksOnlyWhenTheSubjectIsTheSame() {
        val config = config(alternating = true)
        LessonCancellation.removeForever(config, monday, 1)
        LessonCancellation.removeForever(config, monday, 2)
        assertEquals(listOf("Biology"), names(config, monday))
        assertEquals(listOf("Biology", "Art"), names(config, monday.plusDays(7)))
    }

    @Test
    fun removeForeverDropsLaterCancellationsOfThatLesson() {
        val config = config()
        cancelDay(config, monday.plusDays(7), 1, "later")
        cancelDay(config, monday.plusDays(7), 2, "unrelated")
        LessonCancellation.removeForever(config, monday, 1)
        assertEquals(listOf("Biology"), hidden(config, monday.plusDays(7)))
        val slots = overrides(config).getAsJsonObject("2026-12-14").getAsJsonObject("slots")
        assertEquals(setOf("2"), slots.keySet())
    }

    @Test
    fun removeForeverKeepsCancellationsOfTheOtherWeek() {
        val config = config(alternating = true)
        cancelDay(config, monday.plusDays(7), 2)
        LessonCancellation.removeForever(config, monday, 2)
        assertEquals(listOf("Biology"), hidden(config, monday.plusDays(7)))
    }

    @Test
    fun removeForeverRefusesReplacementsAndEmptySlots() {
        val config = config()
        putOverride(config, monday, """{"slots": {"1": {"subject": "Excursion"}}}""")
        assertFalse(LessonCancellation.removeForever(config, monday, 1))
        assertFalse(LessonCancellation.removeForever(config, tuesday, 3))
        assertEquals(listOf("Math", "Biology", "Art"), names(config, monday.plusDays(7)))
    }

    // ---- Clean-up and damaged data -------------------------------------------

    @Test
    fun cleanUpDropsOnlyOldCancellations() {
        val config = config()
        val old = monday.minusDays(35)
        cancelDay(config, old, 1, "old")
        cancelDay(config, monday, 1, "fresh")
        putOverride(config, old.plusDays(1), """{"isDayOff": true, "slots": {}}""")
        putOverride(config, old.plusDays(2), """{"slots": {"1": {"subject": "Excursion"}}}""")
        assertTrue(LessonCancellation.cleanUp(config, monday))
        assertEquals(
            setOf(old.plusDays(1).toString(), old.plusDays(2).toString(), monday.toString()),
            overrides(config).keySet()
        )
        assertFalse(LessonCancellation.cleanUp(config, monday))
    }

    @Test
    fun damagedOverridesNeverCrash() {
        val broken = listOf(JsonNull.INSTANCE, JsonArray(), JsonParser.parseString("\"x\""))
        broken.forEach { value ->
            val config = config()
            schedule(config).add("overrides", value)
            assertFalse(LessonCancellation.cleanUp(config, monday))
            assertFalse(LessonCancellation.restore(config, monday, 1))
            assertTrue(cancelDay(config, monday, 1))
            assertEquals(listOf("Biology", "Art"), names(config, monday))
        }
        val config = config()
        putOverride(config, monday, """{"isDayOff": null, "slots": {"1": null, "2": {"cancelled": null}}}""")
        overrides(config).add("not-a-date", JsonNull.INSTANCE)
        assertEquals(3, names(config, monday).size)
        assertTrue(cancelWeek(config, monday, 1))
        assertFalse(LessonCancellation.cleanUp(config, monday))
        assertFalse(cancelDay(JsonObject(), monday, 1))
        assertFalse(LessonCancellation.removeForever(JsonObject(), monday, 1))
    }
}

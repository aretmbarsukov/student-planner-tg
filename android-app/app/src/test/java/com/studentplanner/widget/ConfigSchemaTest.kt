package com.studentplanner.widget

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConfigSchemaTest {

    private fun parse(json: String): JsonObject = JsonParser.parseString(json).asJsonObject

    private fun sanitized(json: String): JsonObject = ConfigSchema.sanitizeForImport(parse(json))!!

    @Test
    fun configWithoutScheduleObjectIsRefused() {
        assertNull(ConfigSchema.sanitizeForImport(parse("""{}""")))
        assertNull(ConfigSchema.sanitizeForImport(parse("""{"schedule":[]}""")))
        assertNull(ConfigSchema.sanitizeForImport(parse("""{"schedule":null}""")))
        assertNotNull(ConfigSchema.sanitizeForImport(parse("""{"schedule":{}}""")))
    }

    @Test
    fun wrongTypesThatCrashedTheGradesTabAreRemoved() {
        val config = sanitized(
            """{"schedule":{"subjects":{}},"attendance":[],"tasks":{},"exams":"x","settings":[]}"""
        )
        val schedule = config.getAsJsonObject("schedule")
        assertFalse(schedule.has("subjects"))
        assertFalse(config.has("attendance"))
        assertFalse(config.has("tasks"))
        assertFalse(config.has("exams"))
        assertFalse(config.has("settings"))
    }

    @Test
    fun subjectsKeepOnlyObjectsWithTextIdOrName() {
        val config = sanitized(
            """{"schedule":{"subjects":[
                {"id":null,"name":"Maths"},
                {"id":7},
                {"name":["x"]},
                "Physics",
                {"id":"s1","name":"Art","room":{"n":1},"grades":"5"}
            ]}}"""
        )
        val subjects = config.getAsJsonObject("schedule").getAsJsonArray("subjects")
        assertEquals(3, subjects.size())
        assertFalse(subjects[0].asJsonObject.has("id"))
        assertEquals("Maths", subjects[0].asJsonObject.get("name").asString)
        assertEquals("7", subjects[1].asJsonObject.get("id").asString)
        val art = subjects[2].asJsonObject
        assertFalse(art.has("room"))
        assertFalse(art.has("grades"))
    }

    @Test
    fun badNumbersAreRemovedSoImportCannotFailHalfway() {
        val config = sanitized(
            """{"schedule":{},"gpaTarget":"abc","settings":{"gpaTarget":"abc","gradeScale":"12","attendanceLimit":{}},
                "attendance":{"s1":{"present":"x","absent":2},"s2":5}}"""
        )
        assertFalse(config.has("gpaTarget"))
        val settings = config.getAsJsonObject("settings")
        assertFalse(settings.has("gpaTarget"))
        assertEquals(12, settings.get("gradeScale").asInt)
        assertFalse(settings.has("attendanceLimit"))
        val attendance = config.getAsJsonObject("attendance")
        assertFalse(attendance.has("s2"))
        assertFalse(attendance.getAsJsonObject("s1").has("present"))
        assertEquals(2, attendance.getAsJsonObject("s1").get("absent").asInt)
    }

    @Test
    fun brokenSlotsStayInPlaceAndWeeksHoldOnlyCells() {
        val config = sanitized(
            """{"schedule":{
                "slots":[{"start":"08:30","end":"09:15"},"oops",{"slot":"x","start":null}],
                "activeDays":[1,"2",{},3],
                "timetable":{"1":["s1",null,{"a":1}],"2":"s1"},
                "timetableB":[],
                "overrides":{"2027-01-10":{"slots":{"1":{"subjectId":"s1"},"2":"x"}},"bad":3}
            }}"""
        )
        val schedule = config.getAsJsonObject("schedule")
        val slots = schedule.getAsJsonArray("slots")
        assertEquals(3, slots.size())
        assertTrue(slots[1].isJsonObject)
        assertFalse(slots[2].asJsonObject.has("slot"))
        assertFalse(slots[2].asJsonObject.has("start"))
        assertEquals(listOf(1, 3), schedule.getAsJsonArray("activeDays").map { it.asInt })
        val monday = schedule.getAsJsonObject("timetable").getAsJsonArray("1")
        assertTrue(monday[2].isJsonNull)
        assertFalse(schedule.getAsJsonObject("timetable").has("2"))
        assertFalse(schedule.has("timetableB"))
        val overrides = schedule.getAsJsonObject("overrides")
        assertFalse(overrides.has("bad"))
        val daySlots = overrides.getAsJsonObject("2027-01-10").getAsJsonObject("slots")
        assertTrue(daySlots.has("1"))
        assertFalse(daySlots.has("2"))
    }

    @Test
    fun aValidConfigIsLeftAsItIs() {
        val json = ConfigStore.buildDemoConfigJson()
        val original = parse(json)
        assertEquals(original, sanitized(json))
    }

    @Test
    fun theInputIsNotChangedByImportChecks() {
        val input = parse("""{"schedule":{"subjects":{}}}""")
        ConfigSchema.sanitizeForImport(input)
        assertTrue(input.getAsJsonObject("schedule").has("subjects"))
    }

    @Test
    fun aNewTimetableOfTheSameClassKeepsPhoneExamsAndDateChanges() {
        val previous = parse(
            """{"profile":{"group":"10-A"},"schedule":{"overrides":{"2027-01-12":{"isDayOff":true}}},
                "exams":[{"id":"e1","subject":"Maths","grade":"9"},{"id":"grade_1","subject":"Old","grade":"8"}]}"""
        )
        val incoming = sanitized(
            """{"profile":{"group":" 10-a "},"schedule":{"overrides":{}},"exams":[{"id":"grade_1","subject":"New","grade":"7"}]}"""
        )
        assertTrue(ConfigSchema.keepPersonalData(incoming, previous))
        val grades = incoming.getAsJsonArray("exams").map { it.asJsonObject.get("grade").asString }
        assertEquals(listOf("9", "7"), grades)
        assertTrue(incoming.getAsJsonObject("schedule").getAsJsonObject("overrides").has("2027-01-12"))
    }

    @Test
    fun anotherClassOrAnEmptyGroupStartsClean() {
        val previous = parse("""{"profile":{"group":"10-A"},"schedule":{},"exams":[{"id":"e1","subject":"M","grade":"9"}]}""")
        val other = sanitized("""{"profile":{"group":"2-B"},"schedule":{},"exams":[]}""")
        assertFalse(ConfigSchema.keepPersonalData(other, previous))
        assertEquals(0, other.getAsJsonArray("exams").size())
        val noGroup = sanitized("""{"schedule":{}}""")
        assertFalse(ConfigSchema.keepPersonalData(noGroup, parse("""{"schedule":{}}""")))
        assertFalse(ConfigSchema.keepPersonalData(noGroup, null))
    }
}
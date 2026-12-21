package com.studentplanner.widget

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.LocalTime

class LessonOrderTest {

    private val monday = LocalDate.of(2027, 1, 11)

    @Test
    fun aLessonMovedEarlierBecomesTheNextLesson() {
        // Slot 2 was moved to 08:00 for this date, before slot 1 at 09:00.
        val config = JsonParser.parseString(
            """{"schedule":{"activeDays":[1],
                "slots":[{"start":"09:00","end":"09:45"},{"start":"10:00","end":"10:45"}],
                "subjects":[{"id":"a","name":"Maths"},{"id":"b","name":"Art"}],
                "timetable":{"1":["a","b"]},
                "overrides":{"2027-01-11":{"slots":{"2":{"subject":"Art","start":"08:00","end":"08:45"}}}}}}"""
        ).asJsonObject
        val day = ScheduleEngine.resolve(config, monday)
        assertEquals(listOf("Art", "Maths"), day.lessons.map { it.name })
        assertEquals("Art", ScheduleEngine.nextLesson(day, LocalTime.of(7, 30))?.name)
    }

    @Test
    fun onlyExactLocalHostsMayUseCleartext() {
        assertTrue(DevTools.isAllowedOrigin("http://localhost:3000"))
        assertTrue(DevTools.isAllowedOrigin("http://10.0.2.2:3000"))
        assertTrue(DevTools.isAllowedOrigin("https://example.test"))
        assertFalse(DevTools.isAllowedOrigin("http://localhost.example.com"))
        assertFalse(DevTools.isAllowedOrigin("http://127.0.0.1.example.com"))
        assertFalse(DevTools.isAllowedOrigin("http://example.com"))
    }

    @Test
    fun brokenSavedTasksAreRepairedInsteadOfCrashingLater() {
        val tasks = ConfigStore.parseTasks(
            """[null, {"title":null}, {"id":"t2","title":"Essay","done":true,"createdAt":5}, 7, {"id":"","title":"x"}]"""
        )
        assertEquals(listOf("task_restored_1", "t2", "task_restored_4"), tasks.map { it.id })
        assertEquals("", tasks[0].title)
        assertTrue(tasks[1].done)
        assertEquals(5L, tasks[1].createdAt)
        assertTrue(ConfigStore.parseTasks("{}").isEmpty())
    }
}

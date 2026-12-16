package com.studentplanner.widget

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime

class ReminderPlannerTest {

    // Tuesday 15 December 2026, 10:00.
    private val now = LocalDateTime.of(2026, 12, 15, 10, 0)

    private fun config(): JsonObject = JsonParser.parseString(
        """
        {
          "profile": {"defaultRoom": ""},
          "schedule": {
            "activeDays": [1, 2, 3, 4, 5],
            "slots": [
              {"slot": 1, "start": "08:30", "end": "09:15"},
              {"slot": 2, "start": "09:25", "end": "10:10"},
              {"slot": 3, "start": "10:20", "end": "11:05"}
            ],
            "subjects": [
              {"id": "math", "name": "Математика", "room": "12"},
              {"id": "bio", "name": "Біологія"},
              {"id": "hist", "name": "Історія"}
            ],
            "timetable": {
              "2": ["math", "bio", "hist"],
              "3": ["hist", null, null]
            },
            "alternatingWeeks": false,
            "overrides": {}
          },
          "tasks": [
            {"id": "t1", "title": "Реферат", "subject": "Історія", "dateISO": "2026-12-16", "dueTime": "14:00", "done": false},
            {"id": "t2", "title": "Задачі 1-5", "subject": "", "dateISO": "2026-12-17", "dueTime": "23:59", "done": false},
            {"id": "t3", "title": "Вже здано", "dateISO": "2026-12-16", "dueTime": "12:00", "done": true},
            {"id": "t4", "title": "Минуле", "dateISO": "2026-12-14", "dueTime": "12:00", "done": false},
            {"id": "t5", "title": "Далеко", "dateISO": "2027-03-01", "dueTime": "12:00", "done": false}
          ],
          "exams": [
            {"id": "e1", "subject": "Хімія", "dateISO": "2026-12-18", "topic": "Кислоти", "grade": ""},
            {"id": "e2", "subject": "Фізика", "dateISO": "2026-12-17", "topic": "", "grade": "9"}
          ]
        }
        """
    ).asJsonObject

    private fun plan(settings: ReminderSettings, at: LocalDateTime = now) =
        ReminderPlanner.plan(config(), settings, "uk", at, use12h = false)

    @Test
    fun nothingIsPlannedWhileEverythingIsOff() {
        assertEquals(emptyList<ReminderPlan>(), plan(ReminderSettings()))
        assertEquals(emptyList<ReminderPlan>(), ReminderPlanner.plan(null, ReminderSettings.of(10, true, true), "uk", now, false))
    }

    @Test
    fun lessonsAreRemindedBeforeTheyStartAndAPassedOneIsSkipped() {
        val plans = plan(ReminderSettings.of(10, false, false))
        // Today 10:20 Історія (10:10); 08:30 and 09:25 have passed. Tomorrow 08:30 Історія.
        assertEquals(
            listOf(LocalDateTime.of(2026, 12, 15, 10, 10), LocalDateTime.of(2026, 12, 16, 8, 20)),
            plans.map { it.at }
        )
        assertEquals("Історія через 10 хв", plans[0].title)
        assertEquals("Початок о 10:20", plans[0].body)
    }

    @Test
    fun aRoomIsNamedAndTheGraceWindowKeepsALateAlarm() {
        // At 08:30 the 08:20 reminder for Математика is still due: the alarm may come late.
        val plans = plan(ReminderSettings.of(10, false, false), LocalDateTime.of(2026, 12, 15, 8, 30))
        assertEquals("Математика через 10 хв", plans[0].title)
        assertEquals("Початок о 08:30 · каб. 12", plans[0].body)
    }

    @Test
    fun tasksAnHourBeforeOrTheEveningBeforeAndExamsTheEveningBefore() {
        val plans = plan(ReminderSettings.of(0, true, true))
        assertEquals(
            listOf(
                LocalDateTime.of(2026, 12, 16, 13, 0),
                LocalDateTime.of(2026, 12, 16, 19, 0),
                LocalDateTime.of(2026, 12, 17, 19, 0)
            ),
            plans.map { it.at }
        )
        assertEquals("⏰ Реферат", plans[0].title)
        assertEquals("Дедлайн о 14:00 · Історія", plans[0].body)
        assertEquals("Дедлайн завтра", plans[1].body)
        assertEquals("Завтра екзамен: Хімія", plans[2].title)
        assertTrue(plans[2].body.startsWith("Тема: Кислоти."))
    }

    @Test
    fun keysAreStableAndChangeWithTheText() {
        val first = plan(ReminderSettings.of(5, true, true)).map { it.key }
        assertEquals(first, plan(ReminderSettings.of(5, true, true)).map { it.key })
        val english = ReminderPlanner.plan(config(), ReminderSettings.of(5, true, true), "en", now, false).map { it.key }
        assertTrue(first.none { it in english })
    }

    @Test
    fun neverMoreThanTheLimitAndSorted() {
        val config = config()
        val tasks = config.getAsJsonArray("tasks")
        repeat(60) { index ->
            tasks.add(JsonParser.parseString(
                """{"id":"m$index","title":"Завдання $index","dateISO":"2026-12-17","dueTime":"${"%02d".format(8 + index / 6)}:${"%02d".format(index % 6 * 10)}","done":false}"""
            ))
        }
        val plans = ReminderPlanner.plan(config, ReminderSettings.of(15, true, true), "uk", now, false)
        assertEquals(ReminderPlanner.LIMIT, plans.size)
        assertEquals(plans.sortedBy { it.at }, plans)
    }

    @Test
    fun onlyKnownLessonOffsetsAreAccepted() {
        assertEquals(0, ReminderSettings.of(7, false, false).lessonMinutes)
        assertEquals(15, ReminderSettings.of(15, false, false).lessonMinutes)
    }
}

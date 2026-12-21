package com.studentplanner.widget

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.BeforeClass
import org.junit.Test
import java.io.File
import java.time.LocalDate
import java.time.LocalTime

/**
 * What a catalog-style widget says at a given moment. The same moments are
 * checked for the iPhone script in test/widget-themes.test.js.
 */
class CatalogModelTest {

    companion object {
        private lateinit var pack: JsonObject

        @BeforeClass
        @JvmStatic
        fun load() {
            val file = listOf(File("../../shared/widget-themes.json"), File("../shared/widget-themes.json"))
                .firstOrNull { it.isFile } ?: error("shared/widget-themes.json not found")
            pack = ThemeEngine.parsePack(file.readText(Charsets.UTF_8))!!
        }
    }

    // Monday 14 December 2026, holidays from 28 December to 10 January.
    private val monday = LocalDate.of(2026, 12, 14)
    private val config = JsonParser.parseString(
        """{"schedule":{"activeDays":[1,2,3,4,5],
            "slots":[{"start":"08:30","end":"09:15"},{"start":"09:25","end":"10:10"},{"start":"10:30","end":"11:15"}],
            "breaks":[{"start":"10:10","end":"10:30"}],
            "subjects":[{"id":"m","name":"Математика","room":"12"},{"id":"e","name":"Англійська мова"},{"id":"h","name":"Історія"}],
            "timetable":{"1":["m","e","h"],"2":["e","m"],"3":["h"],"4":["m"],"5":["e"]},
            "vacations":[{"from":"2026-12-28","to":"2027-01-10","name":"Зимові канікули"}]}}"""
    ).asJsonObject
    private val inputs = CatalogWidget.Inputs("uk", use12h = false, showRooms = true, showTeachers = false)

    private fun model(date: LocalDate, time: LocalTime, family: String = "medium", view: LocalDate = date) =
        CatalogWidget.model(pack, config, inputs, family, date, time, view)

    @Test
    fun duringALessonTheTimerCountsToItsEnd() {
        val m = model(monday, LocalTime.of(8, 40))
        assertEquals("ЗАРАЗ", m.label)
        assertTrue(m.labelAccent)
        assertEquals("📐", m.icon)
        assertEquals("Математика", m.subject)
        assertEquals("08:30 – 09:15", m.time)
        assertEquals(CatalogWidget.Timer(monday, LocalTime.of(9, 15), "leftTimer"), m.timer)
        assertEquals(listOf("active", "todo", "todo"), m.dots)
        assertEquals("ДАЛІ:", m.cardHeader)
        assertEquals(listOf("Англійська мова", "Історія"), m.cardRows.map { it.title })
        assertEquals("СЬОГОДНІ · 3", m.listHeader)
    }

    @Test
    fun aBreakPointsToTheNextLesson() {
        val m = model(monday, LocalTime.of(10, 15))
        assertEquals("ПЕРЕРВА", m.label)
        assertEquals("Історія", m.subject)
        assertEquals(CatalogWidget.Timer(monday, LocalTime.of(10, 30), "inTimer"), m.timer)
        assertEquals(listOf("done", "done", "active"), m.dots)
        assertTrue(m.cardRows.isEmpty())
        assertEquals("Більше уроків немає", m.cardEmpty)
    }

    @Test
    fun afterTheLessonsTheNextSchoolDayLeads() {
        val m = model(monday, LocalTime.of(15, 0))
        assertEquals("НАСТУПНИЙ УРОК", m.label)
        assertEquals("Англійська мова", m.subject)
        assertNull(m.timer)
        assertEquals("Завтра", m.sub)
        assertEquals(monday.plusDays(1), m.dayDate)
    }

    @Test
    fun holidaysCountTheDaysLeftAndShowTheFirstSchoolDay() {
        val m = model(LocalDate.of(2027, 1, 4), LocalTime.of(12, 0), family = "large")
        assertEquals("Зимові канікули", m.subject)
        assertEquals("🎄", m.icon)
        assertEquals("28.12 – 10.01", m.time)
        assertEquals("ще 7 дн.", m.sub)
        assertEquals(10, m.dots.size)
        assertEquals(LocalDate.of(2027, 1, 11), m.dayDate)
        assertEquals("ПН, 11.01:", m.cardHeader)
    }

    @Test
    fun anotherDayIsAPreviewWithoutTimer() {
        val m = model(monday, LocalTime.of(8, 40), view = monday.plusDays(2))
        assertEquals("СР, 16.12", m.label)
        assertEquals("Історія", m.subject)
        assertNull(m.timer)
        assertEquals("Ср, 16.12", m.sub)
    }

    @Test
    fun theFooterAndBlocksUseThePackTexts() {
        val m = model(monday, LocalTime.of(8, 40), family = "large")
        assertEquals("14.12 · уроків: 3  ·  🔋 80%  ·  ✓ 2", CatalogWidget.footer(pack, "uk", m, 80, 2))
        val lines = CatalogWidget.blockLines(
            pack, config, "uk", false, listOf("timeline", "tasks", "next_day"), listOf("Есе", "Задача", "Ще"), null, m, null
        )
        // Tuesday starts with English at 08:30; the timeline block has no line here.
        assertEquals(listOf("✓ Есе, Задача", "⏭ Вт 08:30 · Англійська мова"), lines)
    }
}

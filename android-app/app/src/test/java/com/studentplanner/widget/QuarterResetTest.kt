package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test
import java.time.LocalDate

class QuarterResetTest {

    private val today = LocalDate.of(2026, 12, 15)

    private fun ids(exams: JsonArray) = exams.map { it.asJsonObject.get("id").asString }

    @Test
    fun `keeps only upcoming exams without a grade`() {
        val exams = JsonParser.parseString(
            """
            [
              {"id": "past", "subject": "Математика", "dateISO": "2026-12-10", "grade": ""},
              {"id": "graded", "subject": "Фізика", "dateISO": "2026-12-20", "grade": "9.0"},
              {"id": "today", "subject": "Хімія", "dateISO": "2026-12-15", "grade": ""},
              {"id": "next", "subject": "Історія", "dateISO": "2027-01-20", "grade": " "},
              {"id": "noDate", "subject": "Біологія"},
              "broken"
            ]
            """
        ).asJsonArray
        assertEquals(listOf("today", "next"), ids(QuarterReset.keptExams(exams, today)))
    }

    @Test
    fun `removes subject grades but keeps links and notes`() {
        val extras = mapOf(
            "s1" to SubjectExtra(url = "https://example.com", notes = "Каб. 12", grades = mutableListOf(8.0, 9.5)),
            "s2" to SubjectExtra()
        )
        val cleared = QuarterReset.withoutGrades(extras)
        assertEquals(setOf("s1", "s2"), cleared.keys)
        assertEquals(SubjectExtra(url = "https://example.com", notes = "Каб. 12"), cleared["s1"])
        assertEquals(listOf(8.0, 9.5), extras["s1"]!!.grades)
    }

    @Test
    fun `has its texts in every language`() {
        for (lang in AppStrings.LANGS) {
            for (key in listOf("newQuarter", "newQuarterConfirm", "newQuarterAction", "newQuarterDone")) {
                val text = AppStrings.t(lang, key)
                assertNotEquals("$lang: $key", key, text)
                if (lang != "uk") assertNotEquals("$lang: $key", AppStrings.t("uk", key), text)
            }
        }
    }
}

package com.studentplanner.widget

import com.google.gson.JsonArray
import java.time.LocalDate

/**
 * A new school term: absences and grades go, subjects and the timetable stay.
 * Exams carry grades too, so those that have passed or have a grade are removed.
 */
object QuarterReset {

    fun keptExams(exams: JsonArray, today: LocalDate): JsonArray {
        val todayIso = today.toString()
        val kept = JsonArray()
        exams.forEach { element ->
            val exam = element.takeIf { it.isJsonObject }?.asJsonObject ?: return@forEach
            val grade = exam.get("grade")?.takeIf { it.isJsonPrimitive }?.asString?.trim().orEmpty()
            val date = exam.get("dateISO")?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
            if (grade.isEmpty() && date >= todayIso) kept.add(exam)
        }
        return kept
    }

    fun withoutGrades(extras: Map<String, SubjectExtra>): MutableMap<String, SubjectExtra> =
        extras.mapValuesTo(mutableMapOf()) { (_, extra) -> extra.copy(grades = mutableListOf()) }
}

package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonObject
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.temporal.ChronoUnit
import java.time.temporal.TemporalAdjusters

/** Holidays from the planner, first and last day included. */
data class Vacation(val from: LocalDate, val to: LocalDate, val name: String) {
    val totalDays: Int get() = (ChronoUnit.DAYS.between(from, to) + 1).toInt()

    fun contains(date: LocalDate): Boolean = !date.isBefore(from) && !date.isAfter(to)

    /** Days of the holidays still ahead, [today] included. */
    fun daysLeft(today: LocalDate): Int =
        (ChronoUnit.DAYS.between(today, to) + 1).toInt().coerceIn(1, totalDays)
}

/**
 * Holidays and the Week 1 / Week 2 rhythm, read from `schedule.vacations` and
 * `schedule.weekAnchor`. The limits match the server and the iPhone script.
 */
object SchoolCalendar {
    const val MAX_VACATIONS = 20
    const val MAX_VACATION_DAYS = 200
    const val MAX_NAME = 40

    /**
     * The Monday that starts a Week 1 when the planner has none of its own. It keeps
     * the odd calendar weeks of 2026 as Week 1; counting calendar weeks instead would
     * give Week 1 twice in a row after a year with 53 of them.
     */
    val DEFAULT_WEEK_ANCHOR: LocalDate = LocalDate.of(2025, 12, 29)

    private val dateRegex = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val firstDate = LocalDate.of(2000, 1, 1)
    private val lastDate = LocalDate.of(2100, 12, 31)

    fun parseDate(value: String?): LocalDate? {
        if (value == null || !dateRegex.matches(value)) return null
        val date = try {
            LocalDate.parse(value)
        } catch (_: Exception) {
            return null
        }
        return date.takeIf { !it.isBefore(firstDate) && !it.isAfter(lastDate) }
    }

    private fun JsonObject.text(key: String): String? =
        get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isString }?.asString

    /** Valid holidays sorted by their first day; broken entries are skipped. */
    fun vacations(schedule: JsonObject?): List<Vacation> {
        val list = schedule?.get("vacations")?.takeIf { it.isJsonArray }?.asJsonArray ?: return emptyList()
        val result = mutableListOf<Vacation>()
        for (element in list) {
            if (result.size >= MAX_VACATIONS) break
            if (!element.isJsonObject) continue
            val item = element.asJsonObject
            val from = parseDate(item.text("from")) ?: continue
            val to = parseDate(item.text("to")) ?: continue
            if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) + 1 > MAX_VACATION_DAYS) continue
            result.add(Vacation(from, to, cleanName(item.text("name"))))
        }
        return result.sortedBy { it.from }
    }

    fun cleanName(value: String?): String =
        value.orEmpty().replace(Regex("\\s+"), " ").trim().take(MAX_NAME)

    fun vacationOn(schedule: JsonObject?, date: LocalDate): Vacation? =
        vacations(schedule).firstOrNull { it.contains(date) }

    fun writeVacations(schedule: JsonObject, list: List<Vacation>) {
        val array = JsonArray()
        list.sortedBy { it.from }.take(MAX_VACATIONS).forEach { vacation ->
            array.add(JsonObject().apply {
                addProperty("from", vacation.from.toString())
                addProperty("to", vacation.to.toString())
                addProperty("name", cleanName(vacation.name))
            })
        }
        schedule.add("vacations", array)
    }

    private fun monday(date: LocalDate): LocalDate = date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))

    fun weekAnchor(schedule: JsonObject?): LocalDate =
        parseDate(schedule?.text("weekAnchor"))?.let(::monday) ?: DEFAULT_WEEK_ANCHOR

    /** 0 in Week 1, 1 in Week 2. */
    fun weekParity(schedule: JsonObject?, date: LocalDate): Int {
        val weeks = Math.floorDiv(ChronoUnit.DAYS.between(weekAnchor(schedule), date), 7L)
        return Math.floorMod(weeks, 2L).toInt()
    }

    /** Makes the week that contains [today] Week [weekNumber] (1 or 2). */
    fun setCurrentWeek(schedule: JsonObject, today: LocalDate, weekNumber: Int) {
        val thisMonday = monday(today)
        val anchor = if (weekNumber == 2) thisMonday.minusWeeks(1) else thisMonday
        schedule.addProperty("weekAnchor", anchor.toString())
    }

    fun emoji(vacation: Vacation): String = when (vacation.from.monthValue) {
        12, 1, 2 -> "🎄"
        in 3..5 -> "🌷"
        in 6..8 -> "☀️"
        else -> "🍂"
    }

    fun title(vacation: Vacation, lang: String?): String =
        "${emoji(vacation)} ${vacation.name.ifBlank { ExtraStrings.t(lang, "vacationDefault") }}"

    fun countdown(vacation: Vacation, today: LocalDate, lang: String?): String {
        val left = vacation.daysLeft(today)
        return if (left <= 1) ExtraStrings.t(lang, "vacationLastDay")
        else ExtraStrings.t(lang, "vacationDaysLeft", CountText.days(lang, left))
    }
}

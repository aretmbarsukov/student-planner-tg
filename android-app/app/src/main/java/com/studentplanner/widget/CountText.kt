package com.studentplanner.widget

import kotlin.math.abs

/**
 * Counts with the right word form: "1 урок, 3 уроки, 5 уроків", "3 години",
 * "3 год 20 хв". Pure Kotlin, covered by CountTextTest.
 */
object CountText {

    /** Ukrainian and Russian: 0 = one (1, 21), 1 = few (2-4, 22-24), 2 = many (0, 5-20, 25-30). */
    fun slavicForm(count: Long): Int {
        val n = abs(count)
        val mod10 = n % 10
        val mod100 = n % 100
        return when {
            mod10 == 1L && mod100 != 11L -> 0
            mod10 in 2L..4L && mod100 !in 12L..14L -> 1
            else -> 2
        }
    }

    private val lessonWords = mapOf(
        "uk" to listOf("урок", "уроки", "уроків"),
        "ru" to listOf("урок", "урока", "уроков"),
        "en" to listOf("lesson", "lessons"),
        "es" to listOf("clase", "clases")
    )

    private val hourWords = mapOf(
        "uk" to listOf("година", "години", "годин"),
        "ru" to listOf("час", "часа", "часов"),
        "en" to listOf("hour", "hours"),
        "es" to listOf("hora", "horas")
    )

    /** Short hour and minute units for "3 год 20 хв". */
    private val shortUnits = mapOf(
        "uk" to ("год" to "хв"),
        "ru" to ("ч" to "мин"),
        "en" to ("h" to "min"),
        "es" to ("h" to "min")
    )

    private fun word(lang: String?, forms: Map<String, List<String>>, count: Long): String {
        val list = forms.getValue(AppStrings.normalize(lang))
        return if (list.size == 3) list[slavicForm(count)] else list[if (abs(count) == 1L) 0 else 1]
    }

    fun lessons(lang: String?, count: Int): String = "$count ${word(lang, lessonWords, count.toLong())}"

    private val dayWords = mapOf(
        "uk" to listOf("день", "дні", "днів"),
        "ru" to listOf("день", "дня", "дней"),
        "en" to listOf("day", "days"),
        "es" to listOf("día", "días")
    )

    /** 1 день, 3 дні, 14 днів. */
    fun days(lang: String?, count: Int): String = "$count ${word(lang, dayWords, count.toLong())}"

    /** 180 → "3 години", 200 → "3 год 20 хв", 45 → "45 хв". Negative values count as 0. */
    fun duration(lang: String?, minutes: Long): String {
        val total = minutes.coerceAtLeast(0L)
        val hours = total / 60
        val rest = total % 60
        val (hourUnit, minuteUnit) = shortUnits.getValue(AppStrings.normalize(lang))
        return when {
            rest == 0L -> "$hours ${word(lang, hourWords, hours)}"
            hours == 0L -> "$rest $minuteUnit"
            else -> "$hours $hourUnit $rest $minuteUnit"
        }
    }

    fun lessonsAndDuration(lang: String?, lessons: Int, minutes: Long): String =
        "${lessons(lang, lessons)} · ${duration(lang, minutes)}"
}

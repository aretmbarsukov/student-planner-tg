package com.studentplanner.widget

import kotlin.math.roundToLong

/**
 * Grading scales the bot and both phones understand: 0-10, 1-12, 1-5 and 0-100.
 * Grades are kept as entered; [convert] moves them in proportion when asked.
 */
object GradeScale {
    val SCALES = listOf(10, 12, 5, 100)
    const val DEFAULT = 10

    fun of(value: Int?): Int = value?.takeIf { it in SCALES } ?: DEFAULT

    /** 1-12 and 1-5 start at one, as in school; the others at zero. */
    fun label(scale: Int): String = if (scale == 12 || scale == 5) "1–$scale" else "0–$scale"

    fun inRange(value: Double, scale: Int): Boolean = value in 0.0..of(scale).toDouble()

    /**
     * What storage keeps: any grade of any scale. Only the current scale counts in
     * averages, so a grade above it after "keep as they are" is ignored, never lost.
     */
    fun storable(value: Double): Boolean = value in 0.0..SCALES.max().toDouble()

    /** In proportion, never above the new maximum, one decimal. */
    fun convert(value: Double, from: Int, to: Int): Double {
        if (from == to) return value
        val scaled = (value * to / from).coerceIn(0.0, to.toDouble())
        return (scaled * 10).roundToLong() / 10.0
    }
}

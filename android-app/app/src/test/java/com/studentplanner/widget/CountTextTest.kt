package com.studentplanner.widget

import org.junit.Assert.assertEquals
import org.junit.Test

class CountTextTest {

    @Test
    fun ukrainianLessonsUseAllThreeForms() {
        assertEquals("1 урок", CountText.lessons("uk", 1))
        assertEquals("4 уроки", CountText.lessons("uk", 4))
        assertEquals("5 уроків", CountText.lessons("uk", 5))
        assertEquals("11 уроків", CountText.lessons("uk", 11))
        assertEquals("12 уроків", CountText.lessons("uk", 12))
        assertEquals("21 урок", CountText.lessons("uk", 21))
        assertEquals("22 уроки", CountText.lessons("uk", 22))
        assertEquals("0 уроків", CountText.lessons("uk", 0))
    }

    @Test
    fun otherLanguages() {
        assertEquals("3 урока", CountText.lessons("ru", 3))
        assertEquals("25 уроков", CountText.lessons("ru", 25))
        assertEquals("1 lesson", CountText.lessons("en", 1))
        assertEquals("6 lessons", CountText.lessons("en", 6))
        assertEquals("1 clase", CountText.lessons("es", 1))
        assertEquals("6 clases", CountText.lessons("es", 6))
        assertEquals("2 уроки", CountText.lessons("xx", 2))
    }

    @Test
    fun wholeHoursGetAWordAndTheRestShortUnits() {
        // The bug this replaces: "4 уроків · 3,0 годин".
        assertEquals("4 уроки · 3 години", CountText.lessonsAndDuration("uk", 4, 180))
        assertEquals("1 година", CountText.duration("uk", 60))
        assertEquals("5 годин", CountText.duration("uk", 300))
        assertEquals("3 год 20 хв", CountText.duration("uk", 200))
        assertEquals("45 хв", CountText.duration("uk", 45))
        assertEquals("2 часа", CountText.duration("ru", 120))
        assertEquals("1 hour", CountText.duration("en", 60))
        assertEquals("2 h 5 min", CountText.duration("en", 125))
        assertEquals("3 horas", CountText.duration("es", 180))
        assertEquals("0 годин", CountText.duration("uk", -30))
    }
}

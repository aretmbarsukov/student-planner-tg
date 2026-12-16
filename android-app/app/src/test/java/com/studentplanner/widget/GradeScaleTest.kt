package com.studentplanner.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class GradeScaleTest {

    @Test
    fun unknownScalesFallBackToTen() {
        assertEquals(12, GradeScale.of(12))
        assertEquals(100, GradeScale.of(100))
        assertEquals(10, GradeScale.of(7))
        assertEquals(10, GradeScale.of(null))
        assertEquals(10, GradeScale.of(-5))
    }

    @Test
    fun labelsAndRanges() {
        assertEquals("0–10", GradeScale.label(10))
        assertEquals("1–12", GradeScale.label(12))
        assertEquals("1–5", GradeScale.label(5))
        assertEquals("0–100", GradeScale.label(100))
        assertTrue(GradeScale.inRange(11.5, 12))
        assertFalse(GradeScale.inRange(11.5, 10))
        assertFalse(GradeScale.inRange(-1.0, 100))
        // Kept in storage whatever the scale, so switching scales never deletes a grade.
        assertTrue(GradeScale.storable(11.0))
        assertTrue(GradeScale.storable(100.0))
        assertFalse(GradeScale.storable(100.5))
        assertFalse(GradeScale.storable(-0.5))
    }

    @Test
    fun conversionIsProportionalAndBounded() {
        assertEquals(7.5, GradeScale.convert(9.0, 12, 10), 0.0)
        assertEquals(85.0, GradeScale.convert(8.5, 10, 100), 0.0)
        assertEquals(12.0, GradeScale.convert(5.0, 5, 12), 0.0)
        assertEquals(10.0, GradeScale.convert(15.0, 12, 10), 0.0)
        assertEquals(7.0, GradeScale.convert(7.0, 10, 10), 0.0)
        assertEquals(3.3, GradeScale.convert(4.0, 12, 10), 0.0)
    }
}

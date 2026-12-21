package com.studentplanner.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The bot's style answer: applied only when it is valid and newer than the phone's own choice. */
class StyleSyncTest {
    private val catalog = setOf("auto_blueprint", "amber_glass")
    private fun parse(text: String?, applied: Long = 0, local: Long = 0) =
        StyleSync.parseAnswer(text, applied, local) { it in catalog }

    private val car = """{"ok":true,"style":{"theme":"auto_blueprint","tweaks":{"bgPreset":"porsche_gt3"}},"updatedAt":2000}"""

    @Test
    fun aNewerStyleIsTaken() {
        val style = parse(car, applied = 1000, local = 1500)
        assertNotNull(style)
        assertEquals("auto_blueprint", style!!.theme)
        assertEquals("porsche_gt3", style.tweaks!!.get("bgPreset").asString)
        assertEquals(2000L, style.updatedAt)
        assertEquals("nord", parse("""{"ok":true,"style":{"theme":"nord"},"updatedAt":5}""")!!.theme)
    }

    @Test
    fun anOlderOrSameStyleLeavesThePhonesChoice() {
        assertNull(parse(car, applied = 2000))
        assertNull(parse(car, local = 2500))
    }

    @Test
    fun brokenAnswersAreIgnored() {
        listOf(
            null, "", "<html>", "[]", """{"ok":false,"style":{"theme":"nord"},"updatedAt":5}""",
            """{"ok":true,"style":null,"updatedAt":0}""",
            """{"ok":true,"style":{"theme":"rocket"},"updatedAt":5}""",
            """{"ok":true,"style":{"theme":"nord"}}""",
            """{"ok":true,"style":{"theme":"nord"},"updatedAt":"soon"}""",
            "{\"ok\":true,\"pad\":\"" + "x".repeat(20000) + "\"}"
        ).forEach { assertNull(it, parse(it, applied = 0)) }
    }

    @Test
    fun onlyRealTokensAreAccepted() {
        assertTrue(StyleSync.isValidToken("Abcdefghijklmnopqrstuv"))
        assertFalse(StyleSync.isValidToken("short"))
        assertFalse(StyleSync.isValidToken("Abcdefghijklmnopqrstu<"))
        assertFalse(StyleSync.isValidToken(null))
    }
}

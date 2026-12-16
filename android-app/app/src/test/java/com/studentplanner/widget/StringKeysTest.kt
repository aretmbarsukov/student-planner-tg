package com.studentplanner.widget

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A key that no dictionary defines is shown as the key itself, e.g. a card titled
 * "ATTENDANCE" in every language. These tests read the app's sources for used keys.
 */
class StringKeysTest {
    private val sources = File("src/main/java/com/studentplanner/widget")

    // AppStrings.t(lang, "key") / ExtraStrings.t(store.language, "key", ...)
    private val call = Regex("\\b(AppStrings|ExtraStrings)\\.t\\(\\s*[^,\"]+?,\\s*\"([A-Za-z0-9_]+)\"")

    @Test
    fun everyKeyUsedInCodeHasAText() {
        assertTrue("Sources not found from ${File("").absolutePath}", sources.isDirectory)
        val used = sources.walk()
            .filter { it.isFile && it.extension == "kt" }
            .flatMap { file -> call.findAll(file.readText()).map { Triple(it.groupValues[1], it.groupValues[2], file.name) } }
            .toList()
        assertTrue("Only ${used.size} keys found: the pattern no longer matches the code", used.size > 100)

        val missing = used
            .filter { (owner, key, _) ->
                val text = if (owner == "ExtraStrings") ExtraStrings.t("uk", key) else AppStrings.t("uk", key)
                text == key
            }
            .map { (_, key, file) -> "$key ($file)" }
            .distinct()
        assertEquals(emptyList<String>(), missing)
    }

    @Test
    fun extraStringsHaveTheSameKeysInEveryLanguage() {
        val ukKeys = ExtraStrings.dictionaries.getValue("uk").keys
        AppStrings.LANGS.forEach { lang ->
            assertEquals("ExtraStrings $lang", ukKeys, ExtraStrings.dictionaries.getValue(lang).keys)
        }
    }
}

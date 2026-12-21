package com.studentplanner.widget

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ImportFlowTest {

    @Test
    fun onlyOurServerOrTheDevServerIsTrusted() {
        assertTrue(ImportFlow.isTrustedOrigin("https://student-planner-tg.onrender.com", ""))
        assertTrue(ImportFlow.isTrustedOrigin("https://Student-Planner-TG.onrender.com/", ""))
        assertFalse(ImportFlow.isTrustedOrigin("https://student-planner-tg.onrender.com.evil.example", ""))
        assertFalse(ImportFlow.isTrustedOrigin("https://evil.example", ""))
        assertTrue(ImportFlow.isTrustedOrigin("https://my-fork.example", "https://my-fork.example/"))
        assertFalse(ImportFlow.isTrustedOrigin("", ""))
    }

    @Test
    fun hostIsShownWithoutPathOrQuery() {
        assertEquals("evil.example", ImportFlow.hostOf("https://evil.example/path?x=1"))
        assertEquals("", ImportFlow.hostOf("not a url"))
    }

    @Test
    fun summaryCountsSubjectsAndLessons() {
        val config = JsonParser.parseString(
            """{"profile":{"group":"10-A"},"schedule":{"subjects":[{"id":"a"},{"id":"b"}],
                "timetable":{"1":["a",null,"b"],"2":["a"]}}}"""
        ).asJsonObject
        assertEquals("10-A · subjects: 2 · lessons a week: 3", ImportFlow.summary(config, "en"))
    }

    @Test
    fun everyLanguageHasEveryText() {
        val keys = listOf(
            "importTitle", "importNewTitle", "importBody", "importFrom", "importForeign",
            "importDownloadTitle", "importDownloadBody", "importDownload", "importReplace",
            "importApply", "importCancel", "importUndo", "importDone", "importUndone",
            "importLoading", "importLoadFailed", "importFileFailed", "importReadFailed",
            "importSubjects", "importLessons"
        )
        for (lang in listOf("uk", "ru", "en", "es")) {
            for (key in keys) {
                val text = ImportFlow.t(lang, key)
                assertFalse("$lang/$key", text == key)
            }
        }
        assertTrue(ImportFlow.t("uk", "importTitle") != ImportFlow.t("en", "importTitle"))
    }
}

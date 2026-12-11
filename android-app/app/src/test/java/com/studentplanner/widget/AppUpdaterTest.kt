package com.studentplanner.widget

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdaterTest {

    private val repoUrl = "https://github.com/aretmbarsukov/student-planner-tg"
    private val apkUrl = "$repoUrl/releases/download/v1.2.0/StudentPlanner.apk"
    private val sha = "a1".repeat(32)

    private fun release(
        tag: String = "\"v1.2.0\"",
        assets: String = """[{"name":"StudentPlanner.apk","size":5475087,"digest":"sha256:$sha","browser_download_url":"$apkUrl"}]"""
    ) = """{"tag_name":$tag,"body":"Notes","assets":$assets}"""

    // ---- Versions ---------------------------------------------------------

    @Test
    fun equalVersionsIgnorePrefixAndMissingSegments() {
        assertEquals(0, UpdateRules.compareVersions("1.2.0", "1.2.0"))
        assertEquals(0, UpdateRules.compareVersions("v1.2.0", "1.2.0"))
        assertEquals(0, UpdateRules.compareVersions("V1.2", "1.2.0"))
        assertEquals(0, UpdateRules.compareVersions("1", "1.0.0.0"))
    }

    @Test
    fun segmentsCompareAsNumbers() {
        assertTrue(UpdateRules.compareVersions("1.10.0", "1.9.9") > 0)
        assertTrue(UpdateRules.compareVersions("1.2.1", "1.2") > 0)
        assertTrue(UpdateRules.compareVersions("2", "1.99.99") > 0)
        assertTrue(UpdateRules.compareVersions("1.1.1", "v1.2.0") < 0)
        assertTrue(UpdateRules.compareVersions("1.2", "1.2.0.1") < 0)
    }

    @Test
    fun suffixesAreIgnored() {
        assertEquals(0, UpdateRules.compareVersions("1.2.0-beta", "1.2.0"))
        assertEquals(0, UpdateRules.compareVersions("v1.2.0+45", "1.2.0"))
        assertTrue(UpdateRules.isNewer("v1.3.0-rc.1", "1.2.0"))
    }

    @Test
    fun tagsWithoutVersionAreNeverNewer() {
        listOf("latest-apk", "", "v", "nightly-2.0", "-1.0", "99999999999999999999", null).forEach {
            assertFalse("tag $it", UpdateRules.isNewer(it, "1.1.1"))
        }
    }

    // ---- URLs -------------------------------------------------------------

    @Test
    fun acceptsOnlyTheRepositoryAndGithubObjectStorage() {
        assertTrue(UpdateRules.isAllowedApkUrl(apkUrl))
        assertTrue(UpdateRules.isAllowedApkUrl("https://objects.githubusercontent.com/file/1?token=x"))
    }

    @Test
    fun rejectsUntrustedUrls() {
        listOf(
            null,
            "",
            "not a url",
            "http://github.com/aretmbarsukov/student-planner-tg/releases/download/v1/a.apk",
            "http://objects.githubusercontent.com/a.apk",
            "ftp://github.com/aretmbarsukov/student-planner-tg/a.apk",
            "file:///data/a.apk",
            "https://evil.com/a.apk",
            "https://evil.com/aretmbarsukov/student-planner-tg/a.apk",
            "https://github.com.evil.com/aretmbarsukov/student-planner-tg/a.apk",
            "https://evilgithub.com/aretmbarsukov/student-planner-tg/a.apk",
            "https://raw.github.com/aretmbarsukov/student-planner-tg/a.apk",
            "https://objects.githubusercontent.com.evil.com/a.apk",
            "https://raw.githubusercontent.com/aretmbarsukov/student-planner-tg/main/a.apk",
            "https://github.com/someone/student-planner-tg/releases/download/v1/a.apk",
            "https://github.com/aretmbarsukov/student-planner-tg-fake/a.apk",
            "https://github.com/aretmbarsukov/other/a.apk",
            "https://github.com@evil.com/aretmbarsukov/student-planner-tg/a.apk",
            "https://user:pass@github.com/aretmbarsukov/student-planner-tg/a.apk",
            "https://github.com:8443/aretmbarsukov/student-planner-tg/a.apk",
            "$repoUrl/../../someone/repo/a.apk",
            "$repoUrl/%2e%2E/%2e%2e/someone/repo/a.apk",
            "https://github.com\\@evil.com/aretmbarsukov/student-planner-tg/a.apk"
        ).forEach {
            assertFalse("accepted as APK: $it", UpdateRules.isAllowedApkUrl(it))
            assertFalse("accepted as redirect: $it", UpdateRules.isAllowedRedirect(it))
        }
    }

    @Test
    fun releaseAssetsHostIsAllowedOnlyAsRedirect() {
        val url = "https://release-assets.githubusercontent.com/github-production-release-asset/1/2?sig=a%2Bb"
        assertFalse(UpdateRules.isAllowedApkUrl(url))
        assertTrue(UpdateRules.isAllowedRedirect(url))
        assertTrue(UpdateRules.isAllowedRedirect(apkUrl))
        assertFalse(UpdateRules.isAllowedRedirect(url.replace("https:", "http:")))
        assertFalse(UpdateRules.isAllowedRedirect("https://release-assets.githubusercontent.com.evil.com/1"))
    }

    // ---- Release JSON -----------------------------------------------------

    @Test
    fun parsesRelease() {
        val parsed = UpdateRules.parseRelease(release())!!
        assertEquals("v1.2.0", parsed.version)
        assertEquals("Notes", parsed.notes)
        assertEquals(ApkAsset(apkUrl, 5475087L, sha), parsed.apk)
    }

    @Test
    fun emptyOrMalformedJsonIsNull() {
        listOf(
            null, "", "   ", "null", "[]", "\"text\"", "42", "{", "{\"tag_name\":", "<html></html>", "{}",
            """{"message":"Not Found"}""", release(tag = "null"), release(tag = "\"\""), release(tag = "{}"), release(tag = "[]")
        ).forEach { assertNull("parsed: $it", UpdateRules.parseRelease(it)) }
    }

    @Test
    fun releaseWithoutUsableApkHasNoAsset() {
        val noAssets = """{"tag_name":"v9.0.0"}"""
        assertNotNull(UpdateRules.parseRelease(noAssets))
        listOf(
            noAssets,
            release(assets = "null"),
            release(assets = "{}"),
            release(assets = "[]"),
            release(assets = "[null, 1, \"x\", {}]"),
            release(assets = """[{"name":"notes.txt","browser_download_url":"$repoUrl/notes.txt"}]"""),
            release(assets = """[{"name":"a.apk"}]"""),
            release(assets = """[{"name":"a.apk","browser_download_url":null}]"""),
            release(assets = """[{"name":"a.apk","browser_download_url":"https://evil.com/a.apk"}]"""),
            release(assets = """[{"name":"a.apk","browser_download_url":"${apkUrl.replace("https", "http")}"}]""")
        ).forEach { assertNull("asset from: $it", UpdateRules.parseRelease(it)!!.apk) }
    }

    @Test
    fun picksTheApkAmongOtherAssetsAndIgnoresBadMetadata() {
        val json = release(
            assets = """[{"name":"mapping.txt","browser_download_url":"$repoUrl/m.txt"},
                {"name":"App.APK","size":"many","digest":"md5:1","browser_download_url":"$apkUrl"}]"""
        )
        assertEquals(ApkAsset(apkUrl, 0L, null), UpdateRules.parseRelease(json)!!.apk)
    }

    @Test
    fun notesAreShortPlainText() {
        assertEquals("What's new\n• Bold fix", UpdateRules.notes("## What's new\r\n\r\n- **Bold** `fix`\r\n"))
        assertEquals("", UpdateRules.notes(null))
        assertTrue(UpdateRules.notes("a".repeat(5000)).length <= 601)
        val many = UpdateRules.notes((1..50).joinToString("\n") { "line $it" })
        assertEquals(13, many.lines().size)
        assertTrue(many.endsWith("…"))
    }

    // ---- Schedule, file, progress -----------------------------------------

    @Test
    fun silentCheckRunsAtMostEveryTwelveHours() {
        val now = 1_800_000_000_000L
        val interval = UpdateRules.CHECK_INTERVAL_MS
        assertTrue(UpdateRules.isCheckDue(now, 0L))
        assertFalse(UpdateRules.isCheckDue(now, now))
        assertFalse(UpdateRules.isCheckDue(now, now - interval + 1))
        assertTrue(UpdateRules.isCheckDue(now, now - interval))
        assertTrue("clock moved back", UpdateRules.isCheckDue(now, now + 1))
    }

    @Test
    fun apkMustStartWithZipSignature() {
        assertTrue(UpdateRules.hasApkSignature(byteArrayOf(0x50, 0x4B, 3, 4)))
        assertFalse(UpdateRules.hasApkSignature(byteArrayOf()))
        assertFalse(UpdateRules.hasApkSignature(byteArrayOf(0x50)))
        assertFalse(UpdateRules.hasApkSignature("<html>".toByteArray()))
    }

    @Test
    fun progressStaysBetweenZeroAndHundred() {
        assertEquals(0, UpdateRules.percent(0, 200))
        assertEquals(50, UpdateRules.percent(100, 200))
        assertEquals(100, UpdateRules.percent(300, 200))
        assertNull(UpdateRules.percent(10, 0))
        assertNull(UpdateRules.percent(10, -1))
    }

    // ---- Settings kept across updates -------------------------------------

    @Test
    fun settingsWithUnexpectedTypesFallBackToDefaults() {
        val json = JsonParser.parseString("""{"ok":7,"text":"7","bad":"many","flag":true,"obj":{}}""").asJsonObject
        assertEquals(7, json.intOrNull("ok"))
        assertEquals(7, json.intOrNull("text"))
        listOf("bad", "flag", "obj", "missing").forEach {
            assertNull(it, json.intOrNull(it))
            assertNull(it, json.doubleOrNull(it))
        }
        assertEquals(3, typedPref(3) { throw ClassCastException() })
        assertEquals(5, typedPref(3) { 5 })
    }

    @Test
    fun updateStringsExistInEveryLanguage() {
        val keys = listOf(
            "updCheck", "updChecking", "updUpToDate", "updAvailable", "updNoNotes", "updAction", "updDownloading",
            "updDownloadingPercent", "updReady", "updInstall", "updRetry", "updErrTitle", "updErrCheck",
            "updErrDownload", "updErrInvalid", "updErrInstall", "updPermTitle", "updPermText", "updPermOpen"
        )
        keys.forEach { key ->
            val texts = AppStrings.LANGS.map { AppStrings.t(it, key) }
            // A missing translation would fall back to the Ukrainian text or to the key itself.
            assertEquals(key, AppStrings.LANGS.size, texts.toSet().size)
            assertFalse(key, key in texts)
        }
        AppStrings.LANGS.forEach { lang ->
            assertTrue(AppStrings.t(lang, "updDownloadingPercent", 42).endsWith("42%"))
            assertTrue(AppStrings.t(lang, "updAvailable", "1.2.0").contains("1.2.0"))
        }
    }
}

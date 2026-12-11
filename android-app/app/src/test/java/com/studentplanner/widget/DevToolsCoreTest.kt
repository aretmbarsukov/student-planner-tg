package com.studentplanner.widget

import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.ZoneOffset

class DevToolsCoreTest {

    private val fakeBotToken = "123456789:AAFakeTokenForTestsOnly_abcdefghijkl"
    private val fakeHash = "a".repeat(64)

    // ---- Redaction ----------------------------------------------------------

    @Test
    fun textMasksTokensHashesAndPresetIds() {
        val out = DevRedact.text(
            "token $fakeBotToken /api/preset/AbC123_x?hash=$fakeHash initData=user%3D1 Bearer abcdefghijklmnop123"
        )
        listOf(fakeBotToken, fakeHash, "AbC123_x", "user%3D1", "abcdefghijklmnop123").forEach {
            assertFalse("leaks $it in $out", out.contains(it))
        }
        assertTrue(out.contains("/api/preset/…"))
    }

    @Test
    fun jsonDropsSecretsAndMasksPersonalData() {
        val input = JsonParser.parseString(
            """{"botToken":"$fakeBotToken","profile":{"name":"Olena","birthday":"2008-01-02","group":"10-A"},
               "subjects":[{"teacher":"Ivanenko","room":"204","color":"#FFFFFF"}],"presetId":"abc","count":3}"""
        )
        val out = DevRedact.json(input).asJsonObject
        assertEquals(DevRedact.REDACTED, out.get("botToken").asString)
        assertEquals(DevRedact.REDACTED, out.get("presetId").asString)
        val profile = out.getAsJsonObject("profile")
        assertEquals(DevRedact.PERSONAL, profile.get("name").asString)
        assertEquals(DevRedact.PERSONAL, profile.get("birthday").asString)
        assertEquals(DevRedact.PERSONAL, profile.get("group").asString)
        val subject = out.getAsJsonArray("subjects")[0].asJsonObject
        assertEquals(DevRedact.PERSONAL, subject.get("teacher").asString)
        assertEquals("#FFFFFF", subject.get("color").asString)
        assertEquals(3, out.get("count").asInt)
    }

    @Test
    fun urlKeepsPathMasksQueryAndPresetId() {
        assertEquals("https://app.example/health", DevRedact.url("https://app.example/health"))
        assertEquals("https://app.example/api/preset/…", DevRedact.url("https://app.example/api/preset/SecretId42"))
        assertEquals("http://10.0.2.2:3000/x?userId=…", DevRedact.url("http://10.0.2.2:3000/x?userId=42#frag"))
    }

    @Test
    fun originDropsPathAndQuery() {
        assertEquals("https://app.example", DevRedact.origin("https://app.example/api/preset/abc?x=1"))
        assertEquals("", DevRedact.origin("not a url"))
    }

    @Test
    fun previewHidesSecretAndPersonalKeys() {
        assertEquals(DevRedact.REDACTED, DevRedact.preview("dev_server_origin", "https://x"))
        assertEquals(DevRedact.PERSONAL, DevRedact.preview("birthday", "2008-01-02"))
        val json = DevRedact.preview("config_json", """{"profile":{"name":"Olena"},"theme":"aurora"}""")
        assertFalse(json.contains("Olena"))
        assertTrue(json.contains("aurora"))
        assertTrue(DevRedact.preview("long", "x".repeat(2000), limit = 10).endsWith("…"))
    }

    // ---- Event log -----------------------------------------------------------

    @Test
    fun bufferIsBoundedAndNotifies() {
        val log = DevLogBuffer(limit = 3, clock = { 0L })
        var notified = 0
        val unsubscribe = log.subscribe { notified++ }
        repeat(5) { log.add(DevLevel.INFO, DevKind.EVENT, "m$it") }
        assertEquals(listOf("m2", "m3", "m4"), log.list().map { it.message })
        assertEquals(5, notified)
        unsubscribe()
        log.add(DevLevel.INFO, DevKind.EVENT, "after")
        assertEquals(5, notified)
    }

    @Test
    fun loggingFromAListenerDoesNotRecurse() {
        val log = DevLogBuffer()
        log.subscribe { log.add(DevLevel.ERROR, DevKind.ERROR, "from listener") }
        log.add(DevLevel.INFO, DevKind.EVENT, "first")
        assertEquals(1, log.size)
        // The guard is released afterwards, so normal logging keeps working.
        log.add(DevLevel.INFO, DevKind.EVENT, "second")
        assertEquals(2, log.size)
    }

    @Test
    fun throwingListenerDoesNotBreakLogging() {
        val log = DevLogBuffer()
        log.subscribe { throw IllegalStateException("boom") }
        log.add(DevLevel.INFO, DevKind.EVENT, "ok")
        assertEquals(1, log.size)
    }

    @Test
    fun messagesAreRedactedAndTruncated() {
        val log = DevLogBuffer()
        log.add(DevLevel.ERROR, DevKind.NET, "GET /api/preset/Secret1 $fakeBotToken " + "x".repeat(2000))
        val message = log.list().single().message
        assertFalse(message.contains("Secret1"))
        assertFalse(message.contains(fakeBotToken))
        assertEquals(DevLogBuffer.MESSAGE_LIMIT, message.length)
    }

    @Test
    fun filterAndFormat() {
        val entries = listOf(
            DevLogEntry(1, 0, DevLevel.INFO, DevKind.NET, "GET /health → 200"),
            DevLogEntry(2, 0, DevLevel.ERROR, DevKind.CRASH, "Boom"),
            DevLogEntry(3, 0, DevLevel.WARN, DevKind.NET, "GET /api → 429")
        )
        assertEquals(2, DevLogBuffer.filter(entries, "errors", "").size)
        assertEquals(2, DevLogBuffer.filter(entries, "net", "").size)
        assertEquals(1, DevLogBuffer.filter(entries, "all", "boom").size)
        assertEquals(1, DevLogBuffer.filter(entries, "net", "429").size)
        assertEquals("00:00:00.000 ERROR [crash] Boom", DevLogBuffer.format(entries.subList(1, 2), ZoneOffset.UTC))
    }

    // ---- Flags ---------------------------------------------------------------

    @Test
    fun flagsRoundTripAndBadge() {
        val flags = DevFlags(grid = true, slowNet = true)
        assertEquals(flags, DevFlags.fromJson(flags.toJson()))
        assertEquals("🧪 DEV · grid · slow net", flags.badge())
        assertNull(DevFlags().badge())
        assertFalse(DevFlags().anyOn)
    }

    @Test
    fun corruptFlagsFallBackToDefaults() {
        assertEquals(DevFlags(), DevFlags.fromJson("{oops"))
        assertEquals(DevFlags(), DevFlags.fromJson(null))
        assertEquals(DevFlags(), DevFlags.fromJson("""{"grid":"yes"}"""))
    }

    // ---- Snapshot ------------------------------------------------------------

    @Test
    fun snapshotRoundTripsAllTypes() {
        val values = mapOf(
            "s" to "text", "b" to true, "i" to 7, "l" to 9_000_000_000L, "f" to 1.5f, "set" to setOf("a", "b")
        )
        assertEquals(values, DevSnapshot.decode(DevSnapshot.encode(values)))
    }

    @Test
    fun corruptSnapshotIsRejected() {
        assertNull(DevSnapshot.decode(null))
        assertNull(DevSnapshot.decode("{bad"))
        assertNull(DevSnapshot.decode("""{"k":{"t":"zz","v":1}}"""))
    }

    // ---- Report --------------------------------------------------------------

    @Test
    fun reportHasCountsButNoSecretsOrPersonalData() {
        val config = JsonParser.parseString(
            """{"schemaVersion":3,"profile":{"name":"Olena","group":"10-A"},
               "schedule":{"activeDays":[1,2,3],"slots":[{},{}],"subjects":[{"name":"Math","teacher":"Ivanenko"}]},
               "exams":[{}]}"""
        ).asJsonObject
        val log = DevLogBuffer()
        log.add(DevLevel.ERROR, DevKind.NET, "GET https://app.example/api/preset/SecretId → 404")
        val text = DevReport.build(
            generatedAt = "2026-12-11T00:00:00Z",
            build = mapOf("versionName" to "1.1.1"),
            device = mapOf("model" to "Pixel"),
            backend = "https://app.example/api/preset/SecretId?x=1",
            flags = DevFlags(grid = true),
            appearance = mapOf("accent" to "telegram"),
            prefs = mapOf("student_planner" to mapOf("config_json" to 120, "token_cache" to 10)),
            schedule = DevReport.summarizeConfig(config, tasks = 4),
            mockActive = true,
            lastCrash = "IllegalStateException: $fakeBotToken",
            logs = log.list()
        )
        listOf("Olena", "10-A", "Math", "Ivanenko", "SecretId", fakeBotToken).forEach {
            assertFalse("report leaks $it", text.contains(it))
        }
        val json = JsonParser.parseString(text).asJsonObject
        assertEquals("https://app.example", json.get("backend").asString)
        val schedule = json.getAsJsonObject("schedule")
        assertEquals(3, schedule.get("activeDays").asInt)
        assertEquals(1, schedule.get("subjects").asInt)
        assertEquals(4, schedule.get("tasks").asInt)
        assertTrue(schedule.get("hasProfileName").asBoolean)
        assertTrue(json.getAsJsonObject("flags").get("grid").asBoolean)
        assertEquals(DevRedact.REDACTED, json.getAsJsonObject("prefs").getAsJsonObject("student_planner").get("token_cache").asString)
        assertEquals(1, json.getAsJsonArray("logs").size())
    }
}

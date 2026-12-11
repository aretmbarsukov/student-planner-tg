package com.studentplanner.widget

import com.google.gson.GsonBuilder
import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.JsonPrimitive
import java.net.URI
import java.util.concurrent.CopyOnWriteArraySet

/*
 * Pure (Android-free) logic of the developer tools: redaction, the in-memory event
 * log, feature flags, prefs snapshots and the diagnostic report. Kept free of
 * android.* so it runs in plain JVM unit tests. Android glue lives in DevTools.kt.
 */

/** Masks secrets and personal data before anything is shown, copied or shared. */
object DevRedact {
    const val REDACTED = "[redacted]"
    const val PERSONAL = "[personal]"

    private val SECRET_KEY = Regex(
        "token|secret|passw|hash|signature|^auth|cookie|api_?key|authorization|private|credential|preset|server|origin|init_?data",
        RegexOption.IGNORE_CASE
    )
    private val PERSONAL_KEY = Regex(
        "^(name|first_?name|last_?name|username|birthday|group|teacher|room|default_?room|note|notes|grades?|" +
            "grade_?entries|text|title|topic|message|custom_?text|email|phone|photo\\w*|background_?image_?uri)$",
        RegexOption.IGNORE_CASE
    )

    private val TEXT_RULES = listOf(
        Regex("\\b\\d{5,}:[A-Za-z0-9_-]{20,}\\b") to REDACTED,                                   // bot token
        Regex("(tgWebAppData|initData|init_data)=[^&#\\s\"']*", RegexOption.IGNORE_CASE) to "$1=$REDACTED",
        Regex("\\b(hash|signature|token|secret|password|api_?key|auth_date|query_id|id)=[^&#\\s\"']*", RegexOption.IGNORE_CASE) to "$1=$REDACTED",
        Regex("(bearer|token)\\s+[A-Za-z0-9._~+/=-]{12,}", RegexOption.IGNORE_CASE) to "$1 $REDACTED",
        Regex("/api/preset/[A-Za-z0-9_-]+") to "/api/preset/…",                                   // share links are bearer secrets
        Regex("\\b[a-fA-F0-9]{48,}\\b") to REDACTED
    )

    fun isSecretKey(key: String): Boolean = SECRET_KEY.containsMatchIn(key)

    fun isPersonalKey(key: String): Boolean = PERSONAL_KEY.matches(key)

    fun text(value: String?): String {
        var out = value.orEmpty()
        for ((pattern, replacement) in TEXT_RULES) out = pattern.replace(out, replacement)
        return out
    }

    /** Deep copy: secret keys replaced, personal keys masked, strings passed through [text]. */
    fun json(element: JsonElement?, depth: Int = 0): JsonElement {
        if (element == null || element.isJsonNull) return JsonNull.INSTANCE
        if (depth > 8) return JsonPrimitive("[depth]")
        return when {
            element.isJsonPrimitive -> {
                val primitive = element.asJsonPrimitive
                if (primitive.isString) JsonPrimitive(text(primitive.asString)) else primitive
            }
            element.isJsonArray -> JsonArray().also { out ->
                element.asJsonArray.take(200).forEach { out.add(json(it, depth + 1)) }
            }
            else -> JsonObject().also { out ->
                for ((key, value) in element.asJsonObject.entrySet()) {
                    out.add(key, when {
                        isSecretKey(key) -> JsonPrimitive(REDACTED)
                        isPersonalKey(key) -> if (value.isJsonNull) value else JsonPrimitive(PERSONAL)
                        else -> json(value, depth + 1)
                    })
                }
            }
        }
    }

    /** Value preview for the prefs inspector: JSON is redacted structurally, other text by pattern. */
    fun preview(key: String, value: Any?, limit: Int = 600): String {
        if (isSecretKey(key)) return REDACTED
        if (isPersonalKey(key)) return PERSONAL
        val raw = when (value) {
            null -> "null"
            is Set<*> -> value.joinToString(prefix = "[", postfix = "]")
            else -> value.toString()
        }
        val pretty = try {
            val parsed = JsonParser.parseString(raw)
            if (parsed.isJsonObject || parsed.isJsonArray) PRETTY.toJson(json(parsed)) else text(raw)
        } catch (_: Exception) {
            text(raw)
        }
        return if (pretty.length > limit) pretty.take(limit) + "…" else pretty
    }

    /** Scheme, host and path only; preset ids and query values masked, fragment dropped. */
    fun url(raw: String?): String {
        val input = raw.orEmpty()
        return try {
            val uri = URI(input)
            val port = if (uri.port > 0) ":${uri.port}" else ""
            val origin = if (uri.scheme != null && uri.host != null) "${uri.scheme}://${uri.host}$port" else ""
            val query = uri.rawQuery?.split('&')?.filter { it.isNotEmpty() }
                ?.joinToString("&", prefix = "?") { it.substringBefore('=') + "=…" }.orEmpty()
            text(origin + (uri.rawPath ?: "") + query).take(200)
        } catch (_: Exception) {
            text(input.substringBefore('#').substringBefore('?')).take(200)
        }
    }

    /** "https://host[:port]" or "" — the only form a server address may take in a report. */
    fun origin(raw: String?): String = try {
        val uri = URI(raw.orEmpty())
        if (uri.scheme != null && uri.host != null) {
            "${uri.scheme}://${uri.host}" + if (uri.port > 0) ":${uri.port}" else ""
        } else ""
    } catch (_: Exception) {
        ""
    }

    private val PRETTY = GsonBuilder().setPrettyPrinting().disableHtmlEscaping().create()
}

enum class DevLevel { INFO, WARN, ERROR }
enum class DevKind { NET, ERROR, CRASH, EVENT }

data class DevLogEntry(
    val id: Long,
    val ts: Long,
    val level: DevLevel,
    val kind: DevKind,
    val message: String
)

/**
 * Bounded, thread-safe, in-memory event log. A per-thread `isLogging` guard drops
 * entries produced while an entry is being added (for example, a listener or a
 * logging call inside the logger), so the log can never recurse into itself.
 */
class DevLogBuffer(
    private val limit: Int = LIMIT,
    private val clock: () -> Long = System::currentTimeMillis
) {
    private val lock = Any()
    private val entries = ArrayDeque<DevLogEntry>()
    private var seq = 0L
    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private val isLogging = ThreadLocal.withInitial { false }

    fun add(level: DevLevel, kind: DevKind, message: String?) {
        if (isLogging.get() == true) return
        isLogging.set(true)
        try {
            synchronized(lock) {
                seq += 1
                entries.addLast(DevLogEntry(seq, clock(), level, kind, DevRedact.text(message).take(MESSAGE_LIMIT)))
                while (entries.size > limit) entries.removeFirst()
            }
            for (listener in listeners) {
                try {
                    listener()
                } catch (_: Throwable) {
                    // A broken listener must never break logging.
                }
            }
        } catch (_: Throwable) {
            // Logging must never crash the app.
        } finally {
            isLogging.set(false)
        }
    }

    fun list(): List<DevLogEntry> = synchronized(lock) { entries.toList() }

    val size: Int get() = synchronized(lock) { entries.size }

    fun clear() {
        synchronized(lock) { entries.clear() }
        listeners.forEach { runCatching { it() } }
    }

    /** Returns an unsubscribe function. */
    fun subscribe(listener: () -> Unit): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    companion object {
        const val LIMIT = 300
        const val MESSAGE_LIMIT = 500
        val FILTERS = listOf("all", "errors", "net")

        fun filter(entries: List<DevLogEntry>, filter: String, text: String): List<DevLogEntry> {
            val needle = text.trim().lowercase()
            return entries.filter { entry ->
                when (filter) {
                    "errors" -> entry.level != DevLevel.INFO
                    "net" -> entry.kind == DevKind.NET
                    else -> true
                } && (needle.isEmpty() || entry.message.lowercase().contains(needle) ||
                    entry.kind.name.lowercase().contains(needle))
            }
        }

        fun format(entries: List<DevLogEntry>, zone: java.time.ZoneId = java.time.ZoneId.systemDefault()): String {
            val formatter = java.time.format.DateTimeFormatter.ofPattern("HH:mm:ss.SSS").withZone(zone)
            return entries.joinToString("\n") { entry ->
                "${formatter.format(java.time.Instant.ofEpochMilli(entry.ts))} " +
                    "${entry.level.name.padEnd(5)} [${entry.kind.name.lowercase()}] ${entry.message}"
            }
        }
    }
}

/** Experimental UI flags. While any is on, every screen shows a reminder badge. */
data class DevFlags(
    val grid: Boolean = false,
    val outlines: Boolean = false,
    val slowNet: Boolean = false
) {
    fun active(): List<String> = buildList {
        if (grid) add("grid")
        if (outlines) add("outlines")
        if (slowNet) add("slow net")
    }

    val anyOn: Boolean get() = grid || outlines || slowNet

    /** Badge text, or null when nothing is on. */
    fun badge(): String? = active().takeIf { it.isNotEmpty() }?.joinToString(" · ", prefix = "🧪 DEV · ")

    fun toJson(): String = JsonObject().apply {
        addProperty("grid", grid)
        addProperty("outlines", outlines)
        addProperty("slowNet", slowNet)
    }.toString()

    companion object {
        const val SLOW_NET_MS = 1500L
        val KEYS = listOf("grid", "outlines", "slowNet")

        fun fromJson(raw: String?): DevFlags = try {
            val obj = JsonParser.parseString(raw ?: "").asJsonObject
            fun flag(key: String) = obj.get(key)?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean ?: false
            DevFlags(grid = flag("grid"), outlines = flag("outlines"), slowNet = flag("slowNet"))
        } catch (_: Exception) {
            DevFlags()
        }
    }
}

/** Typed (de)serialization of a SharedPreferences map, used to restore data after mock mode. */
object DevSnapshot {
    fun encode(values: Map<String, *>): String {
        val out = JsonObject()
        for ((key, value) in values) {
            val entry = JsonObject()
            when (value) {
                is String -> { entry.addProperty("t", "s"); entry.addProperty("v", value) }
                is Boolean -> { entry.addProperty("t", "b"); entry.addProperty("v", value) }
                is Int -> { entry.addProperty("t", "i"); entry.addProperty("v", value) }
                is Long -> { entry.addProperty("t", "l"); entry.addProperty("v", value) }
                is Float -> { entry.addProperty("t", "f"); entry.addProperty("v", value) }
                is Set<*> -> {
                    entry.addProperty("t", "ss")
                    entry.add("v", JsonArray().also { array -> value.forEach { array.add(it?.toString()) } })
                }
                else -> continue
            }
            out.add(key, entry)
        }
        return out.toString()
    }

    /** Null when the snapshot is missing or corrupt, so a bad snapshot never wipes data. */
    fun decode(raw: String?): Map<String, Any>? = if (raw == null) null else try {
        val obj = JsonParser.parseString(raw).asJsonObject
        obj.entrySet().associate { (key, element) ->
            val entry = element.asJsonObject
            val v = entry.get("v")
            key to when (entry.get("t").asString) {
                "s" -> v.asString
                "b" -> v.asBoolean
                "i" -> v.asInt
                "l" -> v.asLong
                "f" -> v.asFloat
                "ss" -> v.asJsonArray.map { it.asString }.toSet()
                else -> throw IllegalArgumentException("type")
            }
        }
    } catch (_: Exception) {
        null
    }
}

/** Builds the diagnostic report; everything passes through [DevRedact] at the end. */
object DevReport {
    private val GSON = GsonBuilder().setPrettyPrinting().disableHtmlEscaping().serializeNulls().create()

    /** Counts only: never subject names, teachers, rooms or task titles. */
    fun summarizeConfig(config: JsonObject?, tasks: Int): JsonObject = JsonObject().apply {
        val schedule = config?.get("schedule")?.takeIf { it.isJsonObject }?.asJsonObject
        addProperty("configured", config != null)
        addProperty("schemaVersion", config?.get("schemaVersion")?.takeIf { it.isJsonPrimitive }?.asString)
        addProperty("activeDays", schedule?.get("activeDays")?.takeIf { it.isJsonArray }?.asJsonArray?.size() ?: 0)
        addProperty("slots", schedule?.get("slots")?.takeIf { it.isJsonArray }?.asJsonArray?.size() ?: 0)
        addProperty("subjects", schedule?.get("subjects")?.takeIf { it.isJsonArray }?.asJsonArray?.size() ?: 0)
        addProperty("alternatingWeeks", schedule?.get("alternatingWeeks")?.takeIf { it.isJsonPrimitive }?.asBoolean ?: false)
        addProperty("exams", config?.get("exams")?.takeIf { it.isJsonArray }?.asJsonArray?.size() ?: 0)
        addProperty("tasks", tasks)
        val hasName = config?.get("profile")?.takeIf { it.isJsonObject }?.asJsonObject?.get("name") != null
        addProperty("hasProfileName", hasName)
    }

    fun build(
        generatedAt: String,
        build: Map<String, Any?>,
        device: Map<String, Any?>,
        backend: String,
        flags: DevFlags,
        appearance: Map<String, Any?>,
        prefs: Map<String, Map<String, Int>>,
        schedule: JsonObject,
        mockActive: Boolean,
        lastCrash: String?,
        logs: List<DevLogEntry>
    ): String {
        val report = JsonObject().apply {
            addProperty("kind", "student-planner-android-diagnostics")
            addProperty("generatedAt", generatedAt)
            add("build", GSON.toJsonTree(build))
            add("device", GSON.toJsonTree(device))
            addProperty("backend", DevRedact.origin(backend))
            add("flags", JsonParser.parseString(flags.toJson()))
            add("appearance", GSON.toJsonTree(appearance))
            // Key names and sizes only, never values.
            add("prefs", GSON.toJsonTree(prefs))
            add("schedule", schedule)
            addProperty("mockData", mockActive)
            addProperty("lastCrash", lastCrash)
            add("logs", JsonArray().also { array ->
                DevLogBuffer.format(logs.takeLast(100)).lines().filter { it.isNotBlank() }.forEach(array::add)
            })
        }
        // "backend" is already reduced to an origin; keep it out of the secret-key rule.
        val backendValue = report.remove("backend")
        val redacted = DevRedact.json(report).asJsonObject
        redacted.add("backend", backendValue)
        return DevRedact.text(GSON.toJson(redacted))
    }
}

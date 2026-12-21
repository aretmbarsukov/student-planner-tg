package com.studentplanner.widget

import android.content.Context
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * The widget look the person picks in the bot (the bot's "🎨 Widget look" menu).
 *
 * The timetable lives only on this phone (ConfigStore). The look - theme and style
 * tweaks - is kept on the server under a link token and comes over by itself, so a
 * new style never asks for the timetable again and never touches it. The link lives
 * in its own preferences, apart from the timetable.
 */
object StyleSync {
    private const val TAG = "StyleSync"
    private const val PREFS = "style_sync"
    private const val KEY_TOKEN = "token"
    private const val KEY_SERVER = "server"
    private const val KEY_APPLIED = "applied_at"
    private const val KEY_LOCAL = "local_at"
    private const val KEY_CHECKED = "checked_at"
    private const val BACKUP_FILE = "backup-before-style-split.json"

    const val SYNC_INTERVAL_MS = 30L * 60 * 1000
    private const val TIMEOUT_MS = 10_000
    private const val MAX_ANSWER_CHARS = 16 * 1024
    private const val ATTEMPTS = 2
    private val TOKEN = Regex("^[A-Za-z0-9_-]{22,64}$")

    /** Ids the server may send; the same list as CLASSIC_THEME_IDS in template.js. */
    private val CLASSIC_THEMES = setOf(
        "system", "minimal_light", "minimal_dark", "oled", "swiss_grid", "paper",
        "latte", "sakura", "mint", "cyber", "matrix", "rgb_gamer", "nord",
        "aurora", "sunset", "ocean", "solaris", "light", "dark", "graphite"
    )

    /** A style from the server, checked. */
    data class RemoteStyle(val theme: String, val tweaks: JsonObject?, val updatedAt: Long)

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun isValidToken(token: String?): Boolean = token != null && TOKEN.matches(token)

    fun token(context: Context): String = prefs(context).getString(KEY_TOKEN, "").orEmpty()

    fun isLinked(context: Context): Boolean = isValidToken(token(context))

    /**
     * Links the phone to the person's style in the bot. Only our server (or the one
     * set in the developer panel) is accepted: asking another one would reveal the phone.
     */
    fun link(context: Context, token: String?, server: String?): Boolean {
        val origin = server.orEmpty().trim().trimEnd('/')
        if (!isValidToken(token) || !DevTools.isAllowedOrigin(origin)) return false
        if (!ImportFlow.isTrustedOrigin(origin, DevTools.backendOrigin(context))) return false
        val same = token(context) == token
        prefs(context).edit()
            .putString(KEY_TOKEN, token)
            .putString(KEY_SERVER, origin)
            // A new link takes the bot's style at once; the same one keeps its times.
            .apply { if (!same) putLong(KEY_APPLIED, 0L).putLong(KEY_CHECKED, 0L) }
            .apply()
        return true
    }

    /** `settings.styleSync` of a timetable from the bot: { token, server }. */
    fun linkFromConfig(context: Context, styleSync: JsonObject?) {
        if (styleSync == null) return
        val token = styleSync.get("token")?.takeIf { it.isJsonPrimitive }?.asString
        val server = styleSync.get("server")?.takeIf { it.isJsonPrimitive }?.asString
        link(context, token, server)
    }

    /** A choice made on the phone wins over an older one from the bot. */
    fun markLocalEdit(context: Context) {
        if (isLinked(context)) prefs(context).edit().putLong(KEY_LOCAL, System.currentTimeMillis()).apply()
    }

    fun isDue(context: Context, nowMs: Long = System.currentTimeMillis(), intervalMs: Long = SYNC_INTERVAL_MS): Boolean {
        if (!isLinked(context)) return false
        val checked = prefs(context).getLong(KEY_CHECKED, 0L)
        return checked > nowMs || nowMs - checked >= intervalMs
    }

    /**
     * The server's answer when it is newer than [appliedAt] and [localAt], else null.
     * Pure, so it is unit-tested; unknown themes and broken answers are ignored.
     */
    fun parseAnswer(text: String?, appliedAt: Long, localAt: Long, isCatalog: (String) -> Boolean): RemoteStyle? {
        if (text == null || text.length > MAX_ANSWER_CHARS) return null
        val root = runCatching { JsonParser.parseString(text) }.getOrNull()?.takeIf { it.isJsonObject }?.asJsonObject ?: return null
        val ok = root.get("ok")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean == true
        val style = root.get("style")?.takeIf { it.isJsonObject }?.asJsonObject
        val updatedAt = root.get("updatedAt")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asDouble
        if (!ok || style == null || updatedAt == null || updatedAt.isNaN()) return null
        val time = updatedAt.toLong()
        if (time <= maxOf(appliedAt, localAt)) return null
        val theme = style.get("theme")?.takeIf { it.isJsonPrimitive }?.asString ?: return null
        if (theme !in CLASSIC_THEMES && !isCatalog(theme)) return null
        val tweaks = style.get("tweaks")?.takeIf { it.isJsonObject }?.asJsonObject
        return RemoteStyle(theme, tweaks, time)
    }

    /**
     * Asks the server for the bot's style and applies it when it is newer. Network:
     * never call it on the main thread. Returns true when the look changed.
     */
    fun sync(context: Context, force: Boolean = false, intervalMs: Long = SYNC_INTERVAL_MS): Boolean {
        val prefs = prefs(context)
        val token = token(context)
        val server = prefs.getString(KEY_SERVER, "").orEmpty()
        if (!isValidToken(token) || !DevTools.isAllowedOrigin(server)) return false
        if (!force && !isDue(context, intervalMs = intervalMs)) return false
        prefs.edit().putLong(KEY_CHECKED, System.currentTimeMillis()).apply()
        val text = fetch("$server/api/widget-style/${URLEncoder.encode(token, "UTF-8")}") ?: return false
        val remote = parseAnswer(
            text, prefs.getLong(KEY_APPLIED, 0L), prefs.getLong(KEY_LOCAL, 0L), ThemePack::isCatalog
        ) ?: return false
        val store = ConfigStore(context)
        store.themeId = remote.theme
        store.styleTweaks = ThemeEngine.sanitizeTweaks(remote.tweaks, ThemePack.get())
        prefs.edit().putLong(KEY_APPLIED, remote.updatedAt).apply()
        DevTools.info("$TAG: style from the bot applied")
        return true
    }

    /** Bounded retries with a short backoff; the free server may be waking up. */
    private fun fetch(url: String): String? {
        repeat(ATTEMPTS) { attempt ->
            if (attempt > 0) Thread.sleep(1_500L * attempt)
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = TIMEOUT_MS
                    readTimeout = TIMEOUT_MS
                    instanceFollowRedirects = false
                    setRequestProperty("Accept", "application/json")
                }
                val code = conn.responseCode
                // 404: no such link (or the server lost it); trying again will not help.
                if (code == HttpURLConnection.HTTP_NOT_FOUND) return null
                if (code == HttpURLConnection.HTTP_OK) {
                    return conn.inputStream.bufferedReader(Charsets.UTF_8).use { reader ->
                        val buffer = CharArray(MAX_ANSWER_CHARS + 1)
                        var total = 0
                        while (total < buffer.size) {
                            val read = reader.read(buffer, total, buffer.size - total)
                            if (read < 0) break
                            total += read
                        }
                        if (total > MAX_ANSWER_CHARS) null else String(buffer, 0, total)
                    }
                }
            } catch (error: Exception) {
                // The token is part of the URL: log the kind of failure only.
                DevTools.warn(TAG, "Style request failed: ${error.javaClass.simpleName}")
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }

    /**
     * One copy of the saved timetable and look, made once by the first version that
     * keeps the look apart. Nothing is moved: the copy is only there to undo by hand.
     */
    fun ensureSplitBackup(context: Context) {
        try {
            val file = File(context.filesDir, BACKUP_FILE)
            if (file.exists()) return
            val main = context.applicationContext.getSharedPreferences(ConfigStore.PREFERENCES_NAME, Context.MODE_PRIVATE)
            val copy = JsonObject().apply {
                addProperty("savedAt", System.currentTimeMillis())
                addProperty("config_json", main.getString("config_json", null))
                addProperty("theme_id", runCatching { main.getString("theme_id", null) }.getOrNull())
                addProperty(ConfigStore.STYLE_TWEAKS_KEY, runCatching { main.getString(ConfigStore.STYLE_TWEAKS_KEY, null) }.getOrNull())
            }
            file.writeText(copy.toString(), Charsets.UTF_8)
        } catch (error: Exception) {
            DevTools.warn(TAG, "Could not write the one-time backup", error)
        }
    }
}

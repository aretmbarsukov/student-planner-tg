package com.studentplanner.widget

import android.content.Context
import com.google.gson.JsonObject

/**
 * The catalog styles packaged from shared/widget-themes.json (see build.gradle.kts).
 * Loaded once per process; the widget, the Design tab and the theme picker read it.
 */
object ThemePack {
    private const val ASSET = "widget-themes.json"
    private const val TAG = "ThemePack"

    @Volatile
    private var pack: JsonObject? = null

    @Volatile
    private var loaded = false

    fun init(context: Context) {
        if (loaded) return
        synchronized(this) {
            if (loaded) return
            pack = try {
                context.applicationContext.assets.open(ASSET).bufferedReader(Charsets.UTF_8).use { reader ->
                    ThemeEngine.parsePack(reader.readText())
                }
            } catch (error: Exception) {
                DevTools.warn(TAG, "Catalog styles are unavailable", error)
                null
            }
            loaded = true
        }
    }

    /** For tests and previews: a pack read some other way. */
    fun install(value: JsonObject?) {
        synchronized(this) {
            pack = value
            loaded = true
        }
    }

    fun get(): JsonObject? = pack

    fun ids(): List<String> = ThemeEngine.themeIds(pack)

    fun isCatalog(id: String): Boolean = ThemeEngine.isCatalog(pack, id)

    fun resolve(id: String, tweaks: com.google.gson.JsonElement?): ThemeEngine.Theme? = ThemeEngine.resolve(pack, id, tweaks)

    fun text(lang: String, key: String, vars: Map<String, Any> = emptyMap()): String = ThemeEngine.text(pack, lang, key, vars)
}

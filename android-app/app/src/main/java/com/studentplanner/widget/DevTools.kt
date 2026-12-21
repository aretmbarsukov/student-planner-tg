package com.studentplanner.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.work.WorkManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * Android glue for the developer tools: the shared event log, crash capture,
 * feature flags, logged HTTP, the remembered backend, mock data and hard reset.
 * Pure logic (redaction, buffer, report) is in DevToolsCore.kt.
 */
object DevTools {
    private const val PREFS = "dev_tools"
    private const val KEY_FLAGS = "flags"
    private const val KEY_ORIGIN = "backend_origin"
    private const val KEY_PRESET = "last_preset_ref"
    private const val KEY_SNAPSHOT = "mock_snapshot"
    private const val KEY_LAST_CRASH = "last_crash"

    val log = DevLogBuffer()

    private val flagListeners = java.util.concurrent.CopyOnWriteArraySet<() -> Unit>()

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // ---- Logging --------------------------------------------------------------

    fun info(message: String) = log.add(DevLevel.INFO, DevKind.EVENT, message)

    fun warn(tag: String, message: String, error: Throwable? = null) {
        Log.w(tag, message, error)
        log.add(DevLevel.WARN, DevKind.ERROR, "$tag: $message${error?.let { " · ${describe(it)}" }.orEmpty()}")
    }

    fun error(tag: String, message: String, error: Throwable? = null) {
        Log.e(tag, message, error)
        log.add(DevLevel.ERROR, DevKind.ERROR, "$tag: $message${error?.let { " · ${describe(it)}" }.orEmpty()}")
    }

    private fun describe(error: Throwable): String = "${error.javaClass.simpleName}: ${error.message.orEmpty()}"

    /**
     * Records uncaught exceptions (redacted, one line) so they show up after the
     * restart, then hands over to the previous handler: crash behaviour is unchanged.
     */
    fun installCrashHandler(context: Context) {
        val app = context.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        if (previous is DevCrashHandler) return
        Thread.setDefaultUncaughtExceptionHandler(DevCrashHandler(app, previous))
        lastCrash(app)?.let { log.add(DevLevel.ERROR, DevKind.CRASH, "Previous crash: $it") }
        info("App start")
    }

    private class DevCrashHandler(
        private val app: Context,
        private val previous: Thread.UncaughtExceptionHandler?
    ) : Thread.UncaughtExceptionHandler {
        override fun uncaughtException(thread: Thread, error: Throwable) {
            try {
                val top = error.stackTrace.firstOrNull()?.let { " at ${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }.orEmpty()
                val summary = DevRedact.text("${describe(error)}$top · thread ${thread.name}").take(400)
                log.add(DevLevel.ERROR, DevKind.CRASH, summary)
                // commit(): the process is about to die, apply() might not flush.
                prefs(app).edit().putString(KEY_LAST_CRASH, "${java.time.Instant.now()} · $summary").commit()
            } catch (_: Throwable) {
                // Never mask the original crash.
            }
            previous?.uncaughtException(thread, error)
        }
    }

    fun lastCrash(context: Context): String? = prefs(context).getString(KEY_LAST_CRASH, null)

    // ---- Flags ----------------------------------------------------------------

    fun flags(context: Context): DevFlags = DevFlags.fromJson(prefs(context).getString(KEY_FLAGS, null))

    fun setFlags(context: Context, flags: DevFlags) {
        prefs(context).edit().apply {
            if (flags.anyOn) putString(KEY_FLAGS, flags.toJson()) else remove(KEY_FLAGS)
        }.apply()
        info("Flags: ${flags.active().ifEmpty { listOf("off") }.joinToString(", ")}")
        flagListeners.forEach { runCatching { it() } }
    }

    fun onFlagsChanged(listener: () -> Unit): () -> Unit {
        flagListeners.add(listener)
        return { flagListeners.remove(listener) }
    }

    // ---- Backend --------------------------------------------------------------

    fun isAllowedOrigin(origin: String): Boolean {
        if (origin.startsWith("https://")) return origin.length > "https://".length
        // Cleartext is only allowed for local development hosts, compared exactly:
        // a prefix check let "http://localhost.example.com" through.
        if (!origin.startsWith("http://")) return false
        val host = runCatching { java.net.URI(origin).host }.getOrNull()?.lowercase() ?: return false
        return host == "127.0.0.1" || host == "localhost" || host == "10.0.2.2"
    }

    fun backendOrigin(context: Context): String = prefs(context).getString(KEY_ORIGIN, "").orEmpty()

    fun setBackendOrigin(context: Context, origin: String): Boolean {
        val clean = DevRedact.origin(origin.trim())
        if (clean.isEmpty() || !isAllowedOrigin(clean)) return false
        prefs(context).edit().putString(KEY_ORIGIN, clean).apply()
        return true
    }

    /** Remembers where the last one-tap import came from so it can be re-synced. */
    fun rememberImport(context: Context, origin: String, presetId: String) {
        setBackendOrigin(context, origin)
        prefs(context).edit().putString(KEY_PRESET, presetId).apply()
    }

    fun lastPresetId(context: Context): String? = prefs(context).getString(KEY_PRESET, null)

    data class HttpResult(val code: Int, val body: String?, val ms: Long, val error: String?) {
        val ok: Boolean get() = code in 200..299 && error == null
    }

    /**
     * GET with timeouts, a size limit, no redirects and a log entry (path only,
     * never the body). Honours the "slow network" flag. Never throws.
     */
    suspend fun httpGet(
        context: Context,
        url: String,
        maxBytes: Int,
        timeoutMs: Int = 10_000,
        headers: Map<String, String> = emptyMap()
    ): HttpResult =
        withContext(Dispatchers.IO) {
            val safeUrl = DevRedact.url(url)
            val slow = flags(context).slowNet
            if (slow) delay(DevFlags.SLOW_NET_MS)
            val started = System.currentTimeMillis()
            val suffix = if (slow) " (slow)" else ""
            try {
                val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = timeoutMs
                    readTimeout = timeoutMs
                    instanceFollowRedirects = false
                    useCaches = false
                    headers.forEach { (name, value) -> setRequestProperty(name, value) }
                }
                try {
                    val code = conn.responseCode
                    val body = if (code in 200..299 && conn.contentLengthLong <= maxBytes) {
                        conn.inputStream.use { readLimited(it, maxBytes) }
                    } else null
                    val ms = System.currentTimeMillis() - started
                    val level = when {
                        code in 200..299 -> DevLevel.INFO
                        code >= 500 -> DevLevel.ERROR
                        else -> DevLevel.WARN
                    }
                    log.add(level, DevKind.NET, "GET $safeUrl → $code · $ms ms$suffix")
                    HttpResult(code, body, ms, null)
                } finally {
                    conn.disconnect()
                }
            } catch (error: Exception) {
                val ms = System.currentTimeMillis() - started
                val reason = error.javaClass.simpleName
                log.add(DevLevel.ERROR, DevKind.NET, "GET $safeUrl ✕ $reason · $ms ms$suffix")
                HttpResult(-1, null, ms, reason)
            }
        }

    /** Downloads a shared preset (id format checked first); null on any failure. */
    suspend fun fetchPreset(context: Context, origin: String, presetId: String): String? {
        if (!presetId.matches(PRESET_ID) || !isAllowedOrigin(origin)) return null
        val result = httpGet(context, "${origin.trimEnd('/')}/api/preset/$presetId", MAX_PRESET_BYTES)
        return if (result.ok) result.body else null
    }

    enum class SyncResult { SYNCED, NO_SOURCE, FAILED }

    /** Re-downloads the last one-tap import and refreshes all widgets. */
    suspend fun syncLastPreset(context: Context): SyncResult {
        val origin = backendOrigin(context)
        val presetId = lastPresetId(context)
        StudentPlannerWidgetProvider.requestUpdate(context)
        if (origin.isEmpty() || presetId.isNullOrEmpty()) {
            info("Sync: widgets refreshed (no remembered preset)")
            return SyncResult.NO_SOURCE
        }
        val body = fetchPreset(context, origin, presetId)
        val ok = body != null && withContext(Dispatchers.Main) { ConfigStore(context).importAny(body) }
        if (ok) StudentPlannerWidgetProvider.requestUpdate(context)
        log.add(if (ok) DevLevel.INFO else DevLevel.WARN, DevKind.EVENT, "Sync ${if (ok) "done" else "failed"}")
        return if (ok) SyncResult.SYNCED else SyncResult.FAILED
    }

    private val PRESET_ID = Regex("[A-Za-z0-9_-]{4,32}")
    const val MAX_PRESET_BYTES = 2 * 1024 * 1024

    fun readLimited(input: InputStream, maxBytes: Int): String {
        val buffer = ByteArrayOutputStream()
        val chunk = ByteArray(8192)
        var total = 0
        while (true) {
            val read = input.read(chunk)
            if (read < 0) break
            total += read
            if (total > maxBytes) throw IOException("Response is too large")
            buffer.write(chunk, 0, read)
        }
        return buffer.toString(Charsets.UTF_8.name())
    }

    // ---- Storage ----------------------------------------------------------------

    fun prefsDir(context: Context): File = File(context.applicationInfo.dataDir, "shared_prefs")

    fun prefsFiles(context: Context): List<String> =
        prefsDir(context).listFiles()?.filter { it.isFile && it.name.endsWith(".xml") }
            ?.map { it.name.removeSuffix(".xml") }?.sorted().orEmpty()

    fun dirSize(dir: File?): Long {
        if (dir == null || !dir.exists()) return 0L
        if (dir.isFile) return dir.length()
        return dir.listFiles()?.sumOf { dirSize(it) } ?: 0L
    }

    fun clearDir(dir: File?) {
        dir?.listFiles()?.forEach { it.deleteRecursively() }
    }

    /** Key → approximate size in bytes (UTF-16, like the Mini App inspector). */
    fun prefsSummary(context: Context): Map<String, Map<String, Int>> =
        prefsFiles(context).associateWith { name ->
            context.getSharedPreferences(name, Context.MODE_PRIVATE).all
                .mapValues { (key, value) -> (key.length + value.toString().length) * 2 }
                .toSortedMap()
        }

    // ---- Mock data ----------------------------------------------------------------

    fun isMockActive(context: Context): Boolean = prefs(context).contains(KEY_SNAPSHOT)

    /** Snapshots the whole schedule store, then loads the built-in demo schedule. */
    fun applyMock(context: Context): Boolean {
        val store = context.getSharedPreferences(ConfigStore.PREFERENCES_NAME, Context.MODE_PRIVATE)
        if (!isMockActive(context)) {
            prefs(context).edit().putString(KEY_SNAPSHOT, DevSnapshot.encode(store.all)).commit()
        }
        val ok = ConfigStore(context).importFromJson(ConfigStore.buildDemoConfigJson())
        info(if (ok) "Mock data applied" else "Mock data failed to import")
        StudentPlannerWidgetProvider.requestUpdate(context)
        return ok
    }

    /** Restores the snapshot taken by [applyMock]. A corrupt snapshot leaves data untouched. */
    fun restoreMock(context: Context): Boolean {
        val values = DevSnapshot.decode(prefs(context).getString(KEY_SNAPSHOT, null))
        if (values == null) {
            log.add(DevLevel.WARN, DevKind.EVENT, "Mock snapshot missing or corrupt; nothing restored")
            prefs(context).edit().remove(KEY_SNAPSHOT).apply()
            return false
        }
        val editor = context.getSharedPreferences(ConfigStore.PREFERENCES_NAME, Context.MODE_PRIVATE).edit().clear()
        for ((key, value) in values) {
            @Suppress("UNCHECKED_CAST")
            when (value) {
                is String -> editor.putString(key, value)
                is Boolean -> editor.putBoolean(key, value)
                is Int -> editor.putInt(key, value)
                is Long -> editor.putLong(key, value)
                is Float -> editor.putFloat(key, value)
                is Set<*> -> editor.putStringSet(key, value as Set<String>)
            }
        }
        editor.commit()
        prefs(context).edit().remove(KEY_SNAPSHOT).commit()
        info("Mock data removed, previous data restored")
        StudentPlannerWidgetProvider.requestUpdate(context)
        return true
    }

    // ---- Hard reset ------------------------------------------------------------------

    /** Wipes prefs, cache and files, stops widget work and restarts the app. */
    fun hardReset(activity: Activity) {
        val app = activity.applicationContext
        WorkManager.getInstance(app).cancelUniqueWork(WidgetRefreshWorker.WORK_NAME)
        // Library-owned prefs (WorkManager ids etc.) stay: wiping them can corrupt their databases.
        prefsFiles(app).filterNot { it.startsWith("androidx.") }.forEach { name ->
            app.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()
        }
        clearDir(app.cacheDir)
        clearDir(app.filesDir)
        log.clear()
        info("Hard reset")
        StudentPlannerWidgetProvider.requestUpdate(app)
        val restart = Intent(app, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        activity.startActivity(restart)
        activity.finishAffinity()
    }

    fun widgetCount(context: Context): Int = try {
        AppWidgetManager.getInstance(context)
            .getAppWidgetIds(ComponentName(context, StudentPlannerWidgetProvider::class.java)).size
    } catch (_: Exception) {
        0
    }
}

/** Build, device and memory facts for the dev panel and the report. No identifiers. */
object DevInfo {
    private fun packageInfo(context: Context) = try {
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            context.packageManager.getPackageInfo(context.packageName, android.content.pm.PackageManager.PackageInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(context.packageName, 0)
        }
    } catch (_: Exception) {
        null
    }

    fun versionName(context: Context): String = packageInfo(context)?.versionName ?: "?"

    fun versionCode(context: Context): Long = packageInfo(context)?.let {
        if (android.os.Build.VERSION.SDK_INT >= 28) it.longVersionCode else @Suppress("DEPRECATION") it.versionCode.toLong()
    } ?: 0L

    fun isDebuggable(context: Context): Boolean =
        (context.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0

    fun build(context: Context): Map<String, Any?> = linkedMapOf(
        "versionName" to versionName(context),
        "versionCode" to versionCode(context),
        "buildType" to if (isDebuggable(context)) "debug" else "release",
        "package" to context.packageName
    )

    fun device(context: Context): Map<String, Any?> {
        val metrics = context.resources.displayMetrics
        val runtime = Runtime.getRuntime()
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager
        val mem = android.app.ActivityManager.MemoryInfo().also { am?.getMemoryInfo(it) }
        val mb = 1024L * 1024L
        return linkedMapOf(
            "manufacturer" to android.os.Build.MANUFACTURER,
            "model" to android.os.Build.MODEL,
            "android" to "${android.os.Build.VERSION.RELEASE} (SDK ${android.os.Build.VERSION.SDK_INT})",
            "abi" to android.os.Build.SUPPORTED_ABIS.firstOrNull(),
            "screen" to "${metrics.widthPixels}×${metrics.heightPixels} @${metrics.densityDpi}dpi",
            "locale" to java.util.Locale.getDefault().toLanguageTag(),
            "appHeapUsedMb" to (runtime.totalMemory() - runtime.freeMemory()) / mb,
            "appHeapMaxMb" to runtime.maxMemory() / mb,
            "systemRamAvailMb" to mem.availMem / mb,
            "systemRamTotalMb" to mem.totalMem / mb,
            "lowMemory" to mem.lowMemory,
            "cacheBytes" to DevTools.dirSize(context.cacheDir),
            "prefsBytes" to DevTools.dirSize(DevTools.prefsDir(context)),
            "filesBytes" to DevTools.dirSize(context.filesDir),
            "widgets" to DevTools.widgetCount(context)
        )
    }

    fun formatBytes(bytes: Long): String = when {
        bytes < 1024 -> "$bytes B"
        bytes < 1024 * 1024 -> String.format(java.util.Locale.US, "%.1f KB", bytes / 1024.0)
        else -> String.format(java.util.Locale.US, "%.1f MB", bytes / 1024.0 / 1024.0)
    }
}

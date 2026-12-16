package com.studentplanner.widget

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.MessageDigest

data class ApkAsset(val url: String, val size: Long, val sha256: String?)

/** [apk] is null when the release has no APK or its URL is not trusted. */
data class ReleaseInfo(val version: String, val notes: String, val apk: ApkAsset?)

enum class UpdateError { CHECK, DOWNLOAD, INVALID_FILE, INSTALL }

sealed interface UpdateState {
    data object Idle : UpdateState
    data object Checking : UpdateState
    data object UpToDate : UpdateState
    data class Available(val release: ReleaseInfo) : UpdateState

    /** [percent] is null while the total size is unknown. */
    data class Downloading(val release: ReleaseInfo, val percent: Int?) : UpdateState
    data class ReadyToInstall(val release: ReleaseInfo) : UpdateState

    /** [release] is set when the failed step can be retried without a new check. */
    data class Failed(val error: UpdateError, val release: ReleaseInfo?) : UpdateState
}

/** Pure update rules: no Android classes, covered by AppUpdaterTest. */
object UpdateRules {
    const val REPO = "aretmbarsukov/student-planner-tg"
    const val CHECK_INTERVAL_MS = 3L * 60 * 60 * 1000
    const val MAX_APK_BYTES = 100L * 1024 * 1024
    private const val MAX_NOTES_CHARS = 600
    private const val MAX_NOTES_LINES = 12

    private val VERSION = Regex("^[vV]?(\\d{1,9}(?:\\.\\d{1,9}){0,5})(?!\\d)")
    private val SHA256 = Regex("^sha256:([0-9a-fA-F]{64})$")

    /** "v1.2.0-beta" → [1, 2, 0]; null when the tag has no leading version number. */
    fun parseVersion(raw: String?): List<Int>? =
        VERSION.find(raw.orEmpty().trim())?.groupValues?.get(1)?.split('.')?.map { it.toInt() }

    /** Numeric comparison with missing segments read as 0. Unversioned tags are the lowest. */
    fun compareVersions(left: String?, right: String?): Int {
        val a = parseVersion(left).orEmpty()
        val b = parseVersion(right).orEmpty()
        for (i in 0 until maxOf(a.size, b.size)) {
            val diff = (a.getOrNull(i) ?: 0).compareTo(b.getOrNull(i) ?: 0)
            if (diff != 0) return diff
        }
        return 0
    }

    fun isNewer(tag: String?, current: String?): Boolean = compareVersions(tag, current) > 0

    /** Strict allowlist for `browser_download_url` of a release asset. */
    fun isAllowedApkUrl(raw: String?): Boolean {
        val uri = trustedHttps(raw) ?: return false
        return when (uri.host.lowercase()) {
            "github.com" -> uri.rawPath.startsWith("/$REPO/")
            "objects.githubusercontent.com" -> true
            else -> false
        }
    }

    /** Redirect hops may also use the host where GitHub actually stores release files. */
    fun isAllowedRedirect(raw: String?): Boolean =
        isAllowedApkUrl(raw) ||
            trustedHttps(raw)?.host?.lowercase() == "release-assets.githubusercontent.com"

    private fun trustedHttps(raw: String?): URI? {
        val uri = try {
            URI(raw.orEmpty())
        } catch (_: Exception) {
            return null
        }
        val path = uri.rawPath.orEmpty()
        val ok = uri.scheme.equals("https", ignoreCase = true) &&
            uri.host != null &&
            uri.rawUserInfo == null &&
            (uri.port == -1 || uri.port == 443) &&
            // Dot segments (also percent-encoded) could escape the repository path.
            !path.contains("%2e", ignoreCase = true) &&
            path.split('/').none { it == ".." || it == "." }
        return uri.takeIf { ok }
    }

    /** Null for empty, malformed or unexpected JSON. Never throws. */
    fun parseRelease(json: String?): ReleaseInfo? = try {
        val root = JsonParser.parseString(json.orEmpty()).takeIf { it.isJsonObject }?.asJsonObject
        val tag = root?.string("tag_name")?.trim()?.take(64)
        if (root == null || tag.isNullOrEmpty()) {
            null
        } else {
            val assets = root.get("assets")?.takeIf { it.isJsonArray }?.asJsonArray
            val apk = assets?.asSequence()
                ?.filter { it.isJsonObject }
                ?.map { it.asJsonObject }
                ?.firstOrNull { it.string("name").orEmpty().endsWith(".apk", ignoreCase = true) }
            ReleaseInfo(tag, notes(root.string("body")), apk?.let(::parseApk))
        }
    } catch (_: Exception) {
        null
    }

    private fun parseApk(asset: JsonObject): ApkAsset? {
        val url = asset.string("browser_download_url")
        if (url == null || !isAllowedApkUrl(url)) return null
        val size = asset.string("size")?.toLongOrNull()?.coerceAtLeast(0L) ?: 0L
        val digest = SHA256.find(asset.string("digest").orEmpty())?.groupValues?.get(1)?.lowercase()
        return ApkAsset(url, size, digest)
    }

    private fun JsonObject.string(key: String): String? =
        get(key)?.takeIf { it.isJsonPrimitive }?.asString

    /** Release body as short plain text: light Markdown removed, length limited. */
    fun notes(body: String?): String {
        val lines = body.orEmpty().replace("\r", "").lines()
            .map { line ->
                line.trim()
                    .replace(Regex("^#{1,6}\\s+"), "")
                    .replace(Regex("^[*-]\\s+"), "• ")
                    .replace("**", "")
                    .replace("`", "")
            }
            .filter { it.isNotEmpty() }
        val text = lines.take(MAX_NOTES_LINES).joinToString("\n")
        if (text.length > MAX_NOTES_CHARS) return text.take(MAX_NOTES_CHARS).trimEnd() + "…"
        return if (lines.size > MAX_NOTES_LINES) "$text\n…" else text
    }

    /** A timestamp from the future means the clock was changed: check again. */
    fun isCheckDue(now: Long, last: Long): Boolean =
        last <= 0L || last > now || now - last >= CHECK_INTERVAL_MS

    fun hasApkSignature(head: ByteArray): Boolean =
        head.size >= 2 && head[0] == 'P'.code.toByte() && head[1] == 'K'.code.toByte()

    fun percent(done: Long, total: Long): Int? =
        if (total <= 0L) null else (done * 100 / total).coerceIn(0L, 100L).toInt()
}

/**
 * In-app updates from GitHub Releases. The state lives in the process, so it
 * survives screen rebuilds; only one check or download runs at a time.
 * Public functions are called on the main thread.
 */
object AppUpdater {
    private const val TAG = "AppUpdater"
    private const val LATEST_URL = "https://api.github.com/repos/${UpdateRules.REPO}/releases/latest"
    private const val PREFS = "app_updates"
    private const val KEY_LAST_CHECK = "last_check"
    private const val KEY_RELEASE = "available_release"
    private const val MAX_RELEASE_BYTES = 512 * 1024
    private const val TIMEOUT_MS = 10_000
    private const val MAX_REDIRECTS = 5
    private const val ATTEMPTS = 3
    private const val BACKOFF_MS = 1_000L
    private val REDIRECT_CODES = setOf(301, 302, 303, 307, 308)

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val files = Mutex()
    private val mutableState = MutableStateFlow<UpdateState>(UpdateState.Idle)
    val state: StateFlow<UpdateState> = mutableState.asStateFlow()

    private var job: Job? = null

    /** Set once per finished download, so the installer opens by itself only one time. */
    private var installPending = false

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private fun updatesDir(context: Context) = File(context.cacheDir, "updates")
    private fun apkFile(context: Context) = File(updatesDir(context), "update.apk")

    private fun isBusyWithFile(): Boolean =
        state.value.let { it is UpdateState.Downloading || it is UpdateState.ReadyToInstall }

    /**
     * Nothing offered and nothing in progress, so a silent check may run and show what it
     * finds. "Up to date" and a failed check count: the app may stay open for days.
     */
    private fun isSettled(): Boolean = state.value.let {
        it == UpdateState.Idle || it == UpdateState.UpToDate || (it is UpdateState.Failed && it.release == null)
    }

    // ---- Start-up -------------------------------------------------------------

    /** Deletes leftovers of earlier updates, then runs the silent check when it is due. */
    fun onAppStart(context: Context) {
        val app = context.applicationContext
        scope.launch {
            files.withLock {
                if (!isBusyWithFile()) withContext(Dispatchers.IO) { deleteOldApks(app) }
            }
            if (job?.isActive == true || !isSettled()) return@launch
            restoreKnownRelease(app)
            if (UpdateRules.isCheckDue(System.currentTimeMillis(), prefs(app).getLong(KEY_LAST_CHECK, 0L))) {
                job = scope.launch { runCheck(app) }
            }
        }
    }

    private fun deleteOldApks(context: Context) {
        updatesDir(context).listFiles()
            ?.filter { it.isFile && it.name.endsWith(".apk") }
            ?.forEach { it.delete() }
    }

    /** A newer version found earlier, for the widget; null when there is none. Only reads. */
    fun availableVersion(context: Context): String? {
        val json = prefs(context.applicationContext).getString(KEY_RELEASE, null) ?: return null
        val release = UpdateRules.parseRelease(json) ?: return null
        if (release.apk == null || !UpdateRules.isNewer(release.version, BuildConfig.VERSION_NAME)) return null
        return release.version
    }

    /** Shows an update found earlier without a new request; forgets it once installed. */
    private fun restoreKnownRelease(context: Context) {
        val json = prefs(context).getString(KEY_RELEASE, null) ?: return
        val release = UpdateRules.parseRelease(json)
        if (release?.apk != null && UpdateRules.isNewer(release.version, BuildConfig.VERSION_NAME)) {
            mutableState.value = UpdateState.Available(release)
        } else {
            prefs(context).edit().remove(KEY_RELEASE).apply()
        }
    }

    // ---- Check ----------------------------------------------------------------

    /** Manual check. Joins a silent check that is already running instead of sending a second request. */
    fun check(context: Context) {
        if (isBusyWithFile()) return
        mutableState.value = UpdateState.Checking
        if (job?.isActive == true) return
        val app = context.applicationContext
        job = scope.launch { runCheck(app) }
    }

    private suspend fun runCheck(context: Context) {
        val result = fetchLatest(context)
        // A silent check never replaces what is on screen with an error or "up to date".
        val manual = state.value == UpdateState.Checking
        // Without any answer (offline) the next launch may try again.
        if (result.code > 0) {
            prefs(context).edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()
        }
        val release = if (result.ok) UpdateRules.parseRelease(result.body) else null
        when {
            release == null -> if (manual) mutableState.value = UpdateState.Failed(UpdateError.CHECK, null)
            !UpdateRules.isNewer(release.version, BuildConfig.VERSION_NAME) -> {
                prefs(context).edit().remove(KEY_RELEASE).apply()
                mutableState.value = if (manual) UpdateState.UpToDate else UpdateState.Idle
            }
            release.apk == null -> {
                DevTools.warn(TAG, "Release ${release.version} has no trusted APK")
                if (manual) mutableState.value = UpdateState.Failed(UpdateError.CHECK, null)
            }
            else -> {
                prefs(context).edit().putString(KEY_RELEASE, result.body).apply()
                DevTools.info("Update available: ${release.version}")
                mutableState.value = UpdateState.Available(release)
            }
        }
    }

    /**
     * For the background check: a newer release with a trusted APK, or null.
     * Remembers it, so the app shows it at once when it opens.
     */
    suspend fun checkInBackground(context: Context): ReleaseInfo? {
        val app = context.applicationContext
        val result = fetchLatest(app)
        if (result.code > 0) prefs(app).edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()
        val release = (if (result.ok) UpdateRules.parseRelease(result.body) else null)
            ?.takeIf { it.apk != null && UpdateRules.isNewer(it.version, BuildConfig.VERSION_NAME) }
            ?: return null
        prefs(app).edit().putString(KEY_RELEASE, result.body).apply()
        withContext(Dispatchers.Main) {
            if (isSettled()) mutableState.value = UpdateState.Available(release)
        }
        return release
    }

    private suspend fun fetchLatest(context: Context): DevTools.HttpResult {
        var result = requestLatest(context)
        var attempt = 1
        while ((result.code < 0 || result.code >= 500) && attempt < ATTEMPTS) {
            delay(BACKOFF_MS shl (attempt - 1))
            result = requestLatest(context)
            attempt++
        }
        return result
    }

    private suspend fun requestLatest(context: Context): DevTools.HttpResult = DevTools.httpGet(
        context,
        LATEST_URL,
        MAX_RELEASE_BYTES,
        TIMEOUT_MS,
        mapOf("Accept" to "application/vnd.github+json")
    )

    // ---- Download -------------------------------------------------------------

    /** The file does not match the release; downloading it again will not help. */
    private class InvalidApkException(message: String) : IOException(message)

    fun download(context: Context, release: ReleaseInfo) {
        val apk = release.apk ?: return
        if (isBusyWithFile()) return
        val app = context.applicationContext
        // A silent check may still run; its result must not replace the download state.
        job?.cancel()
        mutableState.value = UpdateState.Downloading(release, 0)
        job = scope.launch {
            mutableState.value = files.withLock { downloadResult(app, release, apk) }
        }
    }

    private suspend fun downloadResult(context: Context, release: ReleaseInfo, apk: ApkAsset): UpdateState = try {
        withContext(Dispatchers.IO) { downloadWithRetry(context, release, apk) }
        DevTools.info("Update ${release.version} downloaded")
        installPending = true
        UpdateState.ReadyToInstall(release)
    } catch (error: CancellationException) {
        throw error
    } catch (error: InvalidApkException) {
        DevTools.error(TAG, "Update file rejected", error)
        UpdateState.Failed(UpdateError.INVALID_FILE, release)
    } catch (error: Exception) {
        // Type only: a network message may contain the signed download URL.
        DevTools.error(TAG, "Update download failed: ${error.javaClass.simpleName}")
        UpdateState.Failed(UpdateError.DOWNLOAD, release)
    }

    private suspend fun downloadWithRetry(context: Context, release: ReleaseInfo, apk: ApkAsset) {
        val target = apkFile(context)
        // Unverified bytes never get the final name that install() uses.
        val unverified = File(updatesDir(context), "download.apk")
        var attempt = 1
        while (true) {
            try {
                target.delete()
                if (!updatesDir(context).isDirectory && !updatesDir(context).mkdirs()) {
                    throw IOException("No cache folder")
                }
                downloadOnce(apk, unverified) { mutableState.value = UpdateState.Downloading(release, it) }
                verifyPackage(context, unverified)
                if (!unverified.renameTo(target)) throw IOException("Could not save the update")
                return
            } catch (error: Exception) {
                unverified.delete()
                if (error !is IOException || error is InvalidApkException || attempt >= ATTEMPTS) throw error
            }
            delay(BACKOFF_MS shl (attempt - 1))
            attempt++
        }
    }

    private fun downloadOnce(apk: ApkAsset, file: File, onProgress: (Int?) -> Unit) {
        val conn = openFollowingRedirects(apk.url)
        try {
            val total = conn.contentLengthLong.takeIf { it > 0 } ?: apk.size
            if (total > UpdateRules.MAX_APK_BYTES) throw InvalidApkException("The file is too large")
            onProgress(UpdateRules.percent(0, total))
            val sha256 = conn.inputStream.use { copyApk(it, file, total, onProgress) }
            if (apk.sha256 != null && apk.sha256 != sha256) throw InvalidApkException("Checksum mismatch")
        } finally {
            conn.disconnect()
        }
    }

    /** Streams to [file], checks size and the "PK" signature, returns the SHA-256 in hex. */
    private fun copyApk(input: InputStream, file: File, total: Long, onProgress: (Int?) -> Unit): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val chunk = ByteArray(64 * 1024)
        var done = 0L
        var shown = UpdateRules.percent(0, total)
        file.outputStream().use { output ->
            while (true) {
                val read = input.read(chunk)
                if (read < 0) break
                done += read
                if (done > UpdateRules.MAX_APK_BYTES) throw InvalidApkException("The file is too large")
                digest.update(chunk, 0, read)
                output.write(chunk, 0, read)
                val percent = UpdateRules.percent(done, total)
                if (percent != shown) {
                    shown = percent
                    onProgress(percent)
                }
            }
        }
        val head = ByteArray(2)
        val headSize = file.inputStream().use { it.read(head) }
        if (headSize < 2 || !UpdateRules.hasApkSignature(head)) throw InvalidApkException("Not an APK file")
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    /** Redirects are followed by hand so that every hop is checked against the allowlist. */
    private fun openFollowingRedirects(start: String): HttpURLConnection {
        if (!UpdateRules.isAllowedApkUrl(start)) throw InvalidApkException("Download address is not allowed")
        var url = start
        repeat(MAX_REDIRECTS + 1) {
            val started = System.currentTimeMillis()
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                instanceFollowRedirects = false
                useCaches = false
            }
            var keepOpen = false
            try {
                val code = conn.responseCode
                DevTools.log.add(
                    if (code < 400) DevLevel.INFO else DevLevel.ERROR,
                    DevKind.NET,
                    "GET ${DevRedact.url(url)} → $code · ${System.currentTimeMillis() - started} ms"
                )
                if (code == HttpURLConnection.HTTP_OK) {
                    keepOpen = true
                    return conn
                }
                if (code !in REDIRECT_CODES) throw IOException("HTTP $code")
                val location = conn.getHeaderField("Location") ?: throw IOException("Redirect without address")
                url = URL(URL(url), location).toString()
                if (!UpdateRules.isAllowedRedirect(url)) throw InvalidApkException("Redirect address is not allowed")
            } finally {
                if (!keepOpen) conn.disconnect()
            }
        }
        throw IOException("Too many redirects")
    }

    /** Android checks the signing key itself; this only rejects a different app early. */
    private fun verifyPackage(context: Context, file: File) {
        val info = context.packageManager.getPackageArchiveInfo(file.path, 0)
        if (info?.packageName != context.packageName) throw InvalidApkException("Unexpected package")
    }

    // ---- Install --------------------------------------------------------------

    fun canInstall(context: Context): Boolean = context.packageManager.canRequestPackageInstalls()

    /** System screen with the "install unknown apps" switch for this app. */
    fun openInstallPermission(context: Context): Boolean = start(
        context,
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
    )

    /** True only once per finished download. */
    fun takeInstallPending(): Boolean = installPending.also { installPending = false }

    fun install(context: Context) {
        val ready = state.value as? UpdateState.ReadyToInstall ?: return
        val file = apkFile(context)
        if (!file.isFile) {
            // The system may clear the cache at any time: offer the download again.
            mutableState.value = UpdateState.Available(ready.release)
            return
        }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            // The file is always update.apk: without CLEAR_TASK an installer screen left open from
            // an earlier update ("App installed") comes back instead of installing this one.
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        if (start(context, intent)) {
            DevTools.info("Update ${ready.release.version}: installer opened")
        } else {
            mutableState.value = UpdateState.Failed(UpdateError.INSTALL, ready.release)
        }
    }

    private fun start(context: Context, intent: Intent): Boolean = try {
        context.startActivity(intent)
        true
    } catch (error: ActivityNotFoundException) {
        DevTools.error(TAG, "No system screen for ${intent.action}", error)
        false
    } catch (error: SecurityException) {
        DevTools.error(TAG, "Not allowed to open ${intent.action}", error)
        false
    }
}

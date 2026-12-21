package com.studentplanner.widget

import android.appwidget.AppWidgetManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.view.animation.DecelerateInterpolator
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updateLayoutParams
import androidx.core.view.updatePadding
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.fragment.app.FragmentManager
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.viewpager2.adapter.FragmentStateAdapter
import androidx.viewpager2.widget.ViewPager2
import com.google.android.material.snackbar.Snackbar
import com.google.gson.JsonObject
import com.studentplanner.widget.databinding.ActivityMainBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.time.LocalDate
import kotlin.concurrent.thread

class MainActivity : ThemedActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var viewPager: ViewPager2
    lateinit var store: ConfigStore
        private set

    private val filePicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) importFromUri(uri, ask = false)
    }

    private fun readLimitedText(input: InputStream): String {
        val buffer = ByteArrayOutputStream()
        val chunk = ByteArray(8192)
        var total = 0
        while (true) {
            val read = input.read(chunk)
            if (read < 0) break
            total += read
            if (total > MAX_IMPORT_BYTES) throw IOException("Import is too large")
            buffer.write(chunk, 0, read)
        }
        return buffer.toString(Charsets.UTF_8.name())
    }

    /**
     * Reads a file off the main thread (it may come from Drive or Telegram, up to 2 MB).
     * [ask]: the file came from another app, so the person confirms before it replaces anything.
     */
    private fun importFromUri(uri: Uri, ask: Boolean) {
        lifecycleScope.launch {
            val text = withContext(Dispatchers.IO) {
                try {
                    contentResolver.openInputStream(uri)?.use { readLimitedText(it) }
                } catch (_: Exception) {
                    null
                }
            }
            if (text == null) {
                importToast("importReadFailed")
                return@launch
            }
            val config = withContext(Dispatchers.Default) { store.parseImport(text) }
            when {
                config == null -> importToast("importFileFailed")
                ask -> confirmImport(config, source = null, foreign = false)
                else -> commitImport(config)
            }
        }
    }

    private fun importToast(key: String) {
        Toast.makeText(this, ImportFlow.t(store.language, key), Toast.LENGTH_LONG).show()
    }

    /** The open import or download question; closed in onDestroy so it never leaks a window. */
    private var importDialog: AlertDialog? = null

    /**
     * The import offer still waiting for an answer: {config, source, foreign, server, presetId}.
     * Turning the screen closes the dialog, so the offer is shown again after recreation.
     */
    private var pendingImport: JsonObject? = null

    /** A foreign-server download still waiting for an answer: server origin to preset id. */
    private var pendingDownload: Pair<String, String>? = null

    private val pendingImportFile get() = java.io.File(cacheDir, PENDING_IMPORT_FILE)

    private fun showImportDialog(builder: AlertDialog.Builder) {
        importDialog?.dismiss()
        importDialog = builder.show()
    }

    /**
     * Shows what the import brings and that it replaces the current data. Nothing changes on Cancel.
     * [remember]: server origin and preset id, kept for the dev panel after a yes.
     */
    private fun confirmImport(config: JsonObject, source: String?, foreign: Boolean, remember: Pair<String, String>? = null) {
        if (isFinishing || isDestroyed) return
        pendingImport = JsonObject().apply {
            add("config", config)
            source?.let { addProperty("source", it) }
            addProperty("foreign", foreign)
            remember?.let { (server, presetId) ->
                addProperty("server", server)
                addProperty("presetId", presetId)
            }
        }
        val lang = store.language
        val replaces = store.rawConfig != null
        val message = buildString {
            if (!source.isNullOrBlank()) append(ImportFlow.t(lang, "importFrom", source)).append('\n')
            append(ImportFlow.summary(config, lang))
            if (replaces) append("\n\n").append(ImportFlow.t(lang, "importBody"))
            if (foreign) append("\n\n").append(ImportFlow.t(lang, "importForeign"))
        }
        showImportDialog(
            AlertDialog.Builder(this)
                .setTitle(ImportFlow.t(lang, if (replaces) "importTitle" else "importNewTitle"))
                .setMessage(message)
                .setPositiveButton(ImportFlow.t(lang, if (replaces) "importReplace" else "importApply")) { _, _ ->
                    pendingImport = null
                    if (commitImport(config) && remember != null) {
                        // Remembered so the dev panel can ping this server and re-sync.
                        DevTools.rememberImport(this, remember.first, remember.second)
                    }
                }
                .setNegativeButton(ImportFlow.t(lang, "importCancel")) { _, _ -> pendingImport = null }
                .setOnCancelListener { pendingImport = null }
        )
    }

    /** Shows again an offer that a recreation (screen turned) closed. */
    private fun restorePendingOffers(state: Bundle?) {
        val file = pendingImportFile
        if (state == null) {
            // A fresh start: an offer left by an earlier, killed instance is stale.
            file.delete()
            return
        }
        val server = state.getString(STATE_DOWNLOAD_SERVER)
        val presetId = state.getString(STATE_DOWNLOAD_PRESET)
        if (server != null && presetId != null) confirmDownload(server, presetId)
        if (!state.getBoolean(STATE_PENDING_IMPORT) || !file.exists()) return
        val offer = try {
            com.google.gson.JsonParser.parseString(file.readText()).asJsonObject
        } catch (_: Exception) {
            null
        } finally {
            file.delete()
        }
        val config = offer?.get("config")?.takeIf { it.isJsonObject }?.asJsonObject ?: return
        val text = { key: String -> offer.get(key)?.takeIf { it.isJsonPrimitive }?.asString }
        val remember = text("server")?.let { s -> text("presetId")?.let { p -> s to p } }
        confirmImport(config, text("source"), offer.get("foreign")?.asBoolean == true, remember)
    }

    private fun commitImport(config: JsonObject, successText: String? = null): Boolean {
        if (!store.importConfig(config)) {
            importToast("importFileFailed")
            return false
        }
        afterImport(successText ?: ImportFlow.t(store.language, "importDone"))
        return true
    }

    /** Redraws everything and offers Undo for a few seconds. */
    private fun afterImport(text: String) {
        StudentPlannerWidgetProvider.requestUpdate(this)
        rebuildTabs()
        refreshTabsExcept(null)
        navigateToTab(0)
        if (!store.canUndoImport) {
            Toast.makeText(this, text, Toast.LENGTH_SHORT).show()
            return
        }
        Snackbar.make(binding.root, text, UNDO_DURATION_MS)
            // Above the tab bar, which it would otherwise cover for the whole Undo time.
            .setAnchorView(binding.bottomNav)
            .setAction(ImportFlow.t(store.language, "importUndo")) {
                if (store.undoLastImport()) {
                    StudentPlannerWidgetProvider.requestUpdate(this)
                    rebuildTabs()
                    refreshTabsExcept(null)
                    importToast("importUndone")
                }
            }
            .show()
    }

    private val backgroundPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            store.backgroundImageUri = uri.toString()
            StudentPlannerWidgetProvider.requestUpdate(this)
            refreshTabsExcept(null)
        } catch (e: Exception) {
            DevTools.warn("MainActivity", "Background photo was not applied", e)
            importToast("photoFailed")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // ThemedActivity applies the base theme and the user's appearance overlays.
        super.onCreate(savedInstanceState)
        bannerHiddenFor = savedInstanceState?.getString(STATE_BANNER_HIDDEN)
        binding = ActivityMainBinding.inflate(layoutInflater)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(binding.root)
        store = ConfigStore(this)
        store.rawConfig?.let { config ->
            if (LessonCancellation.cleanUp(config, LocalDate.now())) store.rawConfig = config
        }
        viewPager = binding.viewPager
        applyAppChrome()
        applyWindowInsets()

        val widgetProvider = ComponentName(this, StudentPlannerWidgetProvider::class.java)
        if (AppWidgetManager.getInstance(this).getAppWidgetIds(widgetProvider).isNotEmpty()) {
            WidgetRefreshWorker.schedule(this)
        }
        val navIds = listOf(R.id.nav_schedule, R.id.nav_tasks, R.id.nav_grades, R.id.nav_design)
        binding.viewPager.adapter = PagerAdapter(this)
        binding.viewPager.registerOnPageChangeCallback(object : ViewPager2.OnPageChangeCallback() {
            override fun onPageSelected(position: Int) {
                val targetId = navIds.getOrNull(position) ?: return
                if (binding.bottomNav.selectedItemId != targetId) {
                    binding.bottomNav.selectedItemId = targetId
                }
                renderUpdateBanner()
            }
        })
        binding.bottomNav.setOnItemSelectedListener { item ->
            val index = navIds.indexOf(item.itemId)
            if (index >= 0 && binding.viewPager.currentItem != index) {
                showTab(index)
            }
            index >= 0
        }
        rebuildTabs()
        setUpUpdateBanner()
        UpdateCheckWorker.schedule(this)
        StyleSync.ensureSplitBackup(this)

        // A recreated activity (screen turned, process restored) gets the same intent
        // again: importing it twice would overwrite what was changed since.
        if (savedInstanceState == null) {
            handleIntent(intent)
            handleWidgetDate(intent)
        }
        restorePendingOffers(savedInstanceState)
    }

    override fun onDestroy() {
        importDialog?.dismiss()
        importDialog = null
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
        handleWidgetDate(intent)
    }

    private fun handleWidgetDate(intent: Intent?) {
        val raw = intent?.getStringExtra("target_date") ?: return
        intent.removeExtra("target_date")
        val date = runCatching { LocalDate.parse(raw) }.getOrNull() ?: return
        store.scheduleDate = if (date == LocalDate.now()) null else date
        viewPager.setCurrentItem(0, false)
    }

    override fun onResume() {
        super.onResume()
        refreshTabsExcept(null)
        StudentPlannerWidgetProvider.requestUpdate(this)
        // Here and not only in onCreate: the app may stay in memory for days.
        AppUpdater.onAppStart(this)
        renderUpdateBanner()
        syncStyleFromBot(force = false)
    }

    // Opening the app (also by a tap on the widget) checks again after two minutes, not thirty.
    private val appStyleIntervalMs = 2L * 60 * 1000

    /** The look picked in the bot; the timetable stays as it is. */
    private fun syncStyleFromBot(force: Boolean, linked: Boolean = false) {
        if (!StyleSync.isLinked(this)) return
        lifecycleScope.launch {
            val changed = withContext(Dispatchers.IO) {
                runCatching { StyleSync.sync(applicationContext, force, appStyleIntervalMs) }.getOrDefault(false)
            }
            if (changed) refreshAll()
            if (linked) Toast.makeText(this@MainActivity, AppStrings.t(store.language, "styleLinked"), Toast.LENGTH_LONG).show()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        // Turning the screen recreates the activity: a closed strip stays closed.
        outState.putString(STATE_BANNER_HIDDEN, bannerHiddenFor)
        pendingDownload?.let { (server, presetId) ->
            outState.putString(STATE_DOWNLOAD_SERVER, server)
            outState.putString(STATE_DOWNLOAD_PRESET, presetId)
        }
        // A config can be up to 2 MB, too big for the saved state: it waits in the private cache.
        val offer = pendingImport
        if (offer != null) {
            try {
                pendingImportFile.writeText(offer.toString())
                outState.putBoolean(STATE_PENDING_IMPORT, true)
            } catch (error: Exception) {
                DevTools.warn("MainActivity", "Import offer was not kept", error)
            }
        }
    }

    override fun onStop() {
        super.onStop()
        // Tasks, exams or the timetable may have changed while the app was open.
        val app = applicationContext
        thread(name = "reminders") { Reminders.reschedule(app) }
    }

    // ---- Update banner ---------------------------------------------------------

    /** A version the person hid with the cross; it stays hidden until the app is opened anew. */
    private var bannerHiddenFor: String? = null
    private var updateTapPending = false

    /** True once after the banner or the update notice was tapped (see DesignFragment.handleUpdateTap). */
    fun takeUpdateTap(): Boolean = updateTapPending.also { updateTapPending = false }

    private fun setUpUpdateBanner() {
        binding.updateBanner.setOnClickListener { openUpdate() }
        binding.updateBannerClose.setOnClickListener {
            bannerHiddenFor = UpdateBanner.releaseOf(AppUpdater.state.value)?.version
            binding.updateBanner.visibility = View.GONE
        }
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                AppUpdater.state.collect { renderUpdateBanner() }
            }
        }
    }

    private fun renderUpdateBanner() {
        if (!::store.isInitialized) return
        val lang = store.language
        val text = UpdateBanner.text(AppUpdater.state.value, lang, bannerHiddenFor)
        val onDesignTab = binding.viewPager.currentItem == DESIGN_TAB
        binding.updateBanner.visibility = if (text == null || onDesignTab) View.GONE else View.VISIBLE
        // A hidden banner is not laid out again, so its layout listener does not fire.
        binding.root.post { updateNavOverlap() }
        binding.updateBannerText.text = text
        binding.updateBanner.contentDescription = text
        binding.updateBannerClose.contentDescription = ExtraStrings.t(lang, "updBannerHide")
    }

    /** Opens the update card on the Design tab and starts the next step there. */
    private fun openUpdate() {
        updateTapPending = true
        navigateToTab(DESIGN_TAB)
        binding.viewPager.post {
            (supportFragmentManager.findFragmentByTag("f$DESIGN_TAB") as? DesignFragment)?.handleUpdateTap()
        }
    }

    private fun tabTitle(position: Int): String {
        val lang = store.language
        return when (position) {
            0 -> AppStrings.t(lang, "tabSchedule")
            1 -> AppStrings.t(lang, "tabTasks")
            2 -> AppStrings.t(lang, "tabGrades")
            3 -> AppStrings.t(lang, "tabDesign")
            else -> AppStrings.t(lang, "tabStats")
        }
    }

    fun navigateToTab(index: Int) {
        val clamped = index.coerceIn(0, 3)
        if (binding.viewPager.currentItem != clamped) showTab(clamped)
    }

    /**
     * Tab-bar taps switch pages in place and play the Mini App step transition
     * (fade in + 6dp rise over 220ms) instead of a horizontal pager scroll.
     * Swiping stays enabled: it is the only way to reach the statistics page.
     */
    private fun showTab(index: Int) {
        binding.viewPager.setCurrentItem(index, false)
        if (store.appStyle != "apple" || !AppearancePrefs(this).animations) return
        binding.viewPager.post {
            // FragmentStateAdapter tags each page "f" + its item id (the position here).
            val page = supportFragmentManager.findFragmentByTag("f$index")?.view ?: return@post
            page.animate().cancel()
            page.alpha = 0f
            page.translationY = UiStyle.dpF(this, 6f)
            page.animate()
                .alpha(1f)
                .translationY(0f)
                .setDuration(220)
                .setInterpolator(DecelerateInterpolator())
                .start()
        }
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val tab = intent.getIntExtra(EXTRA_TAB, -1)
        if (tab in 0..3) {
            navigateToTab(tab)
        }
        if (intent.getBooleanExtra(UpdateCheckWorker.EXTRA_OPEN_UPDATE, false)) {
            intent.removeExtra(UpdateCheckWorker.EXTRA_OPEN_UPDATE)
            openUpdate()
            return
        }

        if (intent.action == Intent.ACTION_SEND) {
            val streamUri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
                ?: intent.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.uri
            if (streamUri != null) {
                importFromUri(streamUri, ask = true)
                return
            }
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
            if (!sharedText.isNullOrBlank()) {
                val config = store.parseImport(sharedText)
                if (config != null) confirmImport(config, source = null, foreign = false)
                else importToast("importFileFailed")
                return
            }
        }

        val data = intent.data ?: return
        if (data.scheme == "studentplanner" && data.host == "style") {
            // Links the look from the bot; nothing of the timetable is read or replaced.
            intent.data = null
            val token = data.getQueryParameter("t")?.trim()
            val server = data.getQueryParameter("server")?.trim()
            if (StyleSync.link(this, token, server)) {
                syncStyleFromBot(force = true, linked = true)
            } else {
                Toast.makeText(this, AppStrings.t(store.language, "styleLinkFailed"), Toast.LENGTH_SHORT).show()
            }
            return
        }
        if (data.scheme == "studentplanner" && data.host == "import") {
            // Any web page or chat can open this link: nothing is replaced without a yes.
            intent.data = null
            val presetId = data.getQueryParameter("id")?.trim().orEmpty()
            val server = data.getQueryParameter("server")?.trim().orEmpty().trimEnd('/')
            if (presetId.matches(PRESET_ID) && isAllowedImportOrigin(server)) {
                if (ImportFlow.isTrustedOrigin(server, DevTools.backendOrigin(this))) {
                    fetchRemotePreset(server, presetId, foreign = false)
                } else {
                    confirmDownload(server, presetId)
                }
                return
            }

            val encoded = data.getQueryParameter("data") ?: return
            val config = try {
                store.parseImport(String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_WRAP), Charsets.UTF_8))
            } catch (_: Exception) {
                null
            }
            if (config != null) confirmImport(config, source = null, foreign = false)
            else Toast.makeText(this, AppStrings.t(store.language, "importFailed"), Toast.LENGTH_SHORT).show()
        } else if (data.scheme == "content" || data.scheme == "file") {
            importFromUri(data, ask = true)
        }
    }

    private fun handleImported(ok: Boolean, successKey: String) {
        val lang = store.language
        if (ok) {
            afterImport(AppStrings.t(lang, successKey))
        } else {
            Toast.makeText(this, AppStrings.t(lang, "importFailed"), Toast.LENGTH_SHORT).show()
        }
    }

    private fun isAllowedImportOrigin(origin: String): Boolean = DevTools.isAllowedOrigin(origin)

    /** Another server: ask before even contacting it, since the request reveals the phone's IP. */
    private fun confirmDownload(serverOrigin: String, presetId: String) {
        if (isFinishing || isDestroyed) return
        val lang = store.language
        val host = ImportFlow.hostOf(serverOrigin).ifEmpty { serverOrigin }
        pendingDownload = serverOrigin to presetId
        showImportDialog(
            AlertDialog.Builder(this)
                .setTitle(ImportFlow.t(lang, "importDownloadTitle"))
                .setMessage(ImportFlow.t(lang, "importDownloadBody", host) + "\n\n" + ImportFlow.t(lang, "importForeign"))
                .setPositiveButton(ImportFlow.t(lang, "importDownload")) { _, _ ->
                    pendingDownload = null
                    fetchRemotePreset(serverOrigin, presetId, foreign = true)
                }
                .setNegativeButton(ImportFlow.t(lang, "importCancel")) { _, _ -> pendingDownload = null }
                .setOnCancelListener { pendingDownload = null }
        )
    }

    private fun fetchRemotePreset(serverOrigin: String, presetId: String, foreign: Boolean) {
        if (!presetId.matches(PRESET_ID)) return
        if (!isAllowedImportOrigin(serverOrigin)) return
        importToast("importLoading")
        lifecycleScope.launch {
            // Logged (path only) and slowed by the dev "slow network" flag.
            val body = DevTools.fetchPreset(this@MainActivity, serverOrigin, presetId)
            val config = body?.let { withContext(Dispatchers.Default) { store.parseImport(it) } }
            if (config == null) {
                importToast("importLoadFailed")
                return@launch
            }
            val host = ImportFlow.hostOf(serverOrigin).ifEmpty { serverOrigin }
            confirmImport(config, source = host, foreign = foreign, remember = serverOrigin to presetId)
        }
    }

    fun onConfigImported(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
        refreshAll()
        navigateToTab(0)
    }

    fun refreshAll() {
        StudentPlannerWidgetProvider.requestUpdate(this)
        supportFragmentManager.fragments.forEach { (it as? Refreshable)?.refresh() }
    }
    fun importFromClipboard() {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val text = cm.primaryClip?.getItemAt(0)?.text?.toString()
        if (text.isNullOrBlank()) {
            Toast.makeText(this, AppStrings.t(store.language, "clipboardEmpty"), Toast.LENGTH_SHORT).show()
            return
        }
        if (store.importAny(text)) {
            handleImported(true, "importedClipboard")
        } else {
            Toast.makeText(this, AppStrings.t(store.language, "importFailed"), Toast.LENGTH_SHORT).show()
        }
    }

    fun importFromFile() {
        filePicker.launch(arrayOf("*/*"))
    }

    fun loadDemoSchedule() {
        if (store.importFromJson(ConfigStore.buildDemoConfigJson())) {
            onConfigImported("Демо-розклад активовано")
        }
    }

    fun openAppearanceSettings() {
        startActivity(Intent(this, AppearanceActivity::class.java))
    }

    fun openDevTools() {
        startActivity(Intent(this, DevToolsActivity::class.java))
    }

    fun pinWidgetToHomeScreen() {
        val appWidgetManager = AppWidgetManager.getInstance(this)
        val provider = ComponentName(this, StudentPlannerWidgetProvider::class.java)
        if (appWidgetManager.isRequestPinAppWidgetSupported) {
            val accepted = appWidgetManager.requestPinAppWidget(provider, null, null)
            if (!accepted) {
                importToast("pinWidgetHint")
            }
        } else {
            importToast("pinWidgetHint")
        }
    }

    fun sharePreset() {
        val code = store.exportPresetCode()
        if (code.isBlank()) {
            Toast.makeText(this, AppStrings.t(store.language, "noConfig"), Toast.LENGTH_SHORT).show()
            return
        }
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("preset", code))
        Toast.makeText(this, AppStrings.t(store.language, "presetCopied"), Toast.LENGTH_SHORT).show()
    }

    fun exportConfig() {
        val json = store.exportConfigJson()
        if (json.isNullOrBlank()) {
            Toast.makeText(this, AppStrings.t(store.language, "noConfig"), Toast.LENGTH_SHORT).show()
            return
        }
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "application/json"
            putExtra(Intent.EXTRA_TEXT, json)
        }
        startActivity(Intent.createChooser(shareIntent, AppStrings.t(store.language, "exportConfig")))
    }

    fun chooseBackgroundPhoto() {
        backgroundPicker.launch(arrayOf("image/*"))
    }

    fun clearBackgroundPhoto() {
        val uri = store.backgroundImageUri
        if (uri.isNotBlank()) {
            try {
                contentResolver.releasePersistableUriPermission(
                    Uri.parse(uri),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION
                )
            } catch (error: SecurityException) {
                DevTools.warn("MainActivity", "Background photo permission was already unavailable", error)
            } catch (error: IllegalArgumentException) {
                DevTools.warn("MainActivity", "Stored background photo URI is invalid", error)
            }
        }
        store.backgroundImageUri = ""
        StudentPlannerWidgetProvider.requestUpdate(this)
        refreshTabsExcept(null)
    }

    fun onLanguageChanged() {
        rebuildTabs()
        refreshTabsExcept(null)
        renderUpdateBanner()
        // Reminder texts follow the language.
        Reminders.reschedule(this, showDue = false)
    }

    private var navOverlap = 0

    private fun applyAppChrome() {
        if (store.appStyle != "apple") return
        val nav = binding.bottomNav
        // iOS-style tab bar matching the Mini App .nav: full width, translucent page
        // background, hairline separator on top, no Material indicator pill or ripple.
        nav.background = ContextCompat.getDrawable(this, R.drawable.sp_nav_bg)
        nav.elevation = 0f
        nav.isItemActiveIndicatorEnabled = false
        nav.itemRippleColor = null
        val itemColors = ContextCompat.getColorStateList(this, R.color.sp_nav_item)
        nav.itemIconTintList = itemColors
        nav.itemTextColor = itemColors
        nav.setItemTextAppearanceActive(R.style.SP_TabLabel)
        nav.setItemTextAppearanceInactive(R.style.SP_TabLabel)
        nav.itemIconSize = UiStyle.dp(this, 24f)
        nav.minimumHeight = UiStyle.dp(this, 56f)
        nav.itemPaddingTop = UiStyle.dp(this, 7f)
        nav.itemPaddingBottom = UiStyle.dp(this, 5f)
    }

    /**
     * Edge-to-edge layout: the status bar inset pads the root, the gesture/3-button
     * navigation inset pads the tab bar, and every page gets bottom padding equal to the
     * tab bar height so its last item can scroll clear of it.
     */
    private fun applyWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { root, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val imeVisible = insets.isVisible(WindowInsetsCompat.Type.ime())
            val imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom
            root.setPadding(bars.left, bars.top, bars.right, if (imeVisible) imeBottom else 0)
            binding.bottomNav.updatePadding(bottom = if (imeVisible) 0 else bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        binding.bottomNav.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> binding.root.post { updateNavOverlap() } }
        binding.updateBanner.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> binding.root.post { updateNavOverlap() } }
        supportFragmentManager.registerFragmentLifecycleCallbacks(
            object : FragmentManager.FragmentLifecycleCallbacks() {
                override fun onFragmentViewCreated(fm: FragmentManager, f: Fragment, v: View, savedInstanceState: Bundle?) {
                    applyNavOverlap(v)
                }
            },
            false
        )
    }

    /** The tab bar, plus the update banner while it shows, covers the bottom of every page. */
    private fun updateNavOverlap() {
        val banner = binding.updateBanner
        val bannerSpace = if (banner.visibility == View.VISIBLE) {
            banner.height + (banner.layoutParams as ViewGroup.MarginLayoutParams).bottomMargin
        } else 0
        val overlap = binding.bottomNav.height + bannerSpace
        if (overlap == navOverlap) return
        navOverlap = overlap
        supportFragmentManager.fragments.forEach { fragment -> fragment.view?.let(::applyNavOverlap) }
    }

    private fun applyNavOverlap(root: View) {
        val page = root.findViewById<View>(R.id.page_scroll) ?: root
        val base = page.getTag(R.id.sp_base_padding_bottom) as? Int
            ?: page.paddingBottom.also { page.setTag(R.id.sp_base_padding_bottom, it) }
        page.updatePadding(bottom = base + navOverlap)
        root.findViewById<View>(R.id.cancelled_bar)?.updateLayoutParams<ViewGroup.MarginLayoutParams> {
            bottomMargin = navOverlap + UiStyle.dp(this@MainActivity, 10f)
        }
    }

    private fun rebuildTabs() {
        binding.bottomNav.menu.findItem(R.id.nav_schedule)?.title = tabTitle(0)
        binding.bottomNav.menu.findItem(R.id.nav_tasks)?.title = tabTitle(1)
        binding.bottomNav.menu.findItem(R.id.nav_grades)?.title = tabTitle(2)
        binding.bottomNav.menu.findItem(R.id.nav_design)?.title = tabTitle(3)
    }

    fun refreshTabsExcept(except: Fragment?) {
        supportFragmentManager.fragments.forEach { fragment ->
            if (fragment !== except) (fragment as? Refreshable)?.refresh()
        }
    }

    private class PagerAdapter(fa: FragmentActivity) : FragmentStateAdapter(fa) {
        override fun getItemCount() = 5
        override fun createFragment(position: Int): Fragment = when (position) {
            0 -> ScheduleFragment()
            1 -> TasksFragment()
            2 -> GradesFragment()
            3 -> DesignFragment()
            else -> StatsFragment()
        }
    }

    companion object {
        private const val STATE_BANNER_HIDDEN = "update_banner_hidden"
        const val EXTRA_TAB = "extra_tab"
        private const val DESIGN_TAB = 3
        private const val MAX_IMPORT_BYTES = 2 * 1024 * 1024
        private const val UNDO_DURATION_MS = 8000
        private const val PENDING_IMPORT_FILE = "pending-import.json"
        private const val STATE_PENDING_IMPORT = "pending_import"
        private const val STATE_DOWNLOAD_SERVER = "pending_download_server"
        private const val STATE_DOWNLOAD_PRESET = "pending_download_preset"
        private val PRESET_ID = Regex("[A-Za-z0-9_-]{4,32}")
    }
}

interface Refreshable {
    fun refresh()
}

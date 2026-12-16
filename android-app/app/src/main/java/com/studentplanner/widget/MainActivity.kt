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
import com.studentplanner.widget.databinding.ActivityMainBinding
import kotlinx.coroutines.launch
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
        if (uri != null) importFromUri(uri)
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

    private fun importFromUri(uri: Uri) {
        try {
            val stream = contentResolver.openInputStream(uri)
            if (stream == null) {
                Toast.makeText(this, "Не вдалося відкрити файл", Toast.LENGTH_SHORT).show()
                return
            }
            val text = stream.use { readLimitedText(it) }
            if (store.importAny(text)) {
                handleImported(true, "imported")
            } else {
                Toast.makeText(this, "Не вдалося розпізнати JSON у файлі", Toast.LENGTH_SHORT).show()
            }
        } catch (e: Exception) {
            Toast.makeText(this, "Помилка читання файлу", Toast.LENGTH_SHORT).show()
        }
    }

    private val backgroundPicker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            store.backgroundImageUri = uri.toString()
            StudentPlannerWidgetProvider.requestUpdate(this)
            refreshTabsExcept(null)
        } catch (e: Exception) {
            Toast.makeText(this, "Не вдалося застосувати фото: ${e.message}", Toast.LENGTH_SHORT).show()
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

        handleIntent(intent)
        handleWidgetDate(intent)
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
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        // Turning the screen recreates the activity: a closed strip stays closed.
        outState.putString(STATE_BANNER_HIDDEN, bannerHiddenFor)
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
                importFromUri(streamUri)
                return
            }
            val sharedText = intent.getStringExtra(Intent.EXTRA_TEXT)
            if (!sharedText.isNullOrBlank()) {
                if (store.importAny(sharedText)) {
                    onConfigImported("Розклад імпортовано")
                } else {
                    Toast.makeText(this, "Не вдалося розпізнати конфігурацію", Toast.LENGTH_SHORT).show()
                }
                return
            }
        }

        val data = intent.data ?: return
        if (data.scheme == "studentplanner" && data.host == "import") {
            val presetId = data.getQueryParameter("id")?.trim().orEmpty()
            val server = data.getQueryParameter("server")?.trim().orEmpty()
            if (presetId.isNotEmpty() && isAllowedImportOrigin(server)) {
                fetchRemotePreset(server.trimEnd('/'), presetId)
                return
            }

            val encoded = data.getQueryParameter("data") ?: return
            intent.data = null
            try {
                val json = String(
                    Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_WRAP),
                    Charsets.UTF_8
                )
                handleImported(store.importAny(json), "importedDeeplink")
            } catch (_: Exception) {
                Toast.makeText(this, AppStrings.t(store.language, "importFailed"), Toast.LENGTH_SHORT).show()
            }
        } else if (data.scheme == "content" || data.scheme == "file") {
            importFromUri(data)
        }
    }

    private fun handleImported(ok: Boolean, successKey: String) {
        val lang = store.language
        if (ok) {
            Toast.makeText(this, AppStrings.t(lang, successKey), Toast.LENGTH_SHORT).show()
            StudentPlannerWidgetProvider.requestUpdate(this)
            rebuildTabs()
            refreshTabsExcept(null)
        } else {
            Toast.makeText(this, AppStrings.t(lang, "importFailed"), Toast.LENGTH_SHORT).show()
        }
    }

    private fun isAllowedImportOrigin(origin: String): Boolean = DevTools.isAllowedOrigin(origin)

    private fun fetchRemotePreset(serverOrigin: String, presetId: String) {
        if (!presetId.matches(Regex("[A-Za-z0-9_-]{4,32}"))) return
        if (!isAllowedImportOrigin(serverOrigin)) return
        Toast.makeText(this, "Завантажую розклад…", Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            // Logged (path only) and slowed by the dev "slow network" flag.
            val body = DevTools.fetchPreset(this@MainActivity, serverOrigin, presetId)
            if (body != null && store.importAny(body)) {
                // Remembered so the dev panel can ping this server and re-sync.
                DevTools.rememberImport(this@MainActivity, serverOrigin, presetId)
                onConfigImported("Розклад завантажено в 1 дотик")
            } else {
                Toast.makeText(this@MainActivity, "Не вдалося завантажити. Відкрий .json файл із бота.", Toast.LENGTH_LONG).show()
            }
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
                Toast.makeText(this, "Додай віджет через довгий натиск на робочому столі → Віджети", Toast.LENGTH_LONG).show()
            }
        } else {
            Toast.makeText(this, "Затисни робочий стіл → Віджети → Student Planner", Toast.LENGTH_LONG).show()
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
    }
}

interface Refreshable {
    fun refresh()
}

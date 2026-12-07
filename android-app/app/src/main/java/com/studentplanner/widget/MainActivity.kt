package com.studentplanner.widget

import android.appwidget.AppWidgetManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.util.Log
import android.view.ViewGroup
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.IntentCompat
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.lifecycleScope
import androidx.viewpager2.adapter.FragmentStateAdapter
import androidx.viewpager2.widget.ViewPager2
import com.studentplanner.widget.databinding.ActivityMainBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.time.LocalDate

class MainActivity : AppCompatActivity() {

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
        val savedStyle = getSharedPreferences(ConfigStore.PREFERENCES_NAME, MODE_PRIVATE)
            .getString(ConfigStore.APP_STYLE_KEY, "apple")
        setTheme(
            if (savedStyle == "classic") R.style.Theme_StudentPlanner_Classic
            else R.style.Theme_StudentPlanner
        )
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        store = ConfigStore(this)
        viewPager = binding.viewPager
        applyAppChrome()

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
            }
        })
        binding.bottomNav.setOnItemSelectedListener { item ->
            val index = navIds.indexOf(item.itemId)
            if (index >= 0 && binding.viewPager.currentItem != index) {
                binding.viewPager.setCurrentItem(index, true)
            }
            index >= 0
        }
        rebuildTabs()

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
        binding.viewPager.setCurrentItem(clamped, true)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val tab = intent.getIntExtra(EXTRA_TAB, -1)
        if (tab in 0..3) {
            navigateToTab(tab)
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

    private fun isAllowedImportOrigin(origin: String): Boolean {
        if (origin.startsWith("https://")) return true
        // Cleartext is only allowed for local development hosts.
        return origin.startsWith("http://127.0.0.1") ||
            origin.startsWith("http://localhost") ||
            origin.startsWith("http://10.0.2.2")
    }

    private fun fetchRemotePreset(serverOrigin: String, presetId: String) {
        if (!presetId.matches(Regex("[A-Za-z0-9_-]{4,32}"))) return
        if (!isAllowedImportOrigin(serverOrigin)) return
        Toast.makeText(this, "Завантажую розклад…", Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val body = withContext(Dispatchers.IO) {
                try {
                    val conn = (URL("$serverOrigin/api/preset/$presetId").openConnection() as HttpURLConnection).apply {
                        connectTimeout = 10000
                        readTimeout = 10000
                        instanceFollowRedirects = false
                    }
                    if (conn.responseCode in 200..299 && conn.contentLengthLong <= MAX_IMPORT_BYTES) {
                        conn.inputStream.use { readLimitedText(it) }
                    } else null
                } catch (_: Exception) {
                    null
                }
            }
            if (body != null && store.importAny(body)) {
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
                Log.w("MainActivity", "Background photo permission was already unavailable", error)
            } catch (error: IllegalArgumentException) {
                Log.w("MainActivity", "Stored background photo URI is invalid", error)
            }
        }
        store.backgroundImageUri = ""
        StudentPlannerWidgetProvider.requestUpdate(this)
        refreshTabsExcept(null)
    }

    fun onLanguageChanged() {
        rebuildTabs()
        refreshTabsExcept(null)
    }

    private fun applyAppChrome() {
        if (store.appStyle != "apple") return
        val params = binding.bottomNav.layoutParams as? ViewGroup.MarginLayoutParams ?: return
        val inset = UiStyle.dp(this, 12f)
        params.marginStart = inset
        params.marginEnd = inset
        params.bottomMargin = UiStyle.dp(this, 8f)
        binding.bottomNav.layoutParams = params
        binding.bottomNav.background = UiStyle.roundedBox(
            this,
            UiStyle.attrColor(this, com.google.android.material.R.attr.colorSurface, Color.WHITE),
            radiusDp = 24f,
            strokeColor = UiStyle.attrColor(this, com.google.android.material.R.attr.colorOutline, Color.LTGRAY)
        )
        binding.bottomNav.elevation = UiStyle.dpF(this, 6f)
        binding.bottomNav.clipToOutline = true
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
        const val EXTRA_TAB = "extra_tab"
        private const val MAX_IMPORT_BYTES = 2 * 1024 * 1024
    }
}

interface Refreshable {
    fun refresh()
}

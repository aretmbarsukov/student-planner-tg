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
import android.util.Log
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.viewpager2.adapter.FragmentStateAdapter
import com.google.android.material.tabs.TabLayout
import com.google.android.material.tabs.TabLayoutMediator
import com.google.android.material.tabs.TabLayoutMediator.TabConfigurationStrategy
import androidx.viewpager2.widget.ViewPager2
import java.nio.charset.Charset
import java.time.LocalDate

class MainActivity : AppCompatActivity() {

    private lateinit var viewPager: ViewPager2
    private lateinit var tabLayout: TabLayout
    private var tabMediator: TabLayoutMediator? = null
    lateinit var store: ConfigStore
        private set

    private val filePicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            contentResolver.openInputStream(uri)?.use { stream ->
                val text = stream.bufferedReader(Charset.forName("UTF-8")).readText()
                handleImported(store.importFromJson(text), "imported")
            }
        } catch (e: Exception) {
            Toast.makeText(this, "Error: ${e.message}", Toast.LENGTH_SHORT).show()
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
            Toast.makeText(this, "Error: ${e.message}", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        store = ConfigStore(this)
        viewPager = findViewById(R.id.viewPager)
        tabLayout = findViewById(R.id.tabLayout)

        viewPager.adapter = PagerAdapter(this)
        tabMediator = TabLayoutMediator(tabLayout, viewPager, TabConfigurationStrategy { tab, position ->
            tab.text = tabTitle(position)
        }).also { it.attach() }
        tabLayout.isTabIndicatorFullWidth = false

        val widgetProvider = ComponentName(this, StudentPlannerWidgetProvider::class.java)
        if (AppWidgetManager.getInstance(this).getAppWidgetIds(widgetProvider).isNotEmpty()) {
            WidgetRefreshWorker.schedule(this)
        }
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

    private fun handleIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "studentplanner" && data.host == "import") {
            val encoded = data.getQueryParameter("data") ?: return
            intent.data = null
            try {
                val json = String(
                    Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_WRAP),
                    Charsets.UTF_8
                )
                handleImported(store.importFromJson(json), "importedDeeplink")
            } catch (_: Exception) {
                Toast.makeText(this, AppStrings.t(store.language, "importFailed"), Toast.LENGTH_SHORT).show()
            }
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

    fun importFromClipboard() {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val text = cm.primaryClip?.getItemAt(0)?.text?.toString()
        if (text.isNullOrBlank()) {
            Toast.makeText(this, AppStrings.t(store.language, "clipboardEmpty"), Toast.LENGTH_SHORT).show()
            return
        }
        val ok = store.importFromJson(text)
        if (ok) {
            Toast.makeText(this, AppStrings.t(store.language, "importedClipboard"), Toast.LENGTH_SHORT).show()
            StudentPlannerWidgetProvider.requestUpdate(this)
            rebuildTabs()
            refreshTabsExcept(null)
        } else {
            Toast.makeText(this, AppStrings.t(store.language, "importFailed"), Toast.LENGTH_SHORT).show()
        }
    }

    fun importFromFile() {
        filePicker.launch("application/json")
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

    private fun rebuildTabs() {
        for (position in 0 until (viewPager.adapter?.itemCount ?: 0)) {
            tabLayout.getTabAt(position)?.text = tabTitle(position)
        }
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
}

interface Refreshable {
    fun refresh()
}

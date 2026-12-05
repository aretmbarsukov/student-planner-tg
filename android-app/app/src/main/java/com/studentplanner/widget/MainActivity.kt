package com.studentplanner.widget

import android.content.ClipData
import android.content.ClipboardManager
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.fragment.app.Fragment
import androidx.fragment.app.FragmentActivity
import androidx.viewpager2.adapter.FragmentStateAdapter
import com.google.android.material.tabs.TabLayoutMediator
import com.studentplanner.widget.databinding.ActivityMainBinding
import java.nio.charset.Charset

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    lateinit var store: ConfigStore
        private set

    private val filePicker = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            contentResolver.openInputStream(uri)?.use { stream ->
                val text = stream.bufferedReader(Charset.forName("UTF-8")).readText()
                if (store.importFromJson(text)) {
                    Toast.makeText(this, "Імпортовано", Toast.LENGTH_SHORT).show()
                    StudentPlannerWidgetProvider.requestUpdate(this)
                    supportFragmentManager.fragments.forEach { (it as? Refreshable)?.refresh() }
                } else {
                    Toast.makeText(this, "Невірний JSON", Toast.LENGTH_SHORT).show()
                }
            }
        } catch (e: Exception) {
            Toast.makeText(this, "Помилка: ${e.message}", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        store = ConfigStore(this)
        val widgetProvider = ComponentName(this, StudentPlannerWidgetProvider::class.java)
        if (AppWidgetManager.getInstance(this).getAppWidgetIds(widgetProvider).isNotEmpty()) {
            WidgetRefreshWorker.schedule(this)
        }

        binding.viewPager.adapter = PagerAdapter(this)
        TabLayoutMediator(binding.tabLayout, binding.viewPager) { tab, position ->
            tab.text = when (position) {
                0 -> getString(R.string.tab_schedule)
                1 -> getString(R.string.tab_tasks)
                2 -> getString(R.string.tab_grades)
                else -> getString(R.string.tab_design)
            }
        }.attach()

        handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme == "studentplanner" && data.host == "import") {
            val encoded = data.getQueryParameter("data") ?: return
            try {
                val json = String(Base64.decode(encoded, Base64.URL_SAFE or Base64.NO_WRAP), Charsets.UTF_8)
                if (store.importFromJson(json)) {
                    Toast.makeText(this, "Імпортовано з deep link", Toast.LENGTH_SHORT).show()
                    StudentPlannerWidgetProvider.requestUpdate(this)
                }
            } catch (e: Exception) {
                Toast.makeText(this, "Помилка deep link", Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun importFromClipboard() {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val text = cm.primaryClip?.getItemAt(0)?.text?.toString()
        if (text.isNullOrBlank()) {
            Toast.makeText(this, "Буфер порожній", Toast.LENGTH_SHORT).show()
            return
        }
        if (store.importFromJson(text)) {
            Toast.makeText(this, "Імпортовано з буфера", Toast.LENGTH_SHORT).show()
            StudentPlannerWidgetProvider.requestUpdate(this)
            supportFragmentManager.fragments.forEach { (it as? Refreshable)?.refresh() }
        } else {
            Toast.makeText(this, "Невірний JSON у буфері", Toast.LENGTH_SHORT).show()
        }
    }

    fun importFromFile() {
        filePicker.launch("application/json")
    }

    fun sharePreset() {
        val code = store.exportPresetCode()
        if (code.isBlank()) {
            Toast.makeText(this, "Немає конфігурації", Toast.LENGTH_SHORT).show()
            return
        }
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("preset", code))
        Toast.makeText(this, "Код пресету скопійовано", Toast.LENGTH_SHORT).show()
    }

    private class PagerAdapter(fa: FragmentActivity) : FragmentStateAdapter(fa) {
        override fun getItemCount() = 4
        override fun createFragment(position: Int): Fragment = when (position) {
            0 -> ScheduleFragment()
            1 -> TasksFragment()
            2 -> GradesFragment()
            else -> DesignFragment()
        }
    }
}

interface Refreshable {
    fun refresh()
}

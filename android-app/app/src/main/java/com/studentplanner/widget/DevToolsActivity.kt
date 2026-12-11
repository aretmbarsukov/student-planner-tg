package com.studentplanner.widget

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.os.Bundle
import android.os.PersistableBundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import com.google.android.material.button.MaterialButton
import com.google.android.material.materialswitch.MaterialSwitch
import kotlinx.coroutines.launch
import java.time.Instant

/**
 * Developer tools, opened by tapping the version line in "Design" 5 times.
 * Tabs: diagnostics (log, server, info), data (prefs/cache inspector, mock data),
 * flags (grid, outlines, slow network) and service (report, hard reset).
 * Styled like AppearanceActivity: 16dp cards, 12dp buttons, accent, iOS controls.
 */
class DevToolsActivity : ThemedActivity() {

    private lateinit var appearance: AppearancePrefs
    private lateinit var store: ConfigStore
    private lateinit var tabsHost: LinearLayout
    private lateinit var container: LinearLayout
    private val lang: String get() = store.language

    private var tab = "diag"
    private var logFilter = "all"
    private var logText = ""
    private var logList: LinearLayout? = null
    private var unsubscribeLog: (() -> Unit)? = null
    private var logRefreshQueued = false
    private var pingText: String? = null
    private var pingOk: Boolean? = null
    private var busy = mutableSetOf<String>()
    private var openPrefsFile: String? = null
    private var openPrefsKey: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_dev_tools)
        appearance = AppearancePrefs(this)
        store = ConfigStore(this)
        tabsHost = findViewById(R.id.dev_tabs)
        container = findViewById(R.id.dev_container)
        tab = savedInstanceState?.getString(STATE_TAB) ?: "diag"

        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.dev_root)) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            view.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        findViewById<TextView>(R.id.dev_back).apply {
            text = "‹ " + AppStrings.t(lang, "apBack")
            setOnClickListener { finish() }
        }
        findViewById<TextView>(R.id.dev_title).text = "🛠 " + AppStrings.t(lang, "devTitle")
        render()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(STATE_TAB, tab)
    }

    override fun onStart() {
        super.onStart()
        // Live log: re-render only the list, at most once per frame.
        unsubscribeLog = DevTools.log.subscribe {
            if (logRefreshQueued) return@subscribe
            logRefreshQueued = true
            container.post {
                logRefreshQueued = false
                renderLogList()
            }
        }
    }

    override fun onStop() {
        unsubscribeLog?.invoke()
        unsubscribeLog = null
        super.onStop()
    }

    // ---- Render ---------------------------------------------------------------------

    private fun render() {
        tabsHost.removeAllViews()
        tabsHost.addView(UiKit.segmented(
            this,
            TABS.map { (id, icon) -> id to (icon to AppStrings.t(lang, "devTab_$id")) },
            tab,
            accentColor()
        ) { value -> tab = value; render(); findViewById<View>(R.id.dev_scroll).scrollTo(0, 0) })

        container.removeAllViews()
        logList = null
        when (tab) {
            "diag" -> renderDiag()
            "data" -> renderData()
            "flags" -> renderFlags()
            else -> renderService()
        }
    }

    private fun renderDiag() {
        // 1. Live log
        section("📜", "devLog", "devLogHint")
        container.addView(UiKit.segmented(
            this,
            DevLogBuffer.FILTERS.map { it to (FILTER_ICONS.getValue(it) to AppStrings.t(lang, "devLogFilter_$it")) },
            logFilter,
            accentColor()
        ) { value -> logFilter = value; render() }, wrap(dp(8)))
        container.addView(EditText(this).apply {
            hint = AppStrings.t(lang, "devLogSearch")
            setText(logText)
            textSize = 14f
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            background = ContextCompat.getDrawable(context, R.drawable.sp_input)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable?) {
                    logText = s?.toString().orEmpty()
                    renderLogList()
                }
            })
        }, wrap(dp(8)))
        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = UiStyle.roundedBox(context, fieldColor(), radiusDp = 12f)
            setPadding(0, dp(4), 0, dp(4))
        }
        // A fixed-height box keeps the page scroll usable while the log grows.
        val scroller = androidx.core.widget.NestedScrollView(this).apply { addView(list) }
        container.addView(scroller, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(260)).apply {
            bottomMargin = dp(8)
        })
        logList = list
        renderLogList()
        buttonRow(
            button("📋 " + AppStrings.t(lang, "devCopy")) {
                copy(DevLogBuffer.format(filteredLogs()).ifEmpty { "—" }, "devlog")
            },
            button("🧹 " + AppStrings.t(lang, "devClear")) { DevTools.log.clear() }
        )

        // 3. Server
        section("📡", "devNetwork", "devNetworkHint")
        val serverCard = card()
        val originInput = EditText(this).apply {
            hint = "https://…"
            setText(DevTools.backendOrigin(context))
            textSize = 14f
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            background = ContextCompat.getDrawable(context, R.drawable.sp_input)
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        serverCard.addView(label(AppStrings.t(lang, "devServerAddress"), 12f, UiKit.secondary(this)), wrap(dp(4)))
        serverCard.addView(originInput, wrap(dp(10)))
        val statusDot = when (pingOk) { true -> GREEN; false -> UiKit.error(this); null -> UiKit.secondary(this) }
        serverCard.addView(statusRow(statusDot, pingText ?: AppStrings.t(lang, "devPingNever")), wrap(0))
        val presetKnown = DevTools.lastPresetId(this) != null
        serverCard.addView(label(
            AppStrings.t(lang, if (presetKnown) "devSyncSourceKnown" else "devSyncSourceNone"), 12f, UiKit.secondary(this)
        ), wrap(0).apply { topMargin = dp(6) })
        container.addView(serverCard, wrap(dp(8)))
        buttonRow(
            button("📶 " + AppStrings.t(lang, "devPing"), enabled = "ping" !in busy) {
                if (!saveOrigin(originInput.text.toString())) return@button
                runBusy("ping") { ping() }
            },
            button("🔄 " + AppStrings.t(lang, "devSync"), primary = true, enabled = "sync" !in busy) {
                saveOrigin(originInput.text.toString(), quietIfEmpty = true)
                runBusy("sync") { sync() }
            }
        )

        // 6. Build & device
        section("ℹ️", "devInfo", "devInfoHint")
        val build = DevInfo.build(this)
        val device = DevInfo.device(this)
        val rows = listOf(
            AppStrings.t(lang, "devInfoVersion") to "${build["versionName"]} (${build["versionCode"]}) · ${build["buildType"]}",
            AppStrings.t(lang, "devInfoDevice") to "${device["manufacturer"]} ${device["model"]}",
            "Android" to "${device["android"]} · ${device["abi"]}",
            AppStrings.t(lang, "devInfoScreen") to device["screen"].toString(),
            AppStrings.t(lang, "devInfoHeap") to "${device["appHeapUsedMb"]} / ${device["appHeapMaxMb"]} MB",
            AppStrings.t(lang, "devInfoRam") to "${device["systemRamAvailMb"]} / ${device["systemRamTotalMb"]} MB" +
                if (device["lowMemory"] == true) " ⚠️" else "",
            AppStrings.t(lang, "devInfoCache") to DevInfo.formatBytes(device["cacheBytes"] as Long),
            AppStrings.t(lang, "devInfoPrefs") to DevInfo.formatBytes(device["prefsBytes"] as Long),
            AppStrings.t(lang, "devInfoFiles") to DevInfo.formatBytes(device["filesBytes"] as Long),
            AppStrings.t(lang, "devInfoWidgets") to device["widgets"].toString(),
            AppStrings.t(lang, "devInfoLanguage") to "$lang · ${device["locale"]}",
            AppStrings.t(lang, "devInfoLogs") to "${DevTools.log.size} / ${DevLogBuffer.LIMIT}",
            AppStrings.t(lang, "devInfoLastCrash") to (DevTools.lastCrash(this) ?: "—")
        )
        container.addView(keyValueCard(rows), wrap(dp(8)))
        buttonRow(button("↻ " + AppStrings.t(lang, "devRefresh")) { render() })
    }

    private fun renderData() {
        // 2. Prefs / cache inspector
        section("🗄", "devStorage", "devStorageHint")
        DevTools.prefsFiles(this).forEach { file -> container.addView(prefsFileCard(file), wrap(dp(8))) }
        val cacheBytes = DevTools.dirSize(cacheDir)
        container.addView(card().apply {
            addView(statusRow(UiKit.secondary(context), "cache/ · ${DevInfo.formatBytes(cacheBytes)}"))
        }, wrap(dp(8)))
        buttonRow(
            button("🧹 " + AppStrings.t(lang, "devClearCache")) {
                DevTools.clearDir(cacheDir)
                DevTools.info("Cache cleared")
                toast(AppStrings.t(lang, "devDone"))
                render()
            }
        )

        // 4. Mock data
        section("🧩", "devMock", "devMockHint")
        val active = DevTools.isMockActive(this)
        container.addView(card().apply {
            addView(statusRow(if (active) GREEN else UiKit.secondary(context),
                AppStrings.t(lang, if (active) "devMockOn" else "devMockOff")))
        }, wrap(dp(8)))
        buttonRow(
            button("✨ " + AppStrings.t(lang, "devMockFill"), primary = true, enabled = !active) {
                val ok = rewritingStore { DevTools.applyMock(this) }
                toast(AppStrings.t(lang, if (ok) "devMockApplied" else "devFailed"))
            },
            button("↺ " + AppStrings.t(lang, "devMockClear"), enabled = active) {
                val ok = rewritingStore { DevTools.restoreMock(this) }
                toast(AppStrings.t(lang, if (ok) "devMockRestored" else "devFailed"))
            }
        )
    }

    private fun renderFlags() {
        // 5. Feature flags
        section("🧪", "devFlags", "devFlagsHint")
        val flags = DevTools.flags(this)
        val box = card().apply { setPadding(dp(14), dp(4), dp(14), dp(4)) }
        toggle(box, "📏 " + AppStrings.t(lang, "devFlag_grid"), AppStrings.t(lang, "devFlagHint_grid"), flags.grid) {
            DevTools.setFlags(this, DevTools.flags(this).copy(grid = it))
        }
        toggle(box, "🔲 " + AppStrings.t(lang, "devFlag_outlines"), AppStrings.t(lang, "devFlagHint_outlines"), flags.outlines) {
            DevTools.setFlags(this, DevTools.flags(this).copy(outlines = it))
        }
        toggle(box, "🐢 " + AppStrings.t(lang, "devFlag_slowNet"), AppStrings.t(lang, "devFlagHint_slowNet"), flags.slowNet) {
            DevTools.setFlags(this, DevTools.flags(this).copy(slowNet = it))
        }
        container.addView(box, wrap(dp(8)))
        if (flags.anyOn) {
            buttonRow(button("⏻ " + AppStrings.t(lang, "devFlagsAllOff")) {
                DevTools.setFlags(this, DevFlags())
                render()
            })
        }
    }

    private fun renderService() {
        // 7. Diagnostic report
        section("🧾", "devReport", "devReportHint")
        buttonRow(
            button("📤 " + AppStrings.t(lang, "devShare"), primary = true) { shareReport() },
            button("📋 " + AppStrings.t(lang, "devCopy")) { copy(buildReport(), "diagnostics") }
        )

        // 8. Hard reset
        section("🧨", "devReset", "devResetHint")
        container.addView(MaterialButton(this, null, R.attr.spButtonSecondaryStyle).apply {
            text = "⚠️  " + AppStrings.t(lang, "devResetButton")
            setTextColor(UiKit.error(context))
            setOnClickListener { confirmHardReset() }
        }, wrap(0))
    }

    // ---- Log ------------------------------------------------------------------------

    private fun filteredLogs(): List<DevLogEntry> = DevLogBuffer.filter(DevTools.log.list(), logFilter, logText)

    private fun renderLogList() {
        val list = logList ?: return
        list.removeAllViews()
        val entries = filteredLogs().takeLast(LOG_RENDER_LIMIT).asReversed()
        if (entries.isEmpty()) {
            list.addView(label(AppStrings.t(lang, "devLogEmpty"), 13f, UiKit.secondary(this)).apply {
                gravity = Gravity.CENTER
                setPadding(dp(12), dp(16), dp(12), dp(16))
            })
            return
        }
        val formatter = java.time.format.DateTimeFormatter.ofPattern("HH:mm:ss").withZone(java.time.ZoneId.systemDefault())
        entries.forEachIndexed { index, entry ->
            if (index > 0) list.addView(divider())
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(dp(10), dp(5), dp(10), dp(5))
            }
            row.addView(View(this).apply {
                setBackgroundColor(when (entry.level) {
                    DevLevel.ERROR -> UiKit.error(context)
                    DevLevel.WARN -> AMBER
                    DevLevel.INFO -> Color.TRANSPARENT
                })
            }, LinearLayout.LayoutParams(dp(3), ViewGroup.LayoutParams.MATCH_PARENT).apply { marginEnd = dp(8) })
            row.addView(TextView(this).apply {
                text = "${formatter.format(Instant.ofEpochMilli(entry.ts))}  ${entry.kind.name.lowercase()}  ${entry.message}"
                textSize = 11.5f
                typeface = Typeface.MONOSPACE
                setTextColor(UiKit.onSurface(context))
                setTextIsSelectable(true)
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            list.addView(row)
        }
    }

    // ---- Server -----------------------------------------------------------------------

    private fun saveOrigin(raw: String, quietIfEmpty: Boolean = false): Boolean {
        val value = raw.trim()
        if (value.isEmpty()) {
            if (!quietIfEmpty) toast(AppStrings.t(lang, "devServerMissing"))
            return false
        }
        if (value == DevTools.backendOrigin(this)) return true
        return DevTools.setBackendOrigin(this, value).also { ok ->
            if (!ok) toast(AppStrings.t(lang, "devServerInvalid"))
        }
    }

    private suspend fun ping() {
        val origin = DevTools.backendOrigin(this)
        if (origin.isEmpty()) return
        val result = DevTools.httpGet(this, "$origin/health", maxBytes = 4096, timeoutMs = 8000)
        pingOk = result.ok
        pingText = if (result.ok) {
            AppStrings.t(lang, "devOnline") + " · ${result.ms} ms"
        } else {
            AppStrings.t(lang, "devOffline") + " · " + (result.error ?: "HTTP ${result.code}")
        }
    }

    private suspend fun sync() {
        val result = DevTools.syncLastPreset(this)
        if (DevTools.backendOrigin(this).isNotEmpty()) ping()
        toast(AppStrings.t(lang, when (result) {
            DevTools.SyncResult.SYNCED -> "devSyncDone"
            DevTools.SyncResult.NO_SOURCE -> "devSyncNoSource"
            DevTools.SyncResult.FAILED -> "devSyncFailed"
        }))
    }

    private fun runBusy(id: String, task: suspend () -> Unit) {
        if (id in busy) return
        busy.add(id)
        render()
        lifecycleScope.launch {
            try {
                task()
            } finally {
                busy.remove(id)
                if (!isFinishing) render()
            }
        }
    }

    // ---- Prefs inspector -----------------------------------------------------------------

    private fun prefsFileCard(file: String): View {
        val prefs = getSharedPreferences(file, Context.MODE_PRIVATE)
        val entries = prefs.all.toSortedMap()
        val box = card().apply { setPadding(dp(12), dp(8), dp(4), dp(8)) }
        val total = entries.entries.sumOf { (k, v) -> (k.length + v.toString().length) * 2 }
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        head.addView(label(file, 14f, UiKit.onSurface(this), bold = true).apply { typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD) },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        head.addView(label("${entries.size} · ${DevInfo.formatBytes(total.toLong())}", 12f, UiKit.secondary(this)))
        head.addView(iconButton("🧹", AppStrings.t(lang, "devClearFile")) {
            confirm(AppStrings.t(lang, "devClearFileConfirm", file)) {
                prefs.edit().clear().commit()
                DevTools.log.add(DevLevel.WARN, DevKind.EVENT, "Prefs cleared: $file")
                afterPrefsChange(file)
            }
        })
        box.addView(head)
        entries.forEach { (key, value) ->
            box.addView(divider())
            val open = openPrefsFile == file && openPrefsKey == key
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            row.addView(TextView(this).apply {
                text = (if (open) "▾ " else "▸ ") + key
                textSize = 12.5f
                typeface = Typeface.MONOSPACE
                maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.MIDDLE
                setTextColor(UiKit.onSurface(context))
                setPadding(0, dp(8), dp(6), dp(8))
                UiStyle.pressable(this)
                setOnClickListener {
                    if (open) { openPrefsFile = null; openPrefsKey = null } else { openPrefsFile = file; openPrefsKey = key }
                    render()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(label("${typeName(value)} · ${DevInfo.formatBytes(((key.length + value.toString().length) * 2).toLong())}", 11f, UiKit.secondary(this)))
            row.addView(iconButton("✕", AppStrings.t(lang, "devDelete")) {
                confirm(AppStrings.t(lang, "devDeleteConfirm", key)) {
                    prefs.edit().remove(key).commit()
                    DevTools.log.add(DevLevel.WARN, DevKind.EVENT, "Prefs key removed: $file/$key")
                    afterPrefsChange(file)
                }
            })
            box.addView(row)
            if (open) {
                box.addView(TextView(this).apply {
                    text = DevRedact.preview(key, value)
                    textSize = 11f
                    typeface = Typeface.MONOSPACE
                    setTextIsSelectable(true)
                    setTextColor(UiKit.onSurface(context))
                    background = UiStyle.roundedBox(context, fieldColor(), radiusDp = 10f)
                    setPadding(dp(10), dp(8), dp(10), dp(8))
                }, wrap(dp(8)).apply { marginEnd = dp(8) })
            }
        }
        return box
    }

    private fun afterPrefsChange(file: String) {
        if (file == ConfigStore.PREFERENCES_NAME) StudentPlannerWidgetProvider.requestUpdate(this)
        // Flags removed by hand must also clear the overlays.
        DevTools.setFlags(this, DevTools.flags(this))
        openPrefsKey = null
        // Appearance prefs and the schedule store (app_style) drive the theme of every screen.
        if (file == AppearancePrefs.PREFS_NAME || file == ConfigStore.PREFERENCES_NAME) {
            applyAppearanceChange()
        } else {
            render()
        }
    }

    /** Runs a schedule-store rewrite (mock data) and rebuilds the screens that show it. */
    private fun rewritingStore(action: () -> Boolean): Boolean {
        val styleBefore = store.appStyle
        val ok = action()
        if (store.appStyle != styleBefore) {
            applyAppearanceChange()
        } else {
            // Same theme: other screens still rebuild to show the new data.
            appearance.markChanged()
            render()
        }
        return ok
    }

    /**
     * Theme inputs changed behind AppearancePrefs' setters: bump the change token so
     * screens in the back stack rebuild, follow the night mode, and rebuild this one.
     */
    private fun applyAppearanceChange() {
        appearance.markChanged()
        val before = AppCompatDelegate.getDefaultNightMode()
        appearance.applyNightMode()
        // A night-mode switch already recreates every open screen.
        if (AppCompatDelegate.getDefaultNightMode() == before) recreate()
    }

    private fun typeName(value: Any?): String = when (value) {
        is String -> "str"
        is Boolean -> "bool"
        is Int -> "int"
        is Long -> "long"
        is Float -> "float"
        is Set<*> -> "set"
        else -> "?"
    }

    // ---- Report / reset ---------------------------------------------------------------------

    private fun buildReport(): String = DevReport.build(
        generatedAt = Instant.now().toString(),
        build = DevInfo.build(this),
        device = DevInfo.device(this),
        backend = DevTools.backendOrigin(this),
        flags = DevTools.flags(this),
        appearance = linkedMapOf(
            "accent" to appearance.accent,
            "theme" to appearance.theme,
            "cardStyle" to appearance.cardStyle,
            "radius" to appearance.radius,
            "density" to appearance.density,
            "textSize" to appearance.textSize,
            "appStyle" to store.appStyle,
            "language" to lang
        ),
        prefs = DevTools.prefsSummary(this),
        schedule = DevReport.summarizeConfig(store.rawConfig, store.getTasks().size),
        mockActive = DevTools.isMockActive(this),
        lastCrash = DevTools.lastCrash(this),
        logs = DevTools.log.list()
    )

    private fun shareReport() {
        val text = buildReport()
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, "Student Planner diagnostics")
            putExtra(Intent.EXTRA_TEXT, text)
        }
        DevTools.info("Report shared (${text.length} chars)")
        startActivity(Intent.createChooser(intent, AppStrings.t(lang, "devReport")))
    }

    private fun confirmHardReset() {
        AlertDialog.Builder(this)
            .setTitle(AppStrings.t(lang, "devReset"))
            .setMessage(AppStrings.t(lang, "devResetConfirm"))
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .setPositiveButton(AppStrings.t(lang, "devResetYes")) { _, _ ->
                // Night mode follows the cleared appearance prefs on restart.
                DevTools.hardReset(this)
                AppearancePrefs(this).applyNightMode()
            }
            .show()
    }

    // ---- UI helpers (Appearance screen look) --------------------------------------------------

    private fun section(icon: String, titleKey: String, hintKey: String) {
        container.addView(UiKit.sectionHeader(this, icon, AppStrings.t(lang, titleKey), accentColor()),
            wrap(dp(2)).apply { topMargin = if (container.childCount == 0) 0 else dp(20) })
        if (appearance.showHints) {
            container.addView(label(AppStrings.t(lang, hintKey), 12.5f, UiKit.secondary(this)).apply {
                setPadding(dp(38), 0, 0, dp(6))
            })
        } else {
            container.addView(View(this), wrap(dp(6)))
        }
    }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = UiStyle.styledCard(context, UiStyle.surfaceColor(context), appearance.radiusDp, appearance.cardStyle)
        setPadding(dp(14), dp(12), dp(14), dp(12))
    }

    private fun keyValueCard(rows: List<Pair<String, String>>): View = card().apply {
        setPadding(dp(14), dp(4), dp(14), dp(4))
        rows.forEachIndexed { index, (key, value) ->
            if (index > 0) addView(divider())
            val row = LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(8), 0, dp(8))
            }
            row.addView(label(key, 13f, UiKit.secondary(context)), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.42f))
            row.addView(label(value, 13f, UiKit.onSurface(context), bold = true).apply { setTextIsSelectable(true) },
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.58f))
            addView(row)
        }
    }

    private fun statusRow(dotColor: Int, text: String): View = LinearLayout(this).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
        addView(View(context).apply {
            background = UiStyle.roundedBox(context, dotColor, radiusDp = 999f)
        }, LinearLayout.LayoutParams(dp(10), dp(10)).apply { marginEnd = dp(8) })
        addView(label(text, 14f, UiKit.onSurface(context), bold = true))
    }

    private fun toggle(parent: LinearLayout, title: String, hint: String, checked: Boolean, onChange: (Boolean) -> Unit) {
        if (parent.childCount > 0) parent.addView(divider())
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, dp(8), 0, dp(8))
        }
        val texts = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        texts.addView(label(title, 14f, UiKit.onSurface(this), bold = true))
        if (appearance.showHints) texts.addView(label(hint, 12f, UiKit.secondary(this)))
        row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(MaterialSwitch(this).apply {
            isChecked = checked
            contentDescription = title
            trackTintList = ColorStateList(
                arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()),
                intArrayOf(accentColor(), ContextCompat.getColor(context, R.color.sp_switch_off))
            )
            setOnCheckedChangeListener { _, value -> onChange(value); render() }
        })
        parent.addView(row)
    }

    private fun button(text: String, primary: Boolean = false, enabled: Boolean = true, onClick: () -> Unit): MaterialButton =
        MaterialButton(this, null, if (primary) R.attr.spButtonPrimaryStyle else R.attr.spButtonSecondaryStyle).apply {
            this.text = text
            isEnabled = enabled
            alpha = if (enabled) 1f else 0.5f
            setOnClickListener { onClick() }
        }

    private fun buttonRow(vararg buttons: MaterialButton) {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        buttons.forEachIndexed { index, button ->
            row.addView(button, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                if (index < buttons.size - 1) marginEnd = dp(8)
            })
        }
        container.addView(row, wrap(dp(4)))
    }

    private fun iconButton(icon: String, description: String, onClick: () -> Unit): TextView = TextView(this).apply {
        text = icon
        textSize = 14f
        gravity = Gravity.CENTER
        contentDescription = description
        setTextColor(UiKit.error(context))
        UiStyle.pressable(this)
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(dp(40), dp(40))
    }

    private fun label(text: String, sizeSp: Float, color: Int, bold: Boolean = false): TextView =
        UiKit.label(this, text, sizeSp, color, bold)

    private fun divider(): View = View(this).apply { setBackgroundColor(UiStyle.outlineColor(context)) }.also {
        it.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 1)
    }

    private fun fieldColor(): Int =
        UiStyle.attrColor(this, com.google.android.material.R.attr.colorSurfaceVariant, Color.LTGRAY)

    private fun confirm(message: String, onYes: () -> Unit) {
        AlertDialog.Builder(this)
            .setMessage(message)
            .setNegativeButton(AppStrings.t(lang, "cancel"), null)
            .setPositiveButton(AppStrings.t(lang, "devDelete")) { _, _ -> onYes() }
            .show()
    }

    private fun copy(text: String, label: String) {
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = ClipData.newPlainText(label, text)
        // Keep diagnostics out of the clipboard preview on Android 13+.
        if (Build.VERSION.SDK_INT >= 33) {
            clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
        }
        clipboard.setPrimaryClip(clip)
        toast(AppStrings.t(lang, "devCopied"))
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_SHORT).show()

    private fun wrap(bottomMargin: Int): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            this.bottomMargin = bottomMargin
        }

    private fun dp(value: Int): Int = UiStyle.dp(this, value.toFloat())

    companion object {
        private const val STATE_TAB = "dev_tab"
        private const val LOG_RENDER_LIMIT = 150
        private val TABS = listOf("diag" to "🔎", "data" to "🗄", "flags" to "🧪", "service" to "⚙️")
        private val FILTER_ICONS = mapOf("all" to "≡", "errors" to "⚠️", "net" to "🌐")
        private val GREEN = Color.rgb(0x34, 0xC7, 0x59)
        private val AMBER = Color.rgb(0xF5, 0x9E, 0x0B)
    }
}

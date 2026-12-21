package com.studentplanner.widget

import android.content.Context
import android.content.SharedPreferences
import android.util.Base64
import com.google.gson.Gson
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.JsonPrimitive
import com.google.gson.reflect.TypeToken
import java.time.LocalDate

data class TaskItem(
    val id: String,
    var title: String,
    var subject: String? = null,
    var due: String? = null,
    var dueTime: String? = null,
    var done: Boolean = false,
    var doneDate: String? = null,
    var createdAt: Long = 0L
)

data class Attendance(
    var present: Int = 0,
    var absent: Int = 0
)

data class SubjectExtra(
    var url: String? = null,
    var notes: String? = null,
    var grades: MutableList<Double> = mutableListOf()
)

data class WidgetLayout(
    val heroMode: String = "ring",
    val showStatsRow: Boolean = true,
    val statTiles: List<String> = listOf("tasks", "exams", "load"),
    val leftBlocks: List<String> = listOf("timeline"),
    val rightBlocks: List<String> = listOf("tasks", "exams"),
    val showBreaks: Boolean = true,
    val showRooms: Boolean = true,
    val showTeachers: Boolean = false,
    val showFooter: Boolean = true,
    val lessonsPerDay: Int = -1,
    val widgetSize: String = "auto"
)

private fun JsonObject.child(key: String): JsonObject? =
    if (has(key) && get(key).isJsonObject) getAsJsonObject(key) else null

private fun JsonObject.primitive(key: String): JsonPrimitive? =
    if (has(key) && get(key).isJsonPrimitive) getAsJsonPrimitive(key) else null

/** Null instead of an exception when the stored value is not a number. */
internal fun JsonObject.intOrNull(key: String): Int? = try {
    primitive(key)?.asInt
} catch (_: NumberFormatException) {
    null
}

internal fun JsonObject.doubleOrNull(key: String): Double? = try {
    primitive(key)?.asDouble
} catch (_: NumberFormatException) {
    null
}

/** The default when an older app version stored the same key with another type. */
internal inline fun <T> typedPref(def: T, read: () -> T): T = try {
    read()
} catch (_: ClassCastException) {
    def
}

/**
 * Single source of truth for the imported planner and every local customization.
 *
 * Values are mirrored into `SharedPreferences` and into `settings` of the imported
 * JSON, so the in-app customizer, the home-screen widget and the exported preset
 * always agree.
 */
class ConfigStore(context: Context) {
    private val appContext: Context = context.applicationContext
    private val prefs: SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
    private val gson = Gson()
    private var cachedConfig: JsonObject? = null
    private var cachedJson: String? = null

    var rawConfig: JsonObject?
        get() {
            val s = typedPref(null) { prefs.getString("config_json", null) }
            if (s == null) {
                cachedConfig = null
                cachedJson = null
                return null
            }
            if (s == cachedJson) return cachedConfig
            val parsed = try {
                // Repairs wrong types saved by older versions instead of crashing a tab.
                ConfigSchema.sanitize(JsonParser.parseString(s).asJsonObject)
            } catch (_: Exception) {
                null
            }
            cachedJson = s
            cachedConfig = parsed
            return parsed
        }
        set(value) {
            val json = value?.toString()
            cachedJson = json
            cachedConfig = value
            prefs.edit().putString("config_json", json).apply()
        }

    /** Schedule state for the log after an app update; no personal data. */
    fun storedConfigStatus(): String = when {
        !prefs.contains("config_json") -> "none"
        rawConfig != null -> "ok"
        else -> "unreadable"
    }

    // ---------------------------------------------------------------------
    // Settings (mirrored into the imported config)
    // ---------------------------------------------------------------------

    private fun settingsObject(): JsonObject? = rawConfig?.child("settings")

    private fun layoutObject(): JsonObject? = settingsObject()?.child("layout")

    private fun readSettingString(key: String, def: String): String =
        settingsObject()?.primitive(key)?.asString ?: typedPref(def) { prefs.getString("setting_$key", def) ?: def }

    private fun readSettingBool(key: String, def: Boolean): Boolean {
        val fromConfig = settingsObject()?.primitive(key)?.asBoolean
        return fromConfig ?: typedPref(def) { prefs.getBoolean("setting_$key", def) }
    }

    private fun readSettingInt(key: String, def: Int): Int {
        val fromConfig = settingsObject()?.intOrNull(key)
        return fromConfig ?: typedPref(def) { prefs.getInt("setting_$key", def) }
    }

    private fun readLayoutString(key: String, def: String): String =
        layoutObject()?.primitive(key)?.asString ?: typedPref(def) { prefs.getString("layout_$key", def) ?: def }

    private fun readLayoutBool(key: String, def: Boolean): Boolean =
        layoutObject()?.primitive(key)?.asBoolean ?: typedPref(def) { prefs.getBoolean("layout_$key", def) }

    private fun readLayoutInt(key: String, def: Int): Int =
        layoutObject()?.intOrNull(key) ?: typedPref(def) { prefs.getInt("layout_$key", def) }

    private fun mutateConfig(block: (JsonObject) -> Unit) {
        val cfg = rawConfig ?: return
        block(cfg)
        rawConfig = cfg
    }

    private fun mutateSettings(block: (JsonObject) -> Unit) {
        mutateConfig { cfg ->
            val settings = cfg.child("settings") ?: JsonObject().also { cfg.add("settings", it) }
            block(settings)
        }
    }

    private fun mutateLayout(block: (JsonObject) -> Unit) {
        mutateSettings { settings ->
            val layout = settings.child("layout") ?: JsonObject().also { settings.add("layout", it) }
            block(layout)
        }
    }

    var language: String
        get() = AppStrings.normalize(readSettingString("language", "uk"))
        set(value) {
            val lang = AppStrings.normalize(value)
            prefs.edit().putString("setting_language", lang).apply()
            mutateSettings { it.addProperty("language", lang) }
        }

    var appStyle: String
        get() = prefs.getString(APP_STYLE_KEY, "apple").let { if (it == "classic") "classic" else "apple" }
        set(value) {
            prefs.edit().putString(APP_STYLE_KEY, if (value == "classic") "classic" else "apple").apply()
        }

    var themeId: String
        get() = readSettingString("theme", typedPref("aurora") { prefs.getString("theme_id", "aurora") ?: "aurora" })
        set(value) {
            prefs.edit().putString("theme_id", value).putString("setting_theme", value).apply()
            mutateSettings { it.addProperty("theme", value) }
        }

    /**
     * Tweaks on top of a catalog style (accent, glass, compact, frame, texture). Kept in
     * their own pref too, so a new timetable without tweaks leaves them as they were.
     */
    var styleTweaks: ThemeEngine.Tweaks
        get() {
            val fromConfig = settingsObject()?.get("styleTweaks")?.takeIf { it.isJsonObject }
            val raw = fromConfig ?: typedPref<String?>(null) { prefs.getString(STYLE_TWEAKS_KEY, null) }
                ?.let { runCatching { JsonParser.parseString(it) }.getOrNull() }
            return ThemeEngine.sanitizeTweaks(raw, ThemePack.get())
        }
        set(value) {
            val clean = ThemeEngine.sanitizeTweaks(value.toJson(), ThemePack.get())
            prefs.edit().putString(STYLE_TWEAKS_KEY, clean.toJson().toString()).apply()
            mutateSettings { it.add("styleTweaks", clean.toJson()) }
        }

    val styleTweaksJson: JsonObject get() = styleTweaks.toJson()

    var accent: String
        get() = readSettingString("accent", "blue").let { if (ThemePalettes.ACCENTS.containsKey(it)) it else "blue" }
        set(value) {
            prefs.edit().putString("setting_accent", value).apply()
            mutateSettings { it.addProperty("accent", value) }
        }

    var bgStyle: String
        get() = if (readSettingString("bgStyle", "glow") == "clean") "clean" else "glow"
        set(value) {
            val style = if (value == "clean") "clean" else "glow"
            prefs.edit().putString("setting_bgStyle", style).apply()
            mutateSettings { it.addProperty("bgStyle", style) }
        }

    var backgroundImageUri: String
        get() = typedPref("") { prefs.getString("background_image_uri", "").orEmpty() }
        set(value) {
            prefs.edit().putString("background_image_uri", value).apply()
        }

    var cardRadius: String
        get() = readSettingString("cardRadius", "rounded").let { if (it in listOf("sharp", "rounded", "pill")) it else "rounded" }
        set(value) {
            prefs.edit().putString("setting_cardRadius", value).apply()
            mutateSettings { it.addProperty("cardRadius", value) }
        }

    /** Highest grade: 10, 12, 5 or 100 (see GradeScale). */
    var gradeScale: Int
        get() = GradeScale.of(readSettingInt("gradeScale", GradeScale.DEFAULT))
        set(value) {
            val scale = GradeScale.of(value)
            prefs.edit().putInt("setting_gradeScale", scale).apply()
            mutateSettings { it.addProperty("gradeScale", scale) }
        }

    var gpaTarget: Double
        get() {
            val fromConfig = settingsObject()?.doubleOrNull("gpaTarget")
            return fromConfig ?: typedPref(0.0) { prefs.getFloat("gpa_target", 0f).toDouble() }
        }
        set(value) {
            val clamped = value.coerceIn(0.0, gradeScale.toDouble())
            prefs.edit().putFloat("gpa_target", clamped.toFloat()).apply()
            mutateSettings { it.addProperty("gpaTarget", clamped) }
        }

    var attendanceLimit: Int
        get() = readSettingInt("attendanceLimit", typedPref(3) { prefs.getInt("attendance_limit", 3) }).coerceIn(0, 100)
        set(value) {
            val clamped = value.coerceIn(0, 100)
            prefs.edit().putInt("attendance_limit", clamped).putInt("setting_attendanceLimit", clamped).apply()
            mutateSettings { it.addProperty("attendanceLimit", clamped) }
        }

    var use12Hour: Boolean
        get() = readSettingBool("use12Hour", false)
        set(value) {
            prefs.edit().putBoolean("setting_use12Hour", value).apply()
            mutateSettings { it.addProperty("use12Hour", value) }
        }

    var showBattery: Boolean
        get() = readSettingBool("showBattery", true)
        set(value) {
            prefs.edit().putBoolean("setting_showBattery", value).apply()
            mutateSettings { it.addProperty("showBattery", value) }
        }

    var nightModeTrigger: String
        get() = if (readSettingString("nightModeTrigger", "after_classes") == "fixed_hour") "fixed_hour" else "after_classes"
        set(value) {
            prefs.edit().putString("setting_nightModeTrigger", value).apply()
            mutateSettings { it.addProperty("nightModeTrigger", value) }
        }

    var nightStartHour: Int
        get() = readSettingInt("nightStartHour", 21).coerceIn(17, 23)
        set(value) {
            val clamped = value.coerceIn(17, 23)
            prefs.edit().putInt("setting_nightStartHour", clamped).apply()
            mutateSettings { it.addProperty("nightStartHour", clamped) }
        }

    var morningEndHour: Int
        get() = readSettingInt("morningEndHour", 7).coerceIn(4, 10)
        set(value) {
            val clamped = value.coerceIn(4, 10)
            prefs.edit().putInt("setting_morningEndHour", clamped).apply()
            mutateSettings { it.addProperty("morningEndHour", clamped) }
        }

    var weekendStats: String
        get() = readSettingString("weekendStats", "auto").let { if (it in listOf("auto", "always", "off")) it else "auto" }
        set(value) {
            prefs.edit().putString("setting_weekendStats", value).apply()
            mutateSettings { it.addProperty("weekendStats", value) }
        }

    var weeklyTaskGoal: Int
        get() = readSettingInt("weeklyTaskGoal", 10).coerceIn(1, 100)
        set(value) {
            val clamped = value.coerceIn(1, 100)
            prefs.edit().putInt("setting_weeklyTaskGoal", clamped).apply()
            mutateSettings { it.addProperty("weeklyTaskGoal", clamped) }
        }

    var weeklyStudyGoalHours: Int
        get() = readSettingInt("weeklyStudyGoalHours", 30).coerceIn(1, 80)
        set(value) {
            val clamped = value.coerceIn(1, 80)
            prefs.edit().putInt("setting_weeklyStudyGoalHours", clamped).apply()
            mutateSettings { it.addProperty("weeklyStudyGoalHours", clamped) }
        }

    var debugState: String
        get() = readSettingString("debugState", "").let {
            if (it in listOf("in_lesson", "big_break", "weekend_recap", "exam_tomorrow")) it else ""
        }
        set(value) {
            val state = if (value in listOf("in_lesson", "big_break", "weekend_recap", "exam_tomorrow")) value else ""
            prefs.edit().putString("setting_debugState", state).apply()
            mutateSettings { it.addProperty("debugState", state) }
        }

    // ---------------------------------------------------------------------
    // Widget layout (mirrored into settings.layout of the imported config)
    // ---------------------------------------------------------------------

    private val allBlocks = listOf("timeline", "tasks", "exams", "next_day", "free_windows")
    private val allTiles = listOf("tasks", "exams", "load", "streak", "lessons_left", "gpa", "attendance")

    private fun readLayoutList(key: String, def: List<String>, allowed: List<String>): List<String> {
        val array = layoutObject()?.let { layout ->
            if (layout.has(key) && layout.get(key).isJsonArray) layout.getAsJsonArray(key) else null
        }
        val values = when {
            array != null -> array.mapNotNull { if (it.isJsonPrimitive) it.asString else null }
            prefs.contains("layout_$key") ->
                typedPref(null) { prefs.getString("layout_$key", "") }?.split(",")?.filter { it.isNotBlank() } ?: emptyList()
            else -> null
        } ?: return def
        return values.filter { allowed.contains(it) }.distinct()
    }

    private fun writeLayoutList(key: String, values: List<String>) {
        prefs.edit().putString("layout_$key", values.joinToString(",")).apply()
        mutateLayout { layout ->
            val array = JsonArray()
            values.forEach { array.add(it) }
            layout.add(key, array)
        }
    }

    var heroMode: String
        get() = readLayoutString("heroMode", "ring").let {
            if (it in listOf("ring", "compact", "minimal_text", "hidden")) it else "ring"
        }
        set(value) {
            prefs.edit().putString("layout_heroMode", value).apply()
            mutateLayout { it.addProperty("heroMode", value) }
        }

    var showStatsRow: Boolean
        get() = readLayoutBool("showStatsRow", true)
        set(value) {
            prefs.edit().putBoolean("layout_showStatsRow", value).apply()
            mutateLayout { it.addProperty("showStatsRow", value) }
        }

    var statTiles: List<String>
        get() = readLayoutList("statTiles", listOf("tasks", "exams", "load"), allTiles)
            .ifEmpty { listOf("tasks", "exams", "load") }
            .take(3)
        set(value) {
            val cleaned = value.filter { allTiles.contains(it) }.distinct().take(3)
            val padded = (cleaned + listOf("tasks", "exams", "load")).distinct().take(3)
            writeLayoutList("statTiles", padded)
        }

    var leftBlocks: List<String>
        get() = readLayoutList("leftBlocks", listOf("timeline"), allBlocks)
        set(value) {
            val cleaned = value.filter { allBlocks.contains(it) }.distinct()
            writeLayoutList("leftBlocks", cleaned)
            // A block can only live in one column.
            writeLayoutList("rightBlocks", rightBlocks.filterNot { cleaned.contains(it) })
        }

    var rightBlocks: List<String>
        get() = readLayoutList("rightBlocks", listOf("tasks", "exams"), allBlocks)
            .filterNot { leftBlocks.contains(it) }
        set(value) {
            val cleaned = value.filter { allBlocks.contains(it) }.distinct()
            writeLayoutList("rightBlocks", cleaned)
            writeLayoutList("leftBlocks", leftBlocks.filterNot { cleaned.contains(it) })
        }

    var showBreaks: Boolean
        get() = readLayoutBool("showBreaks", true)
        set(value) {
            prefs.edit().putBoolean("layout_showBreaks", value).apply()
            mutateLayout { it.addProperty("showBreaks", value) }
        }

    var showRooms: Boolean
        get() = readLayoutBool("showRooms", true)
        set(value) {
            prefs.edit().putBoolean("layout_showRooms", value).apply()
            mutateLayout { it.addProperty("showRooms", value) }
        }

    var showTeachers: Boolean
        get() = readLayoutBool("showTeachers", false)
        set(value) {
            prefs.edit().putBoolean("layout_showTeachers", value).apply()
            mutateLayout { it.addProperty("showTeachers", value) }
        }

    var showFooter: Boolean
        get() = readLayoutBool("showFooter", true)
        set(value) {
            prefs.edit().putBoolean("layout_showFooter", value).apply()
            mutateLayout { it.addProperty("showFooter", value) }
        }

    /** -1 = automatic, 0 = every lesson that fits, 1 or 2 = only that many. */
    var lessonsPerDay: Int
        get() = readLayoutInt("lessonsPerDay", -1).coerceIn(-1, 2)
        set(value) {
            val clamped = value.coerceIn(-1, 2)
            prefs.edit().putInt("layout_lessonsPerDay", clamped).apply()
            mutateLayout { it.addProperty("lessonsPerDay", clamped) }
        }

    /** "auto", "2x2", "4x2", "4x4" or "4x6". */
    var widgetSizePreset: String
        get() = readLayoutString("widgetSize", "auto").let {
            if (it in listOf("auto", "2x2", "4x2", "4x4", "4x6")) it else "auto"
        }
        set(value) {
            prefs.edit().putString("layout_widgetSize", value).apply()
            mutateLayout { it.addProperty("widgetSize", value) }
        }

    fun layoutSnapshot(): WidgetLayout = WidgetLayout(
        heroMode = heroMode,
        showStatsRow = showStatsRow,
        statTiles = statTiles,
        leftBlocks = leftBlocks,
        rightBlocks = rightBlocks,
        showBreaks = showBreaks,
        showRooms = showRooms,
        showTeachers = showTeachers,
        showFooter = showFooter,
        lessonsPerDay = lessonsPerDay,
        widgetSize = widgetSizePreset
    )

    // ---------------------------------------------------------------------
    // Widget day navigation
    // ---------------------------------------------------------------------

    fun widgetDate(appWidgetId: Int): LocalDate? {
        val raw = typedPref(null) { prefs.getString("widget_date_$appWidgetId", null) } ?: return null
        return try {
            LocalDate.parse(raw)
        } catch (_: Exception) {
            null
        }
    }

    fun setWidgetDate(appWidgetId: Int, date: LocalDate?) {
        prefs.edit().apply {
            if (date == null) remove("widget_date_$appWidgetId")
            else putString("widget_date_$appWidgetId", date.toString())
        }.apply()
    }

    var scheduleDate: LocalDate?
        get() {
            val raw = prefs.getString("schedule_date", null) ?: return null
            return try {
                LocalDate.parse(raw)
            } catch (_: Exception) {
                null
            }
        }
        set(value) {
            prefs.edit().apply {
                if (value == null) remove("schedule_date") else putString("schedule_date", value.toString())
            }.apply()
        }

    // ---------------------------------------------------------------------
    // Local data
    // ---------------------------------------------------------------------

    var attendance: Attendance
        get() = Attendance(prefs.getInt("att_present", 0), prefs.getInt("att_absent", 0))
        set(value) {
            prefs.edit()
                .putInt("att_present", value.present)
                .putInt("att_absent", value.absent)
                .apply()
        }

    fun getTasks(): MutableList<TaskItem> {
        val s = prefs.getString("tasks_json", null)
        if (s == null) {
            val imported = rawConfig?.get("tasks")?.takeIf { it.isJsonArray }?.asJsonArray?.mapNotNull { value ->
                if (!value.isJsonObject) return@mapNotNull null
                val task = value.asJsonObject
                val title = task.primitive("title")?.asString?.trim().orEmpty()
                if (title.isBlank()) return@mapNotNull null
                TaskItem(
                    id = task.primitive("id")?.asString ?: java.util.UUID.randomUUID().toString(),
                    title = title,
                    subject = task.primitive("subject")?.asString,
                    due = task.primitive("dateISO")?.asString ?: task.primitive("dueDate")?.asString,
                    dueTime = task.primitive("dueTime")?.asString ?: "23:59",
                    done = task.primitive("done")?.asBoolean ?: false,
                    doneDate = task.primitive("doneAt")?.asString
                )
            }.orEmpty().toMutableList()
            saveTasks(imported)
            return imported
        }
        return try {
            parseTasks(s)
        } catch (_: Exception) {
            mutableListOf()
        }
    }

    fun saveTasks(tasks: List<TaskItem>) {
        prefs.edit().putString("tasks_json", gson.toJson(tasks)).apply()
        mutateConfig { config ->
            val array = JsonArray()
            tasks.forEach { task ->
                array.add(JsonObject().apply {
                    addProperty("id", task.id)
                    addProperty("title", task.title)
                    addProperty("subject", task.subject.orEmpty())
                    addProperty("dateISO", task.due.orEmpty())
                    addProperty("dueTime", task.dueTime ?: "23:59")
                    addProperty("done", task.done)
                    addProperty("doneAt", task.doneDate)
                })
            }
            config.add("tasks", array)
        }
    }

    fun getSubjectExtras(): MutableMap<String, SubjectExtra> {
        val s = prefs.getString("subject_extras", null)
        if (s == null) {
            val extras = mutableMapOf<String, SubjectExtra>()
            rawConfig?.child("schedule")?.getAsJsonArray("subjects")?.forEach { element ->
                if (!element.isJsonObject) return@forEach
                val subject = element.asJsonObject
                val id = subject.primitive("id")?.asString ?: subject.primitive("name")?.asString ?: return@forEach
                val grades = subject.get("grades")?.takeIf { it.isJsonArray }?.asJsonArray
                    ?.mapNotNull { runCatching { it.asDouble }.getOrNull() }
                    ?.filter(GradeScale::storable)?.toMutableList() ?: mutableListOf()
                extras[id] = SubjectExtra(
                    url = subject.primitive("url")?.asString,
                    notes = subject.primitive("note")?.asString,
                    grades = grades
                )
            }
            saveSubjectExtras(extras)
            return extras
        }
        val type = object : TypeToken<MutableMap<String, SubjectExtra?>>() {}.type
        return try {
            val parsed: Map<String, SubjectExtra?> = gson.fromJson(s, type) ?: emptyMap()
            parsed.entries.mapNotNull { (key, value) -> value?.let { key to it } }.toMap().toMutableMap()
        } catch (_: Exception) {
            mutableMapOf()
        }
    }

    fun saveSubjectExtras(map: Map<String, SubjectExtra>) {
        prefs.edit().putString("subject_extras", gson.toJson(map)).apply()
        mutateConfig { config ->
            val subjects = config.child("schedule")?.let { it.getAsJsonArray("subjects") } ?: return@mutateConfig
            subjects.forEach { element ->
                if (!element.isJsonObject) return@forEach
                val subject = element.asJsonObject
                val id = subject.primitive("id")?.asString ?: subject.primitive("name")?.asString ?: return@forEach
                val extra = map[id] ?: return@forEach
                if (extra.url.isNullOrBlank()) subject.remove("url") else subject.addProperty("url", extra.url)
                if (extra.notes.isNullOrBlank()) subject.remove("note") else subject.addProperty("note", extra.notes)
                if (extra.grades.isEmpty()) subject.remove("grades") else {
                    val grades = JsonArray()
                    extra.grades.forEach { grades.add(it) }
                    subject.add("grades", grades)
                }
            }
        }
    }

    fun getSubjectAttendance(): MutableMap<String, Attendance> {
        val s = prefs.getString("subject_attendance", null)
        if (s == null) {
            val values = mutableMapOf<String, Attendance>()
            rawConfig?.get("attendance")?.takeIf { it.isJsonObject }?.asJsonObject?.entrySet()?.forEach { (id, value) ->
                if (!value.isJsonObject) return@forEach
                val entry = value.asJsonObject
                values[id] = Attendance(
                    present = entry.primitive("present")?.asInt?.coerceAtLeast(0) ?: 0,
                    absent = entry.primitive("absent")?.asInt?.coerceAtLeast(0) ?: 0
                )
            }
            saveSubjectAttendance(values)
            return values
        }
        val type = object : TypeToken<MutableMap<String, Attendance?>>() {}.type
        return try {
            val parsed: Map<String, Attendance?> = gson.fromJson(s, type) ?: emptyMap()
            parsed.entries.mapNotNull { (key, value) -> value?.let { key to it } }.toMap().toMutableMap()
        } catch (_: Exception) {
            mutableMapOf()
        }
    }

    fun saveSubjectAttendance(map: Map<String, Attendance>) {
        prefs.edit().putString("subject_attendance", gson.toJson(map)).apply()
        mutateConfig { it.add("attendance", gson.toJsonTree(map).asJsonObject) }
    }

    /** See [QuarterReset]. The absence limit and everything else stay. */
    fun startNewQuarter(today: LocalDate = LocalDate.now()) {
        attendance = Attendance()
        saveSubjectAttendance(emptyMap())
        saveSubjectExtras(QuarterReset.withoutGrades(getSubjectExtras()))
        mutateConfig { config ->
            val exams = config.get("exams")?.takeIf { it.isJsonArray }?.asJsonArray ?: return@mutateConfig
            config.add("exams", QuarterReset.keptExams(exams, today))
        }
    }

    // ---------------------------------------------------------------------
    // Import / export
    // ---------------------------------------------------------------------

    /** Imports JSON or an `SP1:` code. */
    fun importAny(input: String): Boolean = importFromJson(input)

    /**
     * A config that would be imported, already checked, or null when it is not one.
     * Nothing is saved: used to show what an import link brings before asking.
     */
    fun parseImport(input: String): JsonObject? {
        if (input.length > MAX_IMPORT_CHARS) return null
        val trimmed = input.trim()
        if (trimmed.isEmpty()) return null
        val json = if (trimmed.startsWith("SP1:", ignoreCase = true)) {
            try {
                String(Base64.decode(trimmed.substring(4).trim(), Base64.URL_SAFE or Base64.NO_WRAP), Charsets.UTF_8)
            } catch (_: Exception) {
                return null
            }
        } else {
            trimmed
        }
        if (json.length > MAX_IMPORT_CHARS) return null
        return try {
            val root = JsonParser.parseString(json)
            if (root.isJsonObject) ConfigSchema.sanitizeForImport(root.asJsonObject) else null
        } catch (_: Exception) {
            null
        }
    }

    /** Everything stored before the last import in this store, for "Undo". */
    private var undoSnapshot: Map<String, Any?>? = null

    val canUndoImport: Boolean get() = undoSnapshot != null

    /** Puts back the timetable, tasks and settings from before the last import. */
    fun undoLastImport(): Boolean {
        val snapshot = undoSnapshot ?: return false
        restorePrefs(snapshot)
        undoSnapshot = null
        return true
    }

    private fun restorePrefs(snapshot: Map<String, Any?>) {
        val editor = prefs.edit().clear()
        snapshot.forEach { (key, value) ->
            when (value) {
                is String -> editor.putString(key, value)
                is Boolean -> editor.putBoolean(key, value)
                is Int -> editor.putInt(key, value)
                is Long -> editor.putLong(key, value)
                is Float -> editor.putFloat(key, value)
                is Set<*> -> editor.putStringSet(key, value.filterIsInstance<String>().toSet())
            }
        }
        editor.commit()
        cachedJson = null
        cachedConfig = null
    }

    /**
     * Replaces the timetable, settings, tasks, grades and attendance with [json].
     * All or nothing: if any part fails, everything stored before is put back.
     */
    fun importFromJson(json: String): Boolean {
        val obj = parseImport(json) ?: return false
        return importConfig(obj)
    }

    /** Imports a config from [parseImport]; see [importFromJson]. */
    fun importConfig(parsed: JsonObject): Boolean {
        val obj = ConfigSchema.sanitizeForImport(parsed) ?: return false
        val before: Map<String, Any?> = HashMap(prefs.all)
        return try {
            applyImport(obj)
            undoSnapshot = before
            true
        } catch (_: Exception) {
            restorePrefs(before)
            false
        }
    }

    private fun applyImport(obj: JsonObject) {
        run {
            // Same class: tasks, absences, phone-made exams and date changes stay.
            val keepOwn = ConfigSchema.keepPersonalData(obj, rawConfig)
            val previousTweaks = styleTweaks
            rawConfig = obj
            val settings = obj.child("settings")
            // A timetable without tweaks keeps the ones chosen before.
            if (settings?.get("styleTweaks")?.isJsonObject == true) {
                styleTweaks = ThemeEngine.sanitizeTweaks(settings.get("styleTweaks"), ThemePack.get())
            } else {
                styleTweaks = previousTweaks
            }
            // The bot's link to the person's look: kept apart from the timetable (StyleSync).
            StyleSync.linkFromConfig(appContext, settings?.child("styleSync"))
            if (settings != null) {
                settings.primitive("theme")?.asString?.let { themeId = it }
                settings.primitive("language")?.asString?.let { language = it }
                settings.primitive("accent")?.asString?.let { accent = it }
                settings.primitive("bgStyle")?.asString?.let { bgStyle = it }
                settings.primitive("cardRadius")?.asString?.let { cardRadius = it }
                settings.intOrNull("gradeScale")?.let { gradeScale = it }
                settings.doubleOrNull("gpaTarget")?.let { gpaTarget = it }
                settings.intOrNull("attendanceLimit")?.let { attendanceLimit = it.coerceIn(0, 100) }
            }
            obj.doubleOrNull("gpaTarget")?.let { gpaTarget = it }
            val extras = getSubjectExtras()
            obj.child("schedule")?.let { schedule ->
                if (schedule.has("subjects") && schedule.get("subjects").isJsonArray) {
                    schedule.getAsJsonArray("subjects").forEach { element ->
                        if (!element.isJsonObject) return@forEach
                        val subject = element.asJsonObject
                        val id = subject.primitive("id")?.asString
                            ?: subject.primitive("name")?.asString ?: return@forEach
                        val extra = extras[id] ?: SubjectExtra()
                        subject.primitive("url")?.asString?.let { extra.url = it }
                        subject.primitive("note")?.asString?.let { extra.notes = it }
                        if (subject.has("grades") && subject.get("grades").isJsonArray) {
                            extra.grades = subject.getAsJsonArray("grades")
                                .mapNotNull { grade ->
                                    grade.takeIf { it.isJsonPrimitive && !it.isJsonNull }?.asString?.toDoubleOrNull()
                                }
                                .filter(GradeScale::storable)
                                .toMutableList()
                        }
                        extras[id] = extra
                    }
                }
            }
            saveSubjectExtras(extras)
            obj.child("attendance")?.takeUnless { keepOwn && it.size() == 0 }?.let { attendanceJson ->
                val attendance = mutableMapOf<String, Attendance>()
                attendanceJson.entrySet().forEach { (id, value) ->
                    if (value.isJsonObject) {
                        val entry = value.asJsonObject
                        attendance[id] = Attendance(
                            present = entry.intOrNull("present")?.coerceAtLeast(0) ?: 0,
                            absent = entry.intOrNull("absent")?.coerceAtLeast(0) ?: 0
                        )
                    }
                }
                saveSubjectAttendance(attendance)
            }
            val importedTasks = obj.get("tasks")?.takeIf { it.isJsonArray }?.asJsonArray?.mapNotNull { value ->
                if (!value.isJsonObject) return@mapNotNull null
                val task = value.asJsonObject
                val title = task.primitive("title")?.asString?.trim().orEmpty()
                if (title.isBlank()) return@mapNotNull null
                TaskItem(
                    id = task.primitive("id")?.asString ?: java.util.UUID.randomUUID().toString(),
                    title = title,
                    subject = task.primitive("subject")?.asString,
                    due = task.primitive("dateISO")?.asString ?: task.primitive("dueDate")?.asString,
                    dueTime = task.primitive("dueTime")?.asString ?: "23:59",
                    done = task.primitive("done")?.asBoolean ?: false,
                    doneDate = task.primitive("doneAt")?.asString
                )
            }
            if (importedTasks != null && !(keepOwn && importedTasks.isEmpty())) saveTasks(importedTasks)
        }
    }

    fun exportPresetCode(): String {
        val json = exportConfigJson()
        if (json.isBlank()) return ""
        val bytes = json.toByteArray(Charsets.UTF_8)
        return "SP1:" + android.util.Base64.encodeToString(
            bytes,
            android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP
        )
    }

    fun exportConfigJson(): String {
        val config = rawConfig?.deepCopy() ?: return ""
        val taskArray = JsonArray()
        getTasks().forEach { task ->
            taskArray.add(JsonObject().apply {
                addProperty("id", task.id)
                addProperty("title", task.title)
                addProperty("subject", task.subject.orEmpty())
                addProperty("dateISO", task.due.orEmpty())
                addProperty("dueTime", task.dueTime ?: "23:59")
                addProperty("done", task.done)
                addProperty("doneAt", task.doneDate)
            })
        }
        config.add("tasks", taskArray)
        config.add("attendance", gson.toJsonTree(getSubjectAttendance()).asJsonObject)
        val schedule = config.child("schedule")
        val subjects = schedule?.getAsJsonArray("subjects")
        if (subjects != null) {
            val extras = getSubjectExtras()
            subjects.forEach { element ->
                if (!element.isJsonObject) return@forEach
                val subject = element.asJsonObject
                val id = subject.primitive("id")?.asString ?: subject.primitive("name")?.asString ?: return@forEach
                val extra = extras[id] ?: return@forEach
                if (extra.url.isNullOrBlank()) subject.remove("url") else subject.addProperty("url", extra.url)
                if (extra.notes.isNullOrBlank()) subject.remove("note") else subject.addProperty("note", extra.notes)
                if (extra.grades.isNotEmpty()) {
                    val grades = JsonArray()
                    extra.grades.forEach { grades.add(it) }
                    subject.add("grades", grades)
                }
            }
        }
        return gson.toJson(config)
    }

    // ---------------------------------------------------------------------
    // School calendar: holidays and the current Week 1 / Week 2
    // ---------------------------------------------------------------------

    private fun scheduleObject(): JsonObject? = rawConfig?.child("schedule")

    val alternatingWeeks: Boolean
        get() = scheduleObject()?.primitive("alternatingWeeks")
            ?.let { runCatching { it.asBoolean }.getOrNull() } == true

    fun vacations(): List<Vacation> = SchoolCalendar.vacations(scheduleObject())

    fun saveVacations(list: List<Vacation>) {
        mutateConfig { config -> config.child("schedule")?.let { SchoolCalendar.writeVacations(it, list) } }
    }

    /** 1 or 2: which week of an alternating timetable [today] belongs to. */
    fun currentWeekNumber(today: LocalDate = LocalDate.now()): Int =
        SchoolCalendar.weekParity(scheduleObject(), today) + 1

    fun setCurrentWeek(today: LocalDate, weekNumber: Int) {
        mutateConfig { config -> config.child("schedule")?.let { SchoolCalendar.setCurrentWeek(it, today, weekNumber) } }
    }

    fun profileString(key: String, def: String = ""): String =
        rawConfig?.child("profile")?.primitive(key)?.asString ?: def

    fun setProfileString(key: String, value: String) {
        mutateConfig { cfg ->
            val profile = cfg.child("profile") ?: JsonObject().also { cfg.add("profile", it) }
            profile.addProperty(key, value)
        }
    }

    companion object {
        /**
         * Gson fills fields with null even where Kotlin says they cannot be null, so an
         * old or hand-edited list would crash later. Missing ids get a stable one.
         */
        internal fun parseTasks(json: String): MutableList<TaskItem> {
            val array = JsonParser.parseString(json).takeIf { it.isJsonArray }?.asJsonArray ?: return mutableListOf()
            fun JsonObject.str(key: String): String? =
                get(key)?.takeIf { it.isJsonPrimitive }?.asString
            return array.mapIndexedNotNull { index, element ->
                val task = element.takeIf { it.isJsonObject }?.asJsonObject ?: return@mapIndexedNotNull null
                TaskItem(
                    id = task.str("id")?.takeIf { it.isNotBlank() } ?: "task_restored_$index",
                    title = task.str("title").orEmpty(),
                    subject = task.str("subject"),
                    due = task.str("due"),
                    dueTime = task.str("dueTime"),
                    done = task.get("done")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isBoolean }?.asBoolean ?: false,
                    doneDate = task.str("doneDate"),
                    createdAt = task.get("createdAt")?.takeIf { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }?.asLong ?: 0L
                )
            }.toMutableList()
        }

        const val PREFERENCES_NAME = "student_planner"
        const val APP_STYLE_KEY = "app_style"
        const val STYLE_TWEAKS_KEY = "style_tweaks"
        const val MAX_IMPORT_CHARS = 2_000_000

        fun buildDemoConfigJson(): String = """
        {
          "schemaVersion": 3,
          "isConfigured": true,
          "profile": { "group": "10-А · Демо", "defaultRoom": "204" },
          "schedule": {
            "activeDays": [1, 2, 3, 4, 5],
            "slots": [
              { "start": "08:30", "end": "09:15" },
              { "start": "09:25", "end": "10:10" },
              { "start": "10:25", "end": "11:10" },
              { "start": "11:30", "end": "12:15" },
              { "start": "12:25", "end": "13:10" }
            ],
            "breaks": [
              { "afterSlot": 3, "start": "11:10", "end": "11:30", "label": "Велика перерва" }
            ],
            "subjects": [
              { "id": "math", "name": "Математика", "teacher": "Олена Коваленко", "room": "204", "color": "#38BDF8" },
              { "id": "phys", "name": "Фізика", "teacher": "Ігор Мельник", "room": "305", "color": "#A78BFA" },
              { "id": "eng", "name": "Англійська", "teacher": "Анна Савченко", "room": "112", "color": "#34D399" },
              { "id": "hist", "name": "Історія", "teacher": "Тарас Бондар", "room": "218", "color": "#FBBF24" },
              { "id": "cs", "name": "Інформатика", "teacher": "Денис Литвин", "room": "401", "color": "#FB7185" }
            ],
            "timetable": {
              "1": ["math", "eng", "phys", "cs", "hist"],
              "2": ["phys", "math", "hist", "eng", null],
              "3": ["cs", "math", "eng", "phys", "hist"],
              "4": ["eng", "hist", "math", "cs", null],
              "5": ["math", "phys", "cs", "eng", null]
            },
            "alternatingWeeks": false
          },
          "tasks": [
            { "id": "demo1", "title": "Підготувати конспект з фізики", "done": false },
            { "id": "demo2", "title": "Зробити вправу 14 з математики", "done": false }
          ],
          "exams": [
            { "id": "exam1", "subject": "Математика", "dateISO": "${java.time.LocalDate.now().plusDays(4)}", "topic": "Похідна та інтеграл", "grade": "" }
          ],
          "settings": {
            "theme": "aurora",
            "gpaTarget": 9.0,
            "attendanceLimit": 3,
            "layout": {
              "heroMode": "ring",
              "showStatsRow": true,
              "statTiles": ["tasks", "exams", "lessons_left"],
              "leftBlocks": ["timeline", "free_windows"],
              "rightBlocks": ["tasks", "exams"],
              "showBreaks": true,
              "showRooms": true,
              "showTeachers": true,
              "showFooter": true
            }
          }
        }
        """.trimIndent()
    }
}

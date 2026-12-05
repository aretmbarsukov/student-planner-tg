package com.studentplanner.widget

import android.content.Context
import android.content.SharedPreferences
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.google.gson.reflect.TypeToken

data class TaskItem(
    val id: String,
    var title: String,
    var subject: String? = null,
    var due: String? = null,
    var done: Boolean = false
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

class ConfigStore(context: Context) {
    private val prefs: SharedPreferences =
        context.getSharedPreferences("student_planner", Context.MODE_PRIVATE)
    private val gson = Gson()

    var rawConfig: JsonObject?
        get() {
            val s = prefs.getString("config_json", null) ?: return null
            return try {
                JsonParser.parseString(s).asJsonObject
            } catch (_: Exception) {
                null
            }
        }
        set(value) {
            prefs.edit().putString("config_json", value?.toString()).apply()
        }

    var themeId: String
        get() = prefs.getString("theme_id", "minimal_light") ?: "minimal_light"
        set(value) = prefs.edit().putString("theme_id", value).apply()

    var gpaTarget: Double
        get() = prefs.getFloat("gpa_target", 0f).toDouble()
        set(value) = prefs.edit().putFloat("gpa_target", value.toFloat()).apply()

    var attendanceLimit: Int
        get() = rawConfig?.getAsJsonObject("settings")?.get("attendanceLimit")?.asInt
            ?: prefs.getInt("attendance_limit", 3)
        set(value) {
            prefs.edit().putInt("attendance_limit", value.coerceIn(0, 100)).apply()
            rawConfig?.let { cfg ->
                val settings = cfg.getAsJsonObject("settings") ?: com.google.gson.JsonObject().also { cfg.add("settings", it) }
                settings.addProperty("attendanceLimit", value.coerceIn(0, 100))
                rawConfig = cfg
            }
        }

    var attendance: Attendance
        get() {
            val p = prefs.getInt("att_present", 0)
            val a = prefs.getInt("att_absent", 0)
            return Attendance(p, a)
        }
        set(value) {
            prefs.edit()
                .putInt("att_present", value.present)
                .putInt("att_absent", value.absent)
                .apply()
        }

    fun getTasks(): MutableList<TaskItem> {
        val s = prefs.getString("tasks_json", "[]") ?: "[]"
        val type = object : TypeToken<MutableList<TaskItem>>() {}.type
        return try {
            gson.fromJson(s, type) ?: mutableListOf()
        } catch (_: Exception) {
            mutableListOf()
        }
    }

    fun saveTasks(tasks: List<TaskItem>) {
        prefs.edit().putString("tasks_json", gson.toJson(tasks)).apply()
    }

    fun getSubjectExtras(): MutableMap<String, SubjectExtra> {
        val s = prefs.getString("subject_extras", "{}") ?: "{}"
        val type = object : TypeToken<MutableMap<String, SubjectExtra>>() {}.type
        return try {
            gson.fromJson(s, type) ?: mutableMapOf()
        } catch (_: Exception) {
            mutableMapOf()
        }
    }

    fun saveSubjectExtras(map: Map<String, SubjectExtra>) {
        prefs.edit().putString("subject_extras", gson.toJson(map)).apply()
    }

    fun getSubjectAttendance(): MutableMap<String, Attendance> {
        val s = prefs.getString("subject_attendance", "{}") ?: "{}"
        val type = object : TypeToken<MutableMap<String, Attendance>>() {}.type
        return try {
            gson.fromJson(s, type) ?: mutableMapOf()
        } catch (_: Exception) {
            mutableMapOf()
        }
    }

    fun saveSubjectAttendance(map: Map<String, Attendance>) {
        prefs.edit().putString("subject_attendance", gson.toJson(map)).apply()
    }

    fun importFromJson(json: String): Boolean {
        return try {
            val obj = JsonParser.parseString(json).asJsonObject
            rawConfig = obj
            if (obj.has("settings") && obj.getAsJsonObject("settings").has("theme")) {
                themeId = obj.getAsJsonObject("settings").get("theme").asString
            }
            if (obj.has("gpaTarget")) {
                gpaTarget = obj.get("gpaTarget").asDouble
            }
            if (obj.has("settings")) {
                val settings = obj.getAsJsonObject("settings")
                if (settings.has("gpaTarget")) gpaTarget = settings.get("gpaTarget").asDouble
                if (settings.has("attendanceLimit")) attendanceLimit = settings.get("attendanceLimit").asInt
            }
            val extras = getSubjectExtras()
            obj.getAsJsonObject("schedule")?.getAsJsonArray("subjects")?.forEach { element ->
                if (!element.isJsonObject) return@forEach
                val subject = element.asJsonObject
                val id = subject.get("id")?.asString ?: subject.get("name")?.asString ?: return@forEach
                val extra = extras[id] ?: SubjectExtra()
                extra.url = subject.get("url")?.asString ?: extra.url
                extra.notes = subject.get("note")?.asString ?: extra.notes
                extras[id] = extra
            }
            saveSubjectExtras(extras)
            true
        } catch (_: Exception) {
            false
        }
    }

    fun exportPresetCode(): String {
        val cfg = rawConfig ?: return ""
        val bytes = cfg.toString().toByteArray(Charsets.UTF_8)
        return android.util.Base64.encodeToString(bytes, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP)
    }
}

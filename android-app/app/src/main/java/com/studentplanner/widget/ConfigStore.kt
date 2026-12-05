package com.studentplanner.widget

import android.content.Context
import android.content.SharedPreferences
import android.util.Base64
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
        get() = prefs.getString("theme_id", "aurora") ?: "aurora"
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
                val settings = cfg.getAsJsonObject("settings") ?: JsonObject().also { cfg.add("settings", it) }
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

    fun importAny(input: String): Boolean {
        val trimmed = input.trim()
        if (trimmed.isEmpty()) return false
        if (trimmed.startsWith("SP1:", ignoreCase = true)) {
            return try {
                val payload = trimmed.substring(4).trim()
                val decoded = String(Base64.decode(payload, Base64.URL_SAFE or Base64.NO_WRAP), Charsets.UTF_8)
                importFromJson(decoded)
            } catch (_: Exception) {
                false
            }
        }
        return importFromJson(trimmed)
    }

    fun importFromJson(json: String): Boolean {
        return try {
            val obj = JsonParser.parseString(json).asJsonObject
            if (!obj.has("schedule")) return false
            rawConfig = obj
            val settings = obj.getAsJsonObject("settings")
            if (settings != null) {
                if (settings.has("theme")) themeId = settings.get("theme").asString
                if (settings.has("gpaTarget")) gpaTarget = settings.get("gpaTarget").asDouble
                if (settings.has("attendanceLimit")) attendanceLimit = settings.get("attendanceLimit").asInt
            }
            if (obj.has("gpaTarget")) {
                gpaTarget = obj.get("gpaTarget").asDouble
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
        return "SP1:" + Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP)
    }

    companion object {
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

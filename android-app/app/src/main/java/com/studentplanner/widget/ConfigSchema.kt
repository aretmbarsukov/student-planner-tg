package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonNull
import com.google.gson.JsonObject

/**
 * The shape every screen expects of a timetable config.
 *
 * Imported JSON may come from the bot, a file, a link or a hand edit, and Gson casts
 * (`getAsJsonObject`, `asString` on null) throw on a wrong type. [sanitize] removes
 * every field with the wrong type, so a bad value is lost instead of crashing a tab
 * on every start. It runs on import and again when a stored config is read, which
 * also repairs configs saved by older versions.
 */
object ConfigSchema {

    private val SUBJECT_TEXT = listOf("id", "name", "teacher", "room", "url", "note", "color", "emoji", "short")
    private val EXAM_TEXT = listOf("id", "subject", "dateISO", "topic", "grade", "time", "room")
    private val TASK_TEXT = listOf("id", "title", "subject", "dateISO", "dueDate", "dueTime", "doneAt", "priority")
    private val SLOT_TEXT = listOf("start", "end", "label")

    /** A sanitized copy, or null when the input has no usable `schedule` object. */
    fun sanitizeForImport(root: JsonObject): JsonObject? {
        if (!root.has("schedule") || !root.get("schedule").isJsonObject) return null
        return sanitize(root.deepCopy())
    }

    /** Fixes [root] in place and returns it. */
    fun sanitize(root: JsonObject): JsonObject {
        root.objectOrRemove("schedule")?.let(::sanitizeSchedule)
        root.arrayOrRemove("exams")?.let { keepObjects(it) { exam -> exam.textFields(EXAM_TEXT) } }
        root.arrayOrRemove("tasks")?.let {
            keepObjects(it) { task ->
                task.textFields(TASK_TEXT)
                task.booleanField("done")
            }
        }
        root.arrayOrRemove("grades")
        root.objectOrRemove("attendance")?.let(::sanitizeAttendance)
        root.objectOrRemove("settings")?.let { settings ->
            settings.objectOrRemove("layout")
            settings.objectOrRemove("celebration")
            settings.objectOrRemove("lockScreen")
            settings.objectOrRemove("styleTweaks")
            settings.objectOrRemove("styleSync")
            settings.numberField("gpaTarget")
            settings.numberField("gradeScale")
            settings.numberField("attendanceLimit")
        }
        root.numberField("gpaTarget")
        return root
    }

    /**
     * A changed timetable from the bot has no tasks, absences or date changes of its
     * own. For the same class they are taken from [previous] instead of being wiped.
     * Returns true when the person's own data should be kept.
     */
    fun keepPersonalData(incoming: JsonObject, previous: JsonObject?): Boolean {
        if (previous == null || !sameClass(incoming, previous)) return false
        val oldExams = previous.get("exams")?.takeIf { it.isJsonArray }?.asJsonArray ?: JsonArray()
        val newExams = incoming.get("exams")?.takeIf { it.isJsonArray }?.asJsonArray ?: JsonArray()
        val newIds = newExams.mapNotNull { it.asJsonObject.get("id")?.asString }.toSet()
        val merged = JsonArray()
        oldExams.forEach { exam ->
            val id = exam.takeIf { it.isJsonObject }?.asJsonObject?.get("id")?.takeIf { it.isJsonPrimitive }?.asString
            // "grade_N" items come from the builder's grade field: the import has the current list.
            if (exam.isJsonObject && id !in newIds && !(id ?: "").matches(BUILDER_GRADE)) merged.add(exam.deepCopy())
        }
        newExams.forEach { merged.add(it) }
        incoming.add("exams", merged)
        val schedule = incoming.get("schedule").asJsonObject
        val overrides = schedule.get("overrides")?.takeIf { it.isJsonObject }?.asJsonObject
        val oldOverrides = previous.get("schedule")?.takeIf { it.isJsonObject }?.asJsonObject
            ?.get("overrides")?.takeIf { it.isJsonObject }?.asJsonObject
        if ((overrides == null || overrides.size() == 0) && oldOverrides != null && oldOverrides.size() > 0) {
            schedule.add("overrides", oldOverrides.deepCopy())
        }
        return true
    }

    private val BUILDER_GRADE = Regex("grade_\\d+")

    private fun groupOf(config: JsonObject): String =
        config.get("profile")?.takeIf { it.isJsonObject }?.asJsonObject?.get("group")
            ?.takeIf { it.isJsonPrimitive }?.asString?.replace(Regex("\\s+"), " ")?.trim()?.lowercase().orEmpty()

    private fun sameClass(a: JsonObject, b: JsonObject): Boolean {
        val group = groupOf(a)
        return group.isNotEmpty() && group == groupOf(b)
    }

    private fun sanitizeSchedule(schedule: JsonObject) {
        schedule.arrayOrRemove("subjects")?.let { subjects ->
            keepObjects(subjects) { subject ->
                subject.textFields(SUBJECT_TEXT)
                subject.arrayOrRemove("grades")
            }
            // A subject is found by id or name: one with neither cannot be shown or edited.
            removeWhere(subjects) { !it.asJsonObject.has("id") && !it.asJsonObject.has("name") }
        }
        // Lesson numbers are positions: a broken slot becomes empty instead of shifting the rest.
        schedule.arrayOrRemove("slots")?.let { slots ->
            for (index in 0 until slots.size()) {
                val slot = slots[index]
                if (!slot.isJsonObject) {
                    slots.set(index, JsonObject())
                } else {
                    slot.asJsonObject.textFields(SLOT_TEXT)
                    slot.asJsonObject.numberField("slot")
                }
            }
        }
        schedule.arrayOrRemove("activeDays")?.let { days -> removeWhere(days) { !it.isNumber() } }
        for (key in listOf("timetable", "timetableB")) {
            schedule.objectOrRemove(key)?.let(::sanitizeWeek)
        }
        schedule.objectOrRemove("overrides")?.let { overrides ->
            overrides.entrySet().map { it.key }.forEach { date ->
                val day = overrides.get(date)
                if (!day.isJsonObject) {
                    overrides.remove(date)
                    return@forEach
                }
                day.asJsonObject.objectOrRemove("slots")?.let { slots ->
                    slots.entrySet().map { it.key }.forEach { slot ->
                        if (!slots.get(slot).isJsonObject) slots.remove(slot)
                        else slots.getAsJsonObject(slot).textFields(SUBJECT_TEXT + "subjectId")
                    }
                }
            }
        }
        schedule.arrayOrRemove("breaks")
        schedule.arrayOrRemove("vacations")
    }

    /** Each day is a list of subject ids, or null for a free lesson. */
    private fun sanitizeWeek(week: JsonObject) {
        week.entrySet().map { it.key }.forEach { day ->
            val plan = week.get(day)
            if (!plan.isJsonArray) {
                week.remove(day)
                return@forEach
            }
            val cells = plan.asJsonArray
            for (index in 0 until cells.size()) {
                val cell = cells[index]
                if (!cell.isJsonNull && !cell.isJsonPrimitive) cells.set(index, JsonNull.INSTANCE)
            }
        }
    }

    private fun sanitizeAttendance(attendance: JsonObject) {
        attendance.entrySet().map { it.key }.forEach { id ->
            val entry = attendance.get(id)
            if (!entry.isJsonObject) {
                attendance.remove(id)
            } else {
                entry.asJsonObject.numberField("present")
                entry.asJsonObject.numberField("absent")
            }
        }
    }

    private fun JsonElement.isNumber(): Boolean = isJsonPrimitive && asJsonPrimitive.isNumber

    private fun JsonObject.objectOrRemove(key: String): JsonObject? {
        if (!has(key)) return null
        val value = get(key)
        if (value.isJsonObject) return value.asJsonObject
        remove(key)
        return null
    }

    private fun JsonObject.arrayOrRemove(key: String): JsonArray? {
        if (!has(key)) return null
        val value = get(key)
        if (value.isJsonArray) return value.asJsonArray
        remove(key)
        return null
    }

    /** Text fields may be strings or numbers; null, objects and arrays are removed. */
    private fun JsonObject.textFields(keys: List<String>) {
        keys.forEach { key -> if (has(key) && !get(key).isJsonPrimitive) remove(key) }
    }

    private fun JsonObject.numberField(key: String) {
        if (!has(key)) return
        val value = get(key)
        val ok = value.isJsonPrimitive && (value.asJsonPrimitive.isNumber ||
            (value.asJsonPrimitive.isString && value.asString.trim().toDoubleOrNull() != null))
        if (!ok) remove(key)
    }

    private fun JsonObject.booleanField(key: String) {
        if (has(key) && !(get(key).isJsonPrimitive && get(key).asJsonPrimitive.isBoolean)) remove(key)
    }

    private fun keepObjects(array: JsonArray, fix: (JsonObject) -> Unit) {
        removeWhere(array) { !it.isJsonObject }
        array.forEach { fix(it.asJsonObject) }
    }

    private fun removeWhere(array: JsonArray, predicate: (JsonElement) -> Boolean) {
        for (index in array.size() - 1 downTo 0) {
            if (predicate(array[index])) array.remove(index)
        }
    }
}

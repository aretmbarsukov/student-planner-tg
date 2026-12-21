package com.studentplanner.widget

import com.google.gson.JsonObject

/**
 * Pure rules of the import confirmation: which server is ours, and what the person
 * sees before a link replaces their timetable. No Android UI here, so it is unit-tested.
 */
object ImportFlow {

    /** The bot's own server. Links from it are expected; any other host gets a warning. */
    const val OFFICIAL_ORIGIN = "https://student-planner-tg.onrender.com"

    /** Host of an origin like `https://example.com`, or "" when it is not one. */
    fun hostOf(origin: String): String =
        runCatching { java.net.URI(origin.trim()).host.orEmpty() }.getOrDefault("").lowercase()

    /** Ours, or the server the owner set in the developer panel. */
    fun isTrustedOrigin(origin: String, devOrigin: String): Boolean {
        val clean = origin.trim().trimEnd('/').lowercase()
        if (clean.isEmpty()) return false
        if (clean == OFFICIAL_ORIGIN) return true
        val dev = devOrigin.trim().trimEnd('/').lowercase()
        return dev.isNotEmpty() && clean == dev
    }

    /** "Group · 7 subjects · 25 lessons a week" for the confirmation dialog. */
    fun summary(config: JsonObject, lang: String): String {
        val profile = config.get("profile")?.takeIf { it.isJsonObject }?.asJsonObject
        val group = profile?.get("group")?.takeIf { it.isJsonPrimitive }?.asString?.trim().orEmpty()
        val schedule = config.get("schedule")?.takeIf { it.isJsonObject }?.asJsonObject
        val subjects = schedule?.get("subjects")?.takeIf { it.isJsonArray }?.asJsonArray?.size() ?: 0
        val week = schedule?.get("timetable")?.takeIf { it.isJsonObject }?.asJsonObject
        val lessons = week?.entrySet()?.sumOf { (_, plan) ->
            if (plan.isJsonArray) plan.asJsonArray.count { !it.isJsonNull } else 0
        } ?: 0
        val parts = mutableListOf<String>()
        if (group.isNotEmpty()) parts += group.take(60)
        parts += t(lang, "importSubjects", subjects)
        parts += t(lang, "importLessons", lessons)
        return parts.joinToString(" · ")
    }

    fun t(lang: String?, key: String, vararg args: Any?): String {
        val table = texts[lang] ?: texts.getValue("en")
        val template = table[key] ?: texts.getValue("en")[key] ?: key
        return if (args.isEmpty()) template else String.format(template, *args)
    }

    private val texts: Map<String, Map<String, String>> = mapOf(
        "uk" to mapOf(
            "importTitle" to "Замінити розклад?",
            "importNewTitle" to "Імпортувати розклад?",
            "importBody" to "Розклад і налаштування буде замінено. Завдання, оцінки й пропуски того самого класу залишаться. Відразу після імпорту це можна скасувати.",
            "importFrom" to "Звідки: %1\$s",
            "importForeign" to "⚠️ Це не сервер Student Planner. Імпортуй лише посилання від людей, яким довіряєш: у розкладі можуть бути чужі посилання на уроки.",
            "importDownloadTitle" to "Завантажити розклад?",
            "importDownloadBody" to "Посилання просить завантажити розклад із %1\$s.",
            "importDownload" to "Завантажити",
            "importReplace" to "Замінити",
            "importApply" to "Імпортувати",
            "importCancel" to "Скасувати",
            "importUndo" to "Скасувати",
            "importDone" to "Розклад імпортовано",
            "importUndone" to "Повернуто попередній розклад",
            "importLoading" to "Завантажую розклад…",
            "photoFailed" to "Не вдалося застосувати це фото. Спробуй інше.",
            "pinWidgetHint" to "Додай віджет: затисни робочий стіл → Віджети → Student Planner.",
            "importLoadFailed" to "Не вдалося завантажити. Відкрий .json файл із бота.",
            "importFileFailed" to "Не вдалося розпізнати розклад у файлі",
            "importReadFailed" to "Не вдалося прочитати файл",
            "importSubjects" to "предметів: %1\$d",
            "importLessons" to "уроків на тиждень: %1\$d"
        ),
        "ru" to mapOf(
            "importTitle" to "Заменить расписание?",
            "importNewTitle" to "Импортировать расписание?",
            "importBody" to "Расписание и настройки будут заменены. Задачи, оценки и пропуски того же класса останутся. Сразу после импорта это можно отменить.",
            "importFrom" to "Откуда: %1\$s",
            "importForeign" to "⚠️ Это не сервер Student Planner. Импортируй только ссылки от людей, которым доверяешь: в расписании могут быть чужие ссылки на уроки.",
            "importDownloadTitle" to "Загрузить расписание?",
            "importDownloadBody" to "Ссылка просит загрузить расписание с %1\$s.",
            "importDownload" to "Загрузить",
            "importReplace" to "Заменить",
            "importApply" to "Импортировать",
            "importCancel" to "Отмена",
            "importUndo" to "Отменить",
            "importDone" to "Расписание импортировано",
            "importUndone" to "Возвращено прежнее расписание",
            "importLoading" to "Загружаю расписание…",
            "photoFailed" to "Не удалось применить это фото. Попробуй другое.",
            "pinWidgetHint" to "Добавь виджет: зажми рабочий стол → Виджеты → Student Planner.",
            "importLoadFailed" to "Не удалось загрузить. Открой .json файл из бота.",
            "importFileFailed" to "Не удалось распознать расписание в файле",
            "importReadFailed" to "Не удалось прочитать файл",
            "importSubjects" to "предметов: %1\$d",
            "importLessons" to "уроков в неделю: %1\$d"
        ),
        "en" to mapOf(
            "importTitle" to "Replace your timetable?",
            "importNewTitle" to "Import this timetable?",
            "importBody" to "Your timetable and settings will be replaced. Tasks, grades and absences of the same class stay. You can undo it right after the import.",
            "importFrom" to "From: %1\$s",
            "importForeign" to "⚠️ This is not the Student Planner server. Only import links from people you trust: the timetable may hold someone else's lesson links.",
            "importDownloadTitle" to "Download a timetable?",
            "importDownloadBody" to "The link asks to download a timetable from %1\$s.",
            "importDownload" to "Download",
            "importReplace" to "Replace",
            "importApply" to "Import",
            "importCancel" to "Cancel",
            "importUndo" to "Undo",
            "importDone" to "Timetable imported",
            "importUndone" to "Previous timetable restored",
            "importLoading" to "Downloading the timetable…",
            "photoFailed" to "Could not use this photo. Try another one.",
            "pinWidgetHint" to "Add the widget: long-press the home screen → Widgets → Student Planner.",
            "importLoadFailed" to "Couldn't download it. Open the .json file from the bot.",
            "importFileFailed" to "Couldn't find a timetable in this file",
            "importReadFailed" to "Couldn't read the file",
            "importSubjects" to "subjects: %1\$d",
            "importLessons" to "lessons a week: %1\$d"
        ),
        "es" to mapOf(
            "importTitle" to "¿Reemplazar tu horario?",
            "importNewTitle" to "¿Importar este horario?",
            "importBody" to "Se reemplazarán tu horario y tus ajustes. Las tareas, notas y faltas de la misma clase se quedan. Puedes deshacerlo justo después de importar.",
            "importFrom" to "De: %1\$s",
            "importForeign" to "⚠️ Este no es el servidor de Student Planner. Importa solo enlaces de personas de confianza: el horario puede tener enlaces de clase ajenos.",
            "importDownloadTitle" to "¿Descargar un horario?",
            "importDownloadBody" to "El enlace pide descargar un horario de %1\$s.",
            "importDownload" to "Descargar",
            "importReplace" to "Reemplazar",
            "importApply" to "Importar",
            "importCancel" to "Cancelar",
            "importUndo" to "Deshacer",
            "importDone" to "Horario importado",
            "importUndone" to "Horario anterior restaurado",
            "importLoading" to "Descargando el horario…",
            "photoFailed" to "No se pudo usar esta foto. Prueba con otra.",
            "pinWidgetHint" to "Añade el widget: mantén pulsada la pantalla de inicio → Widgets → Student Planner.",
            "importLoadFailed" to "No se pudo descargar. Abre el archivo .json del bot.",
            "importFileFailed" to "No se encontró un horario en este archivo",
            "importReadFailed" to "No se pudo leer el archivo",
            "importSubjects" to "asignaturas: %1\$d",
            "importLessons" to "clases por semana: %1\$d"
        )
    )
}

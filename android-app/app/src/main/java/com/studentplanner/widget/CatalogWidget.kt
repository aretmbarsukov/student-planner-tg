package com.studentplanner.widget

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.os.Build
import android.os.SystemClock
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import com.google.gson.JsonObject
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * The 12 catalog styles on the home screen. Everything is drawn into one picture
 * the way the iPhone script draws it (renderCatalogWidget in template.js): the same
 * drawing commands (ThemeEngine), the same places (ThemeEngine.geometry) and the
 * same texts (the pack's strings). Only the live timer is a view, so it keeps
 * counting between redraws like the iPhone's timer text.
 */
object CatalogWidget {

    data class CardRow(val icon: String, val title: String, val sub: String)

    data class ListRow(val time: String, val title: String, val detail: String, val color: String, val state: String)

    /** The timer counts to [target] on [date]; [key] is leftTimer or inTimer. */
    data class Timer(val date: LocalDate, val target: LocalTime, val key: String)

    data class Model(
        val label: String,
        val labelAccent: Boolean,
        val icon: String,
        val subject: String,
        val time: String,
        val sub: String,
        val timer: Timer?,
        val dots: List<String>,
        val cardHeader: String,
        val cardRows: List<CardRow>,
        val cardEmpty: String,
        val listHeader: String,
        val list: List<ListRow>,
        val listActive: Int,
        val dayDate: LocalDate,
        val dayLessons: List<Lesson>
    )

    /** What the person's settings say about the widget's content. */
    data class Inputs(
        val lang: String,
        val use12h: Boolean,
        val showRooms: Boolean,
        val showTeachers: Boolean
    )

    fun family(size: WidgetSizeProfile): String = when (size) {
        WidgetSizeProfile.SQUARE -> "small"
        WidgetSizeProfile.WIDE -> "medium"
        else -> "large"
    }

    // ---- Texts ---------------------------------------------------------------

    private fun upper(text: String, lang: String) = text.uppercase(AppStrings.locale(lang))

    fun time(value: LocalTime, use12h: Boolean): String = AppStrings.time(value.hour, value.minute, use12h)

    /** "14.12" (Spanish "14/12"), as formatDayMonth in the iPhone script. */
    fun dayMonth(lang: String, date: LocalDate): String {
        val sep = if (lang == "es") "/" else "."
        return "${date.dayOfMonth.toString().padStart(2, '0')}$sep${date.monthValue.toString().padStart(2, '0')}"
    }

    fun dayLabel(pack: JsonObject?, lang: String, date: LocalDate, today: LocalDate): String =
        when (ChronoUnit.DAYS.between(today, date)) {
            0L -> ThemeEngine.text(pack, lang, "todayWord")
            1L -> ThemeEngine.text(pack, lang, "tomorrow")
            else -> ThemeEngine.dayName(pack, lang, date.dayOfWeek.value % 7, date.dayOfMonth, date.monthValue)
        }

    private fun lessonDetail(pack: JsonObject?, lesson: Lesson, inputs: Inputs): String {
        val parts = mutableListOf(time(lesson.start, inputs.use12h))
        if (inputs.showRooms && lesson.room.isNotBlank()) parts.add(ThemeEngine.text(pack, inputs.lang, "room", mapOf("r" to lesson.room)))
        if (inputs.showTeachers && lesson.teacher.isNotBlank()) parts.add(lesson.teacher)
        return parts.joinToString(" · ")
    }

    private fun minutes(value: LocalTime) = value.hour * 60 + value.minute

    fun dotStates(lessons: List<Lesson>, activeIndex: Int, isToday: Boolean, now: LocalTime, maxDots: Int): List<String> {
        val nowMin = minutes(now)
        val states = lessons.mapIndexed { index, lesson ->
            when {
                index == activeIndex -> "active"
                isToday && minutes(lesson.end) <= nowMin -> "done"
                else -> "todo"
            }
        }
        if (states.size <= maxDots) return states
        val start = max(0, min(states.size - maxDots, activeIndex - maxDots / 2))
        return states.subList(start, start + maxDots)
    }

    // ---- Model ---------------------------------------------------------------

    /**
     * What the widget shows: buildCatalogModel of the iPhone script, written for
     * the Android schedule engine. [today] and [now] can be simulated (dev tools).
     */
    fun model(
        pack: JsonObject?,
        config: JsonObject?,
        inputs: Inputs,
        family: String,
        today: LocalDate,
        now: LocalTime,
        viewDate: LocalDate
    ): Model {
        val lang = inputs.lang
        val use12h = inputs.use12h
        fun t(key: String, vars: Map<String, Any> = emptyMap()) = ThemeEngine.text(pack, lang, key, vars)
        val sizes = ThemeEngine.layout(pack, family, false)
        val rowsMax = (sizes["rows"] ?: 3.0).toInt().takeIf { it > 0 } ?: 3
        val dotsMax = (sizes["dots"] ?: 8.0).toInt().takeIf { it > 0 } ?: 8
        val viewingToday = viewDate == today
        val day = ScheduleEngine.resolve(config, viewDate)

        var label = ""
        var labelAccent = false
        var icon = ""
        var subject = ""
        var timeText = ""
        var sub = ""
        var timer: Timer? = null
        var dots: List<String> = emptyList()
        var cardHeader = t("later")
        var cardLessons: List<Lesson> = emptyList()
        var cardEmpty = ""
        var lessons = if (day.isFreeDay) emptyList() else day.lessons
        var hero: Lesson? = null
        var activeIndex = -1
        var dayDate = viewDate
        var dayIsToday = viewingToday

        val current = if (viewingToday && !day.isFreeDay) ScheduleEngine.currentLesson(day, now) else null
        val activeBreak = if (viewingToday && !day.isFreeDay && current == null) ScheduleEngine.activeBreak(day, now) else null
        val afterBreak = activeBreak?.let { brk -> lessons.firstOrNull { !it.start.isBefore(brk.end) } }
        val upcoming = if (viewingToday && !day.isFreeDay && current == null && activeBreak == null) ScheduleEngine.nextLesson(day, now) else null
        val vacation = day.vacation?.takeIf { day.isFreeDay }

        if (current != null) {
            hero = current
            label = t("now")
            labelAccent = true
            timer = Timer(viewDate, current.end, "leftTimer")
        } else if (afterBreak != null) {
            hero = afterBreak
            label = t("break")
            timer = Timer(viewDate, afterBreak.start, "inTimer")
        } else if (upcoming != null) {
            hero = upcoming
            label = t("next")
            timer = Timer(viewDate, upcoming.start, "inTimer")
        } else if (!viewingToday && lessons.isNotEmpty()) {
            hero = lessons[0]
            label = upper(dayLabel(pack, lang, viewDate, today), lang)
            sub = dayLabel(pack, lang, viewDate, today)
        } else if (vacation != null) {
            val total = vacation.totalDays
            val left = max(1, min(total, (ChronoUnit.DAYS.between(today, vacation.to) + 1).toInt()))
            val ratio = (total - left).toDouble() / total
            label = t("vacation")
            icon = SchoolCalendar.emoji(vacation)
            subject = vacation.name.ifBlank { ExtraStrings.t(lang, "vacationDefault") }
            timeText = "${dayMonth(lang, vacation.from)} – ${dayMonth(lang, vacation.to)}"
            sub = t("daysLeft", mapOf("n" to left))
            val filled = min(dotsMax - 1, Math.round(ratio * (dotsMax - 1)).toInt())
            dots = List(dotsMax) { index -> if (index < filled) "done" else if (index == filled) "active" else "todo" }
            dayDate = ScheduleEngine.findNextSchoolDate(config, vacation.to, 1)
            lessons = ScheduleEngine.resolve(config, dayDate).lessons
            dayIsToday = false
            cardHeader = upper("${dayLabel(pack, lang, dayDate, today)}:", lang)
            cardLessons = lessons.take(rowsMax)
        } else {
            // After the lessons, a day off or an empty day: the next school day leads.
            val nextDate = ScheduleEngine.findNextSchoolDate(config, viewDate, 1)
            val nextDay = ScheduleEngine.resolve(config, nextDate)
            if (nextDay.isSchoolDay && nextDay.lessons.isNotEmpty()) {
                lessons = nextDay.lessons
                dayDate = nextDate
                dayIsToday = false
                hero = lessons[0]
                label = t("next")
                sub = dayLabel(pack, lang, dayDate, today)
            } else {
                lessons = emptyList()
                label = t("today")
                icon = "🌙"
                subject = if (viewingToday && !day.isFreeDay) t("endOfDay") else t("noLessons")
            }
        }

        if (hero != null) {
            activeIndex = max(0, lessons.indexOf(hero))
            icon = ThemeEngine.subjectIcon(pack, hero.name)
            subject = hero.name
            timeText = "${time(hero.start, use12h)} – ${time(hero.end, use12h)}"
            dots = dotStates(lessons, activeIndex, dayIsToday, now, dotsMax)
            cardLessons = lessons.drop(activeIndex + 1).take(rowsMax)
            if (cardLessons.isEmpty()) cardEmpty = t("nothingLater")
        }
        val nowMin = minutes(now)
        val list = lessons.mapIndexed { index, lesson ->
            ListRow(
                time = time(lesson.start, use12h),
                title = lesson.name,
                detail = listOfNotNull(
                    if (inputs.showRooms && lesson.room.isNotBlank()) t("room", mapOf("r" to lesson.room)) else null,
                    if (inputs.showTeachers && lesson.teacher.isNotBlank()) lesson.teacher else null
                ).joinToString(" · "),
                color = lesson.color,
                state = when {
                    index == activeIndex -> "active"
                    dayIsToday && minutes(lesson.end) <= nowMin -> "done"
                    else -> "todo"
                }
            )
        }
        return Model(
            label = label,
            labelAccent = labelAccent,
            icon = icon,
            subject = subject,
            time = timeText,
            sub = sub,
            timer = timer,
            dots = dots,
            cardHeader = cardHeader,
            cardRows = cardLessons.map { CardRow(ThemeEngine.subjectIcon(pack, it.name), it.name, lessonDetail(pack, it, inputs)) },
            cardEmpty = cardEmpty,
            listHeader = "${upper(dayLabel(pack, lang, dayDate, today), lang)} · ${lessons.size}",
            list = list,
            listActive = activeIndex,
            dayDate = dayDate,
            dayLessons = lessons
        )
    }

    // ---- Drawing -------------------------------------------------------------

    private fun colorOf(value: ThemeEngine.TColor): Int {
        val rgb = Color.parseColor(value.c)
        return Color.argb((value.a * 255).roundToInt().coerceIn(0, 255), Color.red(rgb), Color.green(rgb), Color.blue(rgb))
    }

    private fun colorOf(hex: String, alpha: Double): Int = colorOf(ThemeEngine.TColor(hex, alpha))

    /** Subject colours made darker on light styles, as adaptSubjectColorHex on the iPhone. */
    fun subjectColor(hex: String, isLight: Boolean): String {
        if (!Regex("^#[0-9A-Fa-f]{6}$").matches(hex)) return if (isLight) "#007AFF" else "#38BDF8"
        if (!isLight) return hex
        return LIGHT_SUBJECT_COLORS[hex.uppercase()] ?: hex
    }

    private val LIGHT_SUBJECT_COLORS = mapOf(
        "#38BDF8" to "#0284C7", "#34D399" to "#059669", "#A78BFA" to "#7C3AED", "#FBBF24" to "#D97706",
        "#FB7185" to "#E11D48", "#F97316" to "#EA580C", "#2DD4BF" to "#0D9488", "#C084FC" to "#9333EA",
        "#60A5FA" to "#2563EB", "#A3E635" to "#65A30D"
    )

    /** Draws the commands of ThemeEngine on a canvas measured in dp. */
    fun drawOps(canvas: Canvas, ops: List<ThemeEngine.Op>, pxPerDp: Float, photo: Bitmap? = null, w: Double = 0.0, h: Double = 0.0) {
        val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.BUTT
            strokeJoin = Paint.Join.MITER
        }
        for (op in ops) {
            when (op.t) {
                "rect" -> {
                    fill.color = colorOf(op.c, op.a)
                    canvas.drawRect(op.x.toFloat(), op.y.toFloat(), (op.x + op.w).toFloat(), (op.y + op.h).toFloat(), fill)
                }
                "oval" -> {
                    fill.color = colorOf(op.c, op.a)
                    canvas.drawOval(op.x.toFloat(), op.y.toFloat(), (op.x + op.w).toFloat(), (op.y + op.h).toFloat(), fill)
                }
                "rrect" -> {
                    fill.color = colorOf(op.c, op.a)
                    canvas.drawRoundRect(op.x.toFloat(), op.y.toFloat(), (op.x + op.w).toFloat(), (op.y + op.h).toFloat(), op.r.toFloat(), op.r.toFloat(), fill)
                }
                "rrstroke" -> {
                    stroke.color = colorOf(op.c, op.a)
                    stroke.strokeWidth = op.lw.toFloat()
                    canvas.drawRoundRect(op.x.toFloat(), op.y.toFloat(), (op.x + op.w).toFloat(), (op.y + op.h).toFloat(), op.r.toFloat(), op.r.toFloat(), stroke)
                }
                "poly" -> {
                    if (op.pts.isEmpty()) continue
                    val path = Path()
                    path.moveTo(op.pts[0].first.toFloat(), op.pts[0].second.toFloat())
                    for (i in 1 until op.pts.size) path.lineTo(op.pts[i].first.toFloat(), op.pts[i].second.toFloat())
                    path.close()
                    fill.color = colorOf(op.c, op.a)
                    canvas.drawPath(path, fill)
                }
                "path" -> {
                    if (op.pts.isEmpty()) continue
                    val path = Path()
                    path.moveTo(op.pts[0].first.toFloat(), op.pts[0].second.toFloat())
                    for (i in 1 until op.pts.size) path.lineTo(op.pts[i].first.toFloat(), op.pts[i].second.toFloat())
                    stroke.color = colorOf(op.c, op.a)
                    stroke.strokeWidth = op.lw.toFloat()
                    canvas.drawPath(path, stroke)
                }
                "tile" -> drawTile(canvas, op, pxPerDp)
                "photo" -> if (photo != null) {
                    // A car picture comes with its own rect from the engine; the person's photo fills the widget.
                    if (op.w > 0 && op.h > 0) {
                        canvas.drawBitmap(
                            photo, null,
                            RectF(op.x.toFloat(), op.y.toFloat(), (op.x + op.w).toFloat(), (op.y + op.h).toFloat()),
                            Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
                        )
                    } else {
                        drawPhoto(canvas, photo, w, h)
                    }
                }
            }
        }
    }

    // One period of the pattern is drawn once, then repeated.
    private fun drawTile(canvas: Canvas, op: ThemeEngine.Op, pxPerDp: Float) {
        if (op.tw <= 0 || op.th <= 0) return
        val tileW = max(1, (op.tw * pxPerDp).roundToInt())
        val tileH = max(1, (op.th * pxPerDp).roundToInt())
        val tile = Bitmap.createBitmap(tileW, tileH, Bitmap.Config.ARGB_8888)
        val tileCanvas = Canvas(tile)
        tileCanvas.scale(tileW / op.tw.toFloat(), tileH / op.th.toFloat())
        drawOps(tileCanvas, op.ops, pxPerDp)
        canvas.save()
        canvas.clipRect(op.x.toFloat(), op.y.toFloat(), (op.x + op.w).toFloat(), (op.y + op.h).toFloat())
        val target = RectF()
        var ty = op.y
        while (ty < op.y + op.h) {
            var tx = op.x
            while (tx < op.x + op.w) {
                target.set(tx.toFloat(), ty.toFloat(), (tx + op.tw).toFloat(), (ty + op.th).toFloat())
                canvas.drawBitmap(tile, null, target, null)
                tx += op.tw
            }
            ty += op.th
        }
        canvas.restore()
        tile.recycle()
    }

    // "Aspect fill", as catalogCoverRect on the iPhone.
    private fun drawPhoto(canvas: Canvas, photo: Bitmap, w: Double, h: Double) {
        val scale = max(w / max(1, photo.width), h / max(1, photo.height))
        val dw = photo.width * scale
        val dh = photo.height * scale
        val left = (w - dw) / 2
        val top = (h - dh) / 2
        canvas.drawBitmap(photo, null, RectF(left.toFloat(), top.toFloat(), (left + dw).toFloat(), (top + dh).toFloat()), Paint(Paint.FILTER_BITMAP_FLAG))
    }

    private fun drawAt(canvas: Canvas, x: Double, y: Double, ops: List<ThemeEngine.Op>, pxPerDp: Float) {
        canvas.save()
        canvas.translate(x.toFloat(), y.toFloat())
        drawOps(canvas, ops, pxPerDp)
        canvas.restore()
    }

    // ---- Text ------------------------------------------------------------------

    // Lazy: the model code runs in plain JVM unit tests, where fonts do not exist.
    private val MEDIUM: Typeface by lazy { Typeface.create("sans-serif-medium", Typeface.NORMAL) }
    private val MONO_BOLD: Typeface by lazy { Typeface.create(Typeface.MONOSPACE, Typeface.BOLD) }
    private val HEAVY: Typeface by lazy {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) Typeface.create(Typeface.DEFAULT, 800, false) else Typeface.DEFAULT_BOLD
    }

    /** The same roles get the monospaced face as catalogFont on the iPhone. */
    fun typeface(theme: ThemeEngine.Theme, role: String): Typeface {
        val mono = theme.font == "mono" || theme.font == "pixel"
        val pixel = theme.font == "pixel"
        return when (role) {
            "time" -> if (mono) MONO_BOLD else HEAVY
            "label" -> if (mono) MONO_BOLD else MEDIUM
            "title", "tile" -> if (pixel) MONO_BOLD else Typeface.DEFAULT_BOLD
            "rowTitle" -> if (pixel) MONO_BOLD else MEDIUM
            else -> if (pixel) Typeface.MONOSPACE else MEDIUM
        }
    }

    private enum class Align { START, CENTER, END }

    /**
     * Writes [text] at the top-left corner (x, y) in at most [lines] lines. Like
     * minimumScaleFactor on the iPhone, a long text gets smaller first, down to
     * [minScale], and is cut with "…" only after that. Returns the height used.
     */
    private fun text(
        canvas: Canvas,
        text: String,
        x: Double,
        y: Double,
        maxWidth: Double,
        size: Double,
        face: Typeface,
        color: Int,
        lines: Int = 1,
        minScale: Double = 0.7,
        align: Align = Align.START
    ): Double {
        if (text.isEmpty() || maxWidth <= 1) return 0.0
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = face
            this.color = color
        }
        var current = size
        val floor = size * minScale
        if (lines <= 1) {
            paint.textSize = current.toFloat()
            while (paint.measureText(text) > maxWidth && current > floor) {
                current = max(floor, current - size * 0.04)
                paint.textSize = current.toFloat()
            }
            val shown = TextUtils.ellipsize(text, paint, maxWidth.toFloat(), TextUtils.TruncateAt.END).toString()
            val width = paint.measureText(shown)
            val left = when (align) {
                Align.START -> x
                Align.CENTER -> x + (maxWidth - width) / 2
                Align.END -> x + maxWidth - width
            }
            val metrics = paint.fontMetrics
            canvas.drawText(shown, left.toFloat(), (y - metrics.ascent).toFloat(), paint)
            return (metrics.descent - metrics.ascent).toDouble()
        }
        var layout: StaticLayout
        while (true) {
            paint.textSize = current.toFloat()
            layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, max(1, maxWidth.toInt()))
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setIncludePad(false)
                .setMaxLines(lines)
                .setEllipsize(TextUtils.TruncateAt.END)
                .build()
            val cut = layout.lineCount > 0 && layout.getEllipsisCount(layout.lineCount - 1) > 0
            if (!cut || current <= floor) break
            current = max(floor, current - size * 0.04)
        }
        canvas.save()
        canvas.translate(x.toFloat(), y.toFloat())
        layout.draw(canvas)
        canvas.restore()
        return layout.height.toDouble()
    }

    private fun lineHeight(size: Double, face: Typeface): Double {
        val paint = TextPaint().apply {
            typeface = face
            textSize = size.toFloat()
        }
        val metrics = paint.fontMetrics
        return (metrics.descent - metrics.ascent).toDouble()
    }

    private fun measure(text: String, size: Double, face: Typeface): Double {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = face
            textSize = size.toFloat()
        }
        return paint.measureText(text).toDouble()
    }

    // ---- Widget ----------------------------------------------------------------

    /** Where the live timer and the day buttons sit, in dp from the top-left corner. */
    data class Placement(
        val timerX: Double,
        val timerY: Double,
        val timerSize: Double,
        val timerWidth: Double,
        val navTop: Double,
        val navRight: Double
    )

    data class Extras(
        val tileValues: Map<String, String>,
        val tileIds: List<String>,
        val blockLines: List<String>,
        val title: String,
        val footer: String,
        val showTiles: Boolean,
        val showFooter: Boolean,
        val viewingToday: Boolean,
        val viewDate: LocalDate,
        val today: LocalDate
    )

    /** The picture of the widget plus where the timer and the buttons go. */
    fun draw(
        pack: JsonObject?,
        theme: ThemeEngine.Theme,
        model: Model,
        extras: Extras,
        lang: String,
        family: String,
        widthDp: Double,
        heightDp: Double,
        pxPerDp: Float,
        photo: Bitmap?
    ): Pair<Bitmap, Placement> {
        val sizes = ThemeEngine.layout(pack, family, theme.tweaks.compact)
        val large = family == "large"
        val geo = ThemeEngine.geometry(
            sizes, family, widthDp, heightDp,
            header = large,
            tiles = large && extras.showTiles && extras.tileIds.size == 3,
            blocks = large && extras.blockLines.isNotEmpty(),
            footer = large && extras.showFooter
        )
        val bitmap = Bitmap.createBitmap(
            max(1, (widthDp * pxPerDp).roundToInt()),
            max(1, (heightDp * pxPerDp).roundToInt()),
            Bitmap.Config.ARGB_8888
        )
        val canvas = Canvas(bitmap)
        canvas.scale(pxPerDp, pxPerDp)
        // The rounded corners of the iPhone widget.
        val clip = Path().apply {
            addRoundRect(RectF(0f, 0f, widthDp.toFloat(), heightDp.toFloat()), theme.radiusWidget.toFloat(), theme.radiusWidget.toFloat(), Path.Direction.CW)
        }
        canvas.clipPath(clip)
        drawOps(canvas, ThemeEngine.surfaceOps(pack, theme, widthDp, heightDp, photo != null, family), pxPerDp, photo, widthDp, heightDp)

        val p = theme
        var navTop = 0.0
        var navRight = 0.0
        geo.header?.let { box ->
            navTop = box.y + (box.h - 20) / 2
            navRight = widthDp - (box.x + box.w)
            drawHeader(canvas, theme, box, extras, sizes, lang, pack, pxPerDp)
        }
        val hero = geo.hero ?: return bitmap to Placement(0.0, 0.0, 0.0, 0.0, navTop, navRight)
        val timerSpot = drawHero(canvas, theme, model, hero, sizes, pxPerDp)
        geo.card?.let { drawCard(canvas, theme, model, it, sizes, pxPerDp) }
        if (large) {
            geo.list?.let { drawList(canvas, theme, model, it, sizes, ThemeEngine.listCapacity(sizes, it), pxPerDp) }
            geo.blocks?.let { box ->
                drawAt(canvas, box.x, box.y, ThemeEngine.cardOps(theme, box.w, box.h, "inner"), pxPerDp)
                val pad = sizes["innerPadding"] ?: 9.0
                var y = box.y + pad
                val face = typeface(theme, "sub")
                val size = sizes["rowSub"] ?: 9.0
                for (line in extras.blockLines) {
                    text(canvas, line, box.x + pad, y, box.w - 2 * pad, size, face, colorOf(p.color("textSecondary")))
                    y += size * 1.45
                }
            }
            if (geo.tiles.size == 3) {
                geo.tiles.forEachIndexed { index, box ->
                    val id = extras.tileIds[index]
                    drawTile(canvas, theme, box, extras.tileValues[id] ?: "—", ThemeEngine.text(pack, lang, "tile_$id"), sizes, pxPerDp)
                }
            }
            geo.footer?.let { box ->
                text(
                    canvas, extras.footer, box.x, box.y, box.w, sizes["footer"] ?: 9.0,
                    typeface(theme, "sub"), colorOf(p.color("textMuted")), align = Align.END
                )
            }
        }
        return bitmap to Placement(timerSpot.first, timerSpot.second, sizes["sub"] ?: 10.0, hero.w, navTop, navRight)
    }

    private fun drawHeader(
        canvas: Canvas,
        theme: ThemeEngine.Theme,
        box: ThemeEngine.Box,
        extras: Extras,
        sizes: Map<String, Double>,
        lang: String,
        pack: JsonObject?,
        pxPerDp: Float
    ) {
        val buttonsW = 22.0 * 3 + 3 * 2
        val dayText = dayLabel(pack, lang, extras.viewDate, extras.today)
        val subSize = sizes["rowSub"] ?: 9.0
        val dayW = min(box.w * 0.35, measure(dayText, subSize, typeface(theme, "sub")))
        val dayX = box.x + box.w - buttonsW - 6 - dayW
        val headerSize = sizes["header"] ?: 12.0
        val titleH = lineHeight(headerSize, typeface(theme, "title"))
        text(
            canvas, extras.title, box.x, box.y + (box.h - titleH) / 2, dayX - box.x - 6, headerSize,
            typeface(theme, "title"), colorOf(theme.color("textPrimary"))
        )
        val dayH = lineHeight(subSize, typeface(theme, "sub"))
        text(canvas, dayText, dayX, box.y + (box.h - dayH) / 2, dayW, subSize, typeface(theme, "sub"), colorOf(theme.color("textSecondary")))
        var x = box.x + box.w - buttonsW
        val top = box.y + (box.h - 20) / 2
        listOf("prev", "today", "next").forEach { kind ->
            val glyphColor = if (kind == "today" && !extras.viewingToday) theme.color("accent") else theme.color("textSecondary")
            drawNavButton(canvas, theme, x, top, kind, colorOf(glyphColor))
            x += 22 + 3
        }
    }

    // A pill with a chevron or a dot, as addNavButton on the iPhone.
    private fun drawNavButton(canvas: Canvas, theme: ThemeEngine.Theme, x: Double, y: Double, kind: String, glyph: Int) {
        val w = 22f
        val h = 20f
        val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = colorOf(theme.color("iconTile")) }
        val border = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeWidth = 0.8f
            color = colorOf(theme.color("border"))
        }
        val rect = RectF(x.toFloat(), y.toFloat(), x.toFloat() + w, y.toFloat() + h)
        canvas.drawRoundRect(rect, h / 2, h / 2, fill)
        canvas.drawRoundRect(rect, h / 2, h / 2, border)
        val cx = rect.centerX()
        val cy = rect.centerY()
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = glyph }
        when (kind) {
            "today" -> canvas.drawCircle(cx, cy, 3f, paint)
            else -> {
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = 1.6f
                paint.strokeCap = Paint.Cap.ROUND
                paint.strokeJoin = Paint.Join.ROUND
                val dir = if (kind == "prev") -1f else 1f
                val path = Path().apply {
                    moveTo(cx - dir * 1.6f, cy - 3.6f)
                    lineTo(cx + dir * 1.8f, cy)
                    lineTo(cx - dir * 1.6f, cy + 3.6f)
                }
                canvas.drawPath(path, paint)
            }
        }
    }

    /** Draws the hero; returns where the live timer line starts. */
    private fun drawHero(
        canvas: Canvas,
        theme: ThemeEngine.Theme,
        model: Model,
        box: ThemeEngine.Box,
        sizes: Map<String, Double>,
        pxPerDp: Float
    ): Pair<Double, Double> {
        val labelSize = sizes["label"] ?: 8.0
        val iconSize = sizes["icon"] ?: 24.0
        val titleSize = sizes["title"] ?: 12.0
        val timeSize = sizes["time"] ?: 19.0
        val subSize = sizes["sub"] ?: 9.5
        var y = box.y
        y += text(
            canvas, model.label, box.x, y, box.w, labelSize, typeface(theme, "label"),
            colorOf(theme.color(if (model.labelAccent) "accent" else "label"))
        ).coerceAtLeast(lineHeight(labelSize, typeface(theme, "label")))
        y += labelSize * 0.6
        // Icon tile and subject side by side, the subject centred on the tile.
        drawAt(canvas, box.x, y, ThemeEngine.cardOps(theme, iconSize, iconSize, "icon"), pxPerDp)
        text(
            canvas, model.icon.ifEmpty { "📘" }, box.x, y + (iconSize - lineHeight(iconSize * 0.5, Typeface.DEFAULT)) / 2,
            iconSize, iconSize * 0.5, Typeface.DEFAULT, Color.BLACK, minScale = 1.0, align = Align.CENTER
        )
        val titleX = box.x + iconSize + 7
        val titleW = box.w - iconSize - 7
        val titleBitmapH = measureLines(model.subject, titleSize, typeface(theme, "title"), titleW, 2)
        val rowH = max(iconSize, titleBitmapH)
        text(
            canvas, model.subject, titleX, y + (rowH - titleBitmapH) / 2, titleW, titleSize,
            typeface(theme, "title"), colorOf(theme.color("textPrimary")), lines = 2, minScale = 0.65
        )
        y += rowH + labelSize * 0.7
        if (model.time.isNotEmpty()) {
            y += text(canvas, model.time, box.x, y, box.w, timeSize, typeface(theme, "time"), colorOf(theme.color("time")), minScale = 0.6)
        }
        val timerSpot = box.x to y
        if (model.timer == null && model.sub.isNotEmpty()) {
            text(canvas, model.sub, box.x, y, box.w, subSize, typeface(theme, "sub"), colorOf(theme.color("sub")))
        }
        if (model.dots.isNotEmpty()) {
            val dot = sizes["dot"] ?: 4.5
            val gap = sizes["dotGap"] ?: 3.5
            drawAt(canvas, box.x, box.y + box.h - dot, ThemeEngine.dotsOps(theme, model.dots, dot, gap), pxPerDp)
        }
        return timerSpot
    }

    private fun measureLines(text: String, size: Double, face: Typeface, width: Double, lines: Int): Double {
        if (text.isEmpty()) return 0.0
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = face
            textSize = size.toFloat()
        }
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, max(1, width.toInt()))
            .setIncludePad(false)
            .setMaxLines(lines)
            .setEllipsize(TextUtils.TruncateAt.END)
            .build()
        return layout.height.toDouble()
    }

    private fun cardPadding(theme: ThemeEngine.Theme, sizes: Map<String, Double>): Double =
        (sizes["innerPadding"] ?: 9.0) + if (theme.innerFrame.style == "pixel") theme.innerFrame.width else 0.0

    private fun drawCard(canvas: Canvas, theme: ThemeEngine.Theme, model: Model, box: ThemeEngine.Box, sizes: Map<String, Double>, pxPerDp: Float) {
        drawAt(canvas, box.x, box.y, ThemeEngine.cardOps(theme, box.w, box.h, "inner"), pxPerDp)
        val pad = cardPadding(theme, sizes)
        val labelSize = sizes["label"] ?: 8.5
        val rowTitle = sizes["rowTitle"] ?: 10.0
        val rowSub = sizes["rowSub"] ?: 8.5
        val innerW = box.w - 2 * pad
        var y = box.y + pad
        text(canvas, model.cardHeader, box.x + pad, y, innerW, labelSize, typeface(theme, "label"), colorOf(theme.color("cardLabel")))
        y += labelSize * 1.3
        if (model.cardRows.isEmpty()) {
            y += 4
            text(
                canvas, model.cardEmpty.ifEmpty { "—" }, box.x + pad, y, innerW, rowSub, typeface(theme, "sub"),
                colorOf(theme.color("textSecondary")), lines = 2
            )
            return
        }
        model.cardRows.take(ThemeEngine.cardCapacity(sizes, box)).forEach { row ->
            y += 4
            val iconText = "${row.icon} "
            val iconW = measure(iconText, rowTitle, Typeface.DEFAULT)
            text(canvas, iconText, box.x + pad, y, iconW + 1, rowTitle, Typeface.DEFAULT, colorOf(theme.color("textPrimary")), minScale = 1.0)
            text(canvas, row.title, box.x + pad + iconW, y, innerW - iconW, rowTitle, typeface(theme, "rowTitle"), colorOf(theme.color("textPrimary")))
            y += rowTitle * 1.25
            text(canvas, row.sub, box.x + pad, y, innerW, rowSub, typeface(theme, "sub"), colorOf(theme.color("textSecondary")))
            y += rowSub * 1.25
        }
    }

    private fun drawList(
        canvas: Canvas,
        theme: ThemeEngine.Theme,
        model: Model,
        box: ThemeEngine.Box,
        sizes: Map<String, Double>,
        capacity: Int,
        pxPerDp: Float
    ) {
        drawAt(canvas, box.x, box.y, ThemeEngine.cardOps(theme, box.w, box.h, "inner"), pxPerDp)
        val pad = cardPadding(theme, sizes)
        val labelSize = sizes["label"] ?: 8.5
        val rowSize = sizes["listRow"] ?: 10.5
        val rowSub = sizes["rowSub"] ?: 9.0
        val innerW = box.w - 2 * pad
        var y = box.y + pad
        text(canvas, model.listHeader, box.x + pad, y, innerW, labelSize, typeface(theme, "label"), colorOf(theme.color("cardLabel")))
        y += labelSize * 1.6
        val rows = model.list
        val start = max(0, min(rows.size - capacity, model.listActive - 1))
        rows.drop(start).take(capacity).forEach { row ->
            y += rowSize * 0.45
            val active = row.state == "active"
            val face = typeface(theme, if (active) "rowTitle" else "sub")
            val lineH = rowSize * 1.25
            var x = box.x + pad
            val timeW = measure(row.time, rowSize, face)
            text(canvas, row.time, x, y, timeW + 1, rowSize, face, colorOf(theme.color(if (active) "accent" else "textSecondary")), minScale = 1.0)
            x += timeW + 6
            val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor(subjectColor(row.color, theme.isLight)) }
            val textH = lineHeight(rowSize, face)
            canvas.drawCircle((x + 2.5).toFloat(), (y + textH / 2).toFloat(), 2.5f, dotPaint)
            x += 5 + 6
            val detailW = if (row.detail.isEmpty()) 0.0 else min(innerW * 0.4, measure(row.detail, rowSub, typeface(theme, "sub")))
            if (detailW > 0) {
                val detailH = lineHeight(rowSub, typeface(theme, "sub"))
                text(
                    canvas, row.detail, box.x + pad + innerW - detailW, y + (textH - detailH) / 2, detailW, rowSub,
                    typeface(theme, "sub"), colorOf(theme.color("textMuted")), align = Align.END
                )
            }
            val titleColor = when {
                active -> theme.color("textPrimary")
                row.state == "done" -> ThemeEngine.TColor(theme.color("textMuted").c, 0.8)
                else -> theme.color("textPrimary")
            }
            text(canvas, row.title, x, y, box.x + pad + innerW - detailW - (if (detailW > 0) 6 else 0) - x, rowSize, face, colorOf(titleColor))
            y += lineH
        }
    }

    private fun drawTile(
        canvas: Canvas,
        theme: ThemeEngine.Theme,
        box: ThemeEngine.Box,
        value: String,
        label: String,
        sizes: Map<String, Double>,
        pxPerDp: Float
    ) {
        drawAt(canvas, box.x, box.y, ThemeEngine.cardOps(theme, box.w, box.h, "tile"), pxPerDp)
        val valueSize = sizes["tileValue"] ?: 14.0
        val labelSize = sizes["tileLabel"] ?: 8.0
        val valueH = lineHeight(valueSize, typeface(theme, "tile"))
        val labelH = lineHeight(labelSize, typeface(theme, "sub"))
        var y = box.y + (box.h - valueH - labelH) / 2
        text(canvas, value, box.x + 4, y, box.w - 8, valueSize, typeface(theme, "tile"), colorOf(theme.color("textPrimary")), align = Align.CENTER)
        y += valueH
        text(canvas, label, box.x + 4, y, box.w - 8, labelSize, typeface(theme, "sub"), colorOf(theme.color("textMuted")), align = Align.CENTER)
    }

    // ---- RemoteViews -------------------------------------------------------------

    /** Pixels per dp for the picture, kept low enough for the launcher's bitmap limit. */
    fun pixelScale(density: Float, widthDp: Double, heightDp: Double): Float {
        val maxBytes = 6_000_000.0
        val fit = sqrt(maxBytes / 4 / max(1.0, widthDp * heightDp)).toFloat()
        return min(density, fit).coerceAtLeast(1f)
    }

    /** A car style shows its car (from the APK); the other styles the person's own photo, if any. */
    private fun photoFor(
        context: Context,
        pack: JsonObject?,
        theme: ThemeEngine.Theme,
        family: String,
        widthDp: Double,
        heightDp: Double,
        pxPerDp: Float,
        photoUri: String
    ): Bitmap? {
        val preset = theme.bgPreset
        if (preset != null) {
            val place = ThemeEngine.photoRect(pack, preset, family, widthDp, heightDp)
            return BgPresetImages.load(context, preset, (place.w * pxPerDp).roundToInt())
        }
        return if (photoUri.isNotBlank()) {
            WidgetBackground.cachedPhoto(context, photoUri, (widthDp * pxPerDp).roundToInt(), (heightDp * pxPerDp).roundToInt())
        } else null
    }

    /**
     * Only the background of a catalog style (picture, scrim, frame), for the classic
     * "full" layout drawn over it by the widget provider.
     */
    fun surfaceBitmap(
        context: Context,
        pack: JsonObject?,
        theme: ThemeEngine.Theme,
        family: String,
        widthDp: Double,
        heightDp: Double,
        photoUri: String
    ): Bitmap {
        val scale = pixelScale(context.resources.displayMetrics.density, widthDp, heightDp)
        val photo = photoFor(context, pack, theme, family, widthDp, heightDp, scale, photoUri)
        val bitmap = Bitmap.createBitmap(
            max(1, (widthDp * scale).roundToInt()),
            max(1, (heightDp * scale).roundToInt()),
            Bitmap.Config.ARGB_8888
        )
        val canvas = Canvas(bitmap)
        canvas.scale(scale, scale)
        val radius = theme.radiusWidget.toFloat()
        canvas.clipPath(Path().apply { addRoundRect(RectF(0f, 0f, widthDp.toFloat(), heightDp.toFloat()), radius, radius, Path.Direction.CW) })
        drawOps(canvas, ThemeEngine.surfaceOps(pack, theme, widthDp, heightDp, photo != null, family), scale, photo, widthDp, heightDp)
        return bitmap
    }

    /**
     * The widget for a catalog style. The caller sets the taps: catalog_root opens
     * the app, catalog_prev / catalog_today / catalog_next move the day.
     */
    fun views(
        context: Context,
        pack: JsonObject?,
        theme: ThemeEngine.Theme,
        model: Model,
        extras: Extras,
        lang: String,
        family: String,
        widthDp: Double,
        heightDp: Double,
        photoUri: String,
        nowDate: LocalDate,
        now: LocalTime
    ): RemoteViews {
        val density = context.resources.displayMetrics.density
        val scale = pixelScale(density, widthDp, heightDp)
        val photo = photoFor(context, pack, theme, family, widthDp, heightDp, scale, photoUri)
        val (bitmap, place) = draw(pack, theme, model, extras, lang, family, widthDp, heightDp, scale, photo)
        val views = RemoteViews(context.packageName, R.layout.widget_catalog)
        views.setImageViewBitmap(R.id.catalog_image, bitmap)
        views.setContentDescription(
            R.id.catalog_image,
            listOf(model.label, model.subject, model.time, model.sub).filter { it.isNotBlank() }.joinToString(", ")
        )
        fun px(dp: Double) = (dp * density).roundToInt()

        val timer = model.timer
        if (timer != null) {
            val mono = theme.font == "pixel"
            val row = if (mono) R.id.catalog_timer_row_mono else R.id.catalog_timer_row
            val other = if (mono) R.id.catalog_timer_row else R.id.catalog_timer_row_mono
            val before = if (mono) R.id.catalog_timer_before_mono else R.id.catalog_timer_before
            val chrono = if (mono) R.id.catalog_timer_mono else R.id.catalog_timer
            val after = if (mono) R.id.catalog_timer_after_mono else R.id.catalog_timer_after
            val template = ThemeEngine.text(pack, lang, timer.key, mapOf("t" to "\u0000"))
            val parts = template.split("\u0000")
            val color = colorOf(theme.color("sub"))
            val size = place.timerSize.toFloat()
            views.setViewVisibility(R.id.catalog_timer_box, View.VISIBLE)
            views.setViewVisibility(row, View.VISIBLE)
            views.setViewVisibility(other, View.GONE)
            views.setViewPadding(R.id.catalog_timer_box, px(place.timerX), px(place.timerY), 0, 0)
            listOf(before to parts.getOrElse(0) { "" }, after to parts.getOrElse(1) { "" }).forEach { (id, value) ->
                views.setTextViewText(id, value)
                views.setTextColor(id, color)
                views.setTextViewTextSize(id, TypedValue.COMPLEX_UNIT_DIP, size)
                views.setViewVisibility(id, if (value.isEmpty()) View.GONE else View.VISIBLE)
            }
            val remainingMs = Duration.between(nowDate.atTime(now), timer.date.atTime(timer.target)).toMillis().coerceAtLeast(0)
            views.setChronometer(chrono, SystemClock.elapsedRealtime() + remainingMs, null, true)
            views.setChronometerCountDown(chrono, true)
            views.setTextColor(chrono, color)
            views.setTextViewTextSize(chrono, TypedValue.COMPLEX_UNIT_DIP, size)
        } else {
            views.setViewVisibility(R.id.catalog_timer_box, View.GONE)
            views.setChronometer(R.id.catalog_timer, SystemClock.elapsedRealtime(), null, false)
            views.setChronometer(R.id.catalog_timer_mono, SystemClock.elapsedRealtime(), null, false)
        }

        if (family == "large") {
            views.setViewVisibility(R.id.catalog_nav_box, View.VISIBLE)
            views.setViewPadding(R.id.catalog_nav_box, 0, px(place.navTop), px(place.navRight), 0)
        } else {
            views.setViewVisibility(R.id.catalog_nav_box, View.GONE)
        }
        return views
    }

    // ---- Tiles, blocks and footer ---------------------------------------------------

    fun tileValues(
        tasks: Int,
        upcomingExams: Int,
        streak: Int,
        average: Double?,
        attendance: Int?,
        model: Model,
        today: LocalDate,
        now: LocalTime
    ): Map<String, String> {
        val lessonsLeft = if (model.dayDate == today) model.dayLessons.count { it.end.isAfter(now) } else model.dayLessons.size
        return mapOf(
            "tasks" to tasks.toString(),
            "exams" to upcomingExams.toString(),
            "load" to model.dayLessons.size.toString(),
            "streak" to streak.toString(),
            "lessons_left" to lessonsLeft.toString(),
            "gpa" to (average?.let { String.format(Locale.US, "%.1f", it) } ?: "—"),
            "attendance" to (attendance?.let { "$it%" } ?: "—")
        )
    }

    /** At most two lines for the blocks card, in the order of the person's blocks; the week first. */
    fun blockLines(
        pack: JsonObject?,
        config: JsonObject?,
        lang: String,
        use12h: Boolean,
        blockIds: List<String>,
        tasks: List<String>,
        nextExam: ExamEntry?,
        model: Model,
        weekLine: Map<String, Any>?
    ): List<String> {
        fun t(key: String, vars: Map<String, Any>) = ThemeEngine.text(pack, lang, key, vars)
        val lines = mutableListOf<String>()
        for (id in blockIds.filter { it != "timeline" }) {
            when (id) {
                "tasks" -> tasks.take(2).filter { it.isNotBlank() }.takeIf { it.isNotEmpty() }
                    ?.let { lines.add(t("blockTasks", mapOf("v" to it.joinToString(", ")))) }
                "exams" -> nextExam?.date?.let { date ->
                    lines.add(t("blockExams", mapOf("v" to "${dayMonth(lang, date)} ${nextExam.subject}")))
                }
                "next_day" -> {
                    val nextDate = ScheduleEngine.findNextSchoolDate(config, model.dayDate, 1)
                    val first = ScheduleEngine.resolve(config, nextDate).lessons.firstOrNull()
                    if (first != null) {
                        val weekday = ThemeEngine.dayName(pack, lang, nextDate.dayOfWeek.value % 7, 1, 1).substringBefore(",")
                        lines.add(t("blockNextDay", mapOf("v" to "$weekday ${time(first.start, use12h)} · ${first.name}")))
                    }
                }
                "free_windows" -> {
                    val day = ScheduleEngine.resolve(config, model.dayDate)
                    ScheduleEngine.freeWindows(day.lessons, day.breaks).firstOrNull()?.let { (start, end) ->
                        lines.add(t("blockWindow", mapOf("v" to "${time(start, use12h)}–${time(end, use12h)}")))
                    }
                }
            }
        }
        if (weekLine != null) lines.add(0, t("blockWeek", weekLine))
        return lines.distinct().take(2)
    }

    fun footer(pack: JsonObject?, lang: String, model: Model, battery: Int?, tasks: Int): String {
        val parts = mutableListOf(
            ThemeEngine.text(pack, lang, "footer", mapOf("date" to dayMonth(lang, model.dayDate), "n" to model.dayLessons.size))
        )
        if (battery != null) parts.add(ThemeEngine.text(pack, lang, "battery", mapOf("n" to battery)))
        if (tasks > 0) parts.add("✓ $tasks")
        return parts.joinToString("  ·  ")
    }
}

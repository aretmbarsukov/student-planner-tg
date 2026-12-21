package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToLong
import kotlin.math.sin

/**
 * Kotlin port of the THEME_ENGINE block of template.js: the catalog styles of
 * shared/widget-themes.json turned into drawing commands. Pure code (no Android
 * API) so ThemeEngineTest can check it against the JavaScript output through
 * src/test/resources/theme-ops.golden.json. Keep both in step: same numbers, same order.
 */
object ThemeEngine {

    data class TColor(val c: String, val a: Double)

    data class Frame(
        val style: String,
        val colors: List<String>,
        val alpha: Double,
        val width: Double,
        val glow: Double,
        val step: Double
    )

    data class Texture(val type: String, val cell: Double, val line: Double, val light: TColor, val dark: TColor)

    data class Tweaks(
        val accent: String = "theme",
        val glass: String = "normal",
        val compact: Boolean = false,
        val frame: String = "theme",
        val texture: Boolean = true,
        /** The car of a car style (bgPresets); "" when the pack has none. */
        val bgPreset: String = "",
        val bgDim: String = "medium",
        /** "card": the catalog layout with the "next" card; "full": the classic layout with blocks. */
        val layout: String = "card"
    ) {
        fun toJson(): JsonObject = JsonObject().apply {
            addProperty("accent", accent)
            addProperty("glass", glass)
            addProperty("compact", compact)
            addProperty("frame", frame)
            addProperty("texture", texture)
            addProperty("bgPreset", bgPreset)
            addProperty("bgDim", bgDim)
            addProperty("layout", layout)
        }
    }

    /** One car background of the pack: a new car is one entry in bgPresets plus its picture. */
    data class BgPreset(
        val id: String,
        val emoji: String,
        val name: String,
        val accent: String,
        val file: String,
        val w: Int,
        val h: Int,
        val focus: List<Double>
    )

    /** Where a car picture goes: may reach past the widget, never stretched. */
    data class PhotoRect(val mode: String, val x: Double, val y: Double, val w: Double, val h: Double)

    data class Theme(
        val id: String,
        val n: Int,
        val emoji: String,
        val names: Map<String, String>,
        val isLight: Boolean,
        val bgType: String,
        val bgColors: List<String>,
        val bgAngle: Double,
        val texture: Texture,
        val frame: Frame,
        val innerFrame: Frame,
        val iconFrame: Frame,
        val font: String,
        val palette: Map<String, TColor>,
        val dotColors: List<String>,
        val success: TColor,
        val warning: TColor,
        val danger: TColor,
        val highlight: TColor,
        val radiusWidget: Double,
        val radiusInner: Double,
        val tweaks: Tweaks,
        val category: String = "new",
        /** The car under a car style, or null. */
        val bgPreset: BgPreset? = null,
        /** The dark layer over the car picture, before any text. */
        val scrim: TColor? = null
    ) {
        fun color(key: String): TColor = palette[key] ?: TColor(if (isLight) "#1E1E1E" else "#FFFFFF", 1.0)
        fun name(lang: String): String = names[lang] ?: names["en"] ?: names["uk"] ?: id
    }

    /** rect, rrect, rrstroke, poly, path, oval, tile or photo; see template.js for the fields. */
    data class Op(
        val t: String,
        val x: Double = 0.0,
        val y: Double = 0.0,
        val w: Double = 0.0,
        val h: Double = 0.0,
        val r: Double = 0.0,
        val lw: Double = 0.0,
        val c: String = "#000000",
        val a: Double = 1.0,
        val pts: List<Pair<Double, Double>> = emptyList(),
        val tw: Double = 0.0,
        val th: Double = 0.0,
        val ops: List<Op> = emptyList()
    )

    data class Box(val x: Double, val y: Double, val w: Double, val h: Double)

    data class Geometry(
        val hero: Box?,
        val card: Box?,
        val header: Box?,
        val list: Box?,
        val blocks: Box?,
        val tiles: List<Box>,
        val footer: Box?
    )

    private val HEX = Regex("^#[0-9A-Fa-f]{6}$")
    private val FRAMES = listOf("none", "hairline", "neon_glow", "pixel")
    private val TEXTURES = listOf("none", "carbon", "pixel_grid")
    private val FONTS = listOf("default", "mono", "pixel")
    private val BG_TYPES = listOf("gradient", "solid", "glass", "texture")
    private val PALETTE_KEYS = listOf(
        "textPrimary", "textSecondary", "textMuted", "label", "cardLabel", "time", "accent",
        "border", "innerCard", "iconTile", "indicatorActive", "indicatorInactive"
    )
    private val GLOW_LAYERS = listOf(2.0 to 0.10, 1.2 to 0.18, 0.6 to 0.30)
    private val BG_DIMS = listOf("low", "medium", "high")
    private val LAYOUTS = listOf("card", "full")
    private val BG_FILE = Regex("^bg/[a-z0-9_]{2,40}\\.jpg$")
    private val ID = Regex("^[a-z0-9_]{2,40}$")
    private const val NEON_CHUNKS = 22
    private val WORD_SPLIT = Regex("[^\\p{L}\\p{N}]+")
    val DEFAULT_ACCENTS = listOf("blue", "indigo", "emerald", "amber", "rose", "teal")

    // ---- Small helpers ------------------------------------------------------

    fun round2(value: Double): Double = Math.round(value * 100).toDouble() / 100

    private fun clamp(value: Double, low: Double, high: Double): Double = min(high, max(low, value))

    private fun JsonObject.obj(key: String): JsonObject? =
        if (has(key) && get(key).isJsonObject) getAsJsonObject(key) else null

    private fun JsonObject.arr(key: String): JsonArray? =
        if (has(key) && get(key).isJsonArray) getAsJsonArray(key) else null

    private fun JsonObject.str(key: String): String? =
        if (has(key) && get(key).isJsonPrimitive && get(key).asJsonPrimitive.isString) get(key).asString else null

    private fun JsonObject.num(key: String): Double? =
        if (has(key) && get(key).isJsonPrimitive && get(key).asJsonPrimitive.isNumber) get(key).asDouble else null

    private fun hexList(array: JsonArray?, limit: Int): List<String> =
        (array ?: JsonArray()).mapNotNull { element ->
            if (element.isJsonPrimitive && element.asJsonPrimitive.isString && HEX.matches(element.asString)) element.asString.uppercase() else null
        }.take(limit)

    fun color(value: JsonElement?, fallback: String = "#000000"): TColor {
        if (value == null || value.isJsonNull) return TColor(fallback, 1.0)
        if (value.isJsonPrimitive && value.asJsonPrimitive.isString && HEX.matches(value.asString)) {
            return TColor(value.asString.uppercase(), 1.0)
        }
        if (value.isJsonObject) {
            val obj = value.asJsonObject
            val hex = obj.str("c")
            if (hex != null && HEX.matches(hex)) {
                val alpha = obj.num("a")
                return TColor(hex.uppercase(), if (alpha != null) clamp(alpha, 0.0, 1.0) else 1.0)
            }
        }
        return TColor(fallback, 1.0)
    }

    private fun hexToRgb(hex: String): IntArray {
        val value = hex.substring(1).toInt(16)
        return intArrayOf((value shr 16) and 255, (value shr 8) and 255, value and 255)
    }

    private fun rgbToHex(rgb: DoubleArray): String =
        "#" + rgb.joinToString("") { channel ->
            clamp(Math.round(channel).toDouble(), 0.0, 255.0).toInt().toString(16).padStart(2, '0')
        }.uppercase()

    /** Even stops: t = 0 is the first color, t = 1 the last. */
    fun mix(colors: List<String>, t: Double): String {
        if (colors.size == 1) return colors[0]
        val scaled = clamp(t, 0.0, 1.0) * (colors.size - 1)
        val index = min(colors.size - 2, floor(scaled).toInt())
        val local = scaled - index
        val a = hexToRgb(colors[index])
        val b = hexToRgb(colors[index + 1])
        return rgbToHex(DoubleArray(3) { i -> a[i] + (b[i] - a[i]) * local })
    }

    fun luminance(hex: String): Double {
        val channels = hexToRgb(hex).map { channel ->
            val value = channel / 255.0
            if (value <= 0.03928) value / 12.92 else ((value + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
    }

    fun contrast(a: String, b: String): Double {
        val la = luminance(a)
        val lb = luminance(b)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }

    // ---- Pack -----------------------------------------------------------

    fun parsePack(text: String): JsonObject? = try {
        val root = JsonParser.parseString(text)
        if (root.isJsonObject && (root.asJsonObject.arr("themes")?.size() ?: 0) > 0) root.asJsonObject else null
    } catch (_: Exception) {
        null
    }

    fun themeObjects(pack: JsonObject?): List<JsonObject> =
        (pack?.arr("themes") ?: JsonArray()).mapNotNull { element ->
            if (!element.isJsonObject) return@mapNotNull null
            val id = element.asJsonObject.str("id") ?: return@mapNotNull null
            if (Regex("^[a-z0-9_]{2,40}$").matches(id)) element.asJsonObject else null
        }.take(64)

    fun themeIds(pack: JsonObject?): List<String> = themeObjects(pack).mapNotNull { it.str("id") }

    fun isCatalog(pack: JsonObject?, id: String): Boolean = themeIds(pack).contains(id)

    /** Catalog style ids of one menu: "new" (the 12) or "auto" (the car collection). */
    fun themeIdsOf(pack: JsonObject?, category: String): List<String> =
        themeObjects(pack).filter { (it.str("category") ?: "new") == category }.mapNotNull { it.str("id") }

    /** The car backgrounds of the pack, checked like catalogBgPresets in template.js. */
    fun bgPresets(pack: JsonObject?): List<BgPreset> {
        val list = pack?.arr("bgPresets") ?: return emptyList()
        val result = mutableListOf<BgPreset>()
        for (element in list.take(64)) {
            if (!element.isJsonObject) continue
            val raw = element.asJsonObject
            val id = raw.str("id") ?: continue
            val file = raw.str("file") ?: continue
            val accent = raw.str("accent") ?: continue
            if (!ID.matches(id) || !BG_FILE.matches(file) || !HEX.matches(accent)) continue
            val w = raw.num("w")?.toInt() ?: continue
            val h = raw.num("h")?.toInt() ?: continue
            if (w <= 0 || w > 4096 || h <= 0 || h > 4096) continue
            val focusArray = raw.arr("focus")
            val focus = if (focusArray != null && focusArray.size() == 4 &&
                focusArray.all { it.isJsonPrimitive && it.asJsonPrimitive.isNumber }
            ) focusArray.map { clamp(it.asDouble, 0.0, 1.0) } else listOf(0.25, 0.25, 0.5, 0.5)
            if (focus[2] <= 0 || focus[3] <= 0) continue
            result.add(
                BgPreset(
                    id = id,
                    emoji = raw.str("emoji").orEmpty(),
                    name = (raw.str("name") ?: id).take(60),
                    accent = accent.uppercase(),
                    file = file,
                    w = w,
                    h = h,
                    focus = focus
                )
            )
        }
        return result
    }

    fun bgPreset(pack: JsonObject?, id: String): BgPreset? = bgPresets(pack).firstOrNull { it.id == id }

    fun accents(pack: JsonObject?): Map<String, String> {
        val source = pack?.obj("tweaks")?.obj("accents") ?: return DEFAULT_ACCENTS.associateWith { "#0A84FF" }
        return source.entrySet().associate { (key, value) -> key to color(value).c }
    }

    fun sanitizeTweaks(raw: JsonElement?, pack: JsonObject? = null): Tweaks {
        val source = if (raw != null && raw.isJsonObject) raw.asJsonObject else JsonObject()
        val accentIds = if (pack?.obj("tweaks")?.obj("accents") != null) accents(pack).keys.toList() else DEFAULT_ACCENTS
        val accent = source.str("accent")
        val glass = source.str("glass")
        val frame = source.str("frame")
        val compact = source.has("compact") && source.get("compact").isJsonPrimitive &&
            source.get("compact").asJsonPrimitive.isBoolean && source.get("compact").asBoolean
        val textureOff = source.has("texture") && source.get("texture").isJsonPrimitive &&
            source.get("texture").asJsonPrimitive.isBoolean && !source.get("texture").asBoolean
        val presets = bgPresets(pack).map { it.id }
        val preset = source.str("bgPreset")
        val dim = source.str("bgDim")
        val layout = source.str("layout")
        return Tweaks(
            accent = if (accent != null && accentIds.contains(accent)) accent else "theme",
            glass = if (glass in listOf("soft", "normal", "strong")) glass!! else "normal",
            compact = compact,
            frame = if (frame in listOf("theme", "hairline", "none")) frame!! else "theme",
            texture = !textureOff,
            bgPreset = if (preset != null && presets.contains(preset)) preset else presets.firstOrNull().orEmpty(),
            bgDim = if (dim in BG_DIMS) dim!! else "medium",
            layout = if (layout in LAYOUTS) layout!! else "card"
        )
    }

    private fun frameOf(raw: JsonObject?): Frame {
        val source = raw ?: JsonObject()
        val style = source.str("style").takeIf { it in FRAMES } ?: "none"
        val colors = hexList(source.arr("colors"), 4)
        fun number(key: String, fallback: Double, high: Double): Double =
            source.num(key)?.let { clamp(it, 0.0, high) } ?: fallback
        return Frame(
            style = if (colors.isNotEmpty()) style else "none",
            colors = colors.ifEmpty { listOf("#FFFFFF") },
            alpha = number("alpha", 1.0, 1.0),
            width = number("width", 1.0, 6.0),
            glow = number("glow", 0.0, 16.0),
            step = number("step", 3.0, 8.0)
        )
    }

    private fun hairline(color: TColor, alpha: Double, width: Double): Frame =
        Frame("hairline", listOf(color.c), clamp(alpha, 0.0, 1.0), clamp(width, 0.0, 6.0), 0.0, 3.0)

    private fun textureOf(raw: JsonObject?): Texture {
        val source = raw ?: JsonObject()
        val type = source.str("type").takeIf { it in TEXTURES } ?: "none"
        fun colorOf(hexKey: String, alphaKey: String, fallback: String): TColor {
            val obj = JsonObject()
            source.get(hexKey)?.let { obj.add("c", it) }
            source.get(alphaKey)?.let { obj.add("a", it) }
            return color(obj, fallback)
        }
        return Texture(
            type = type,
            cell = source.num("cell")?.let { clamp(it, 2.0, 24.0) } ?: 4.0,
            line = source.num("line")?.let { clamp(it, 0.25, 3.0) } ?: 0.75,
            light = colorOf("c", "a", "#FFFFFF"),
            dark = colorOf("dark", "darkA", "#000000")
        )
    }

    /** A catalog theme with the person's tweaks applied, or null for a classic theme. */
    fun resolve(pack: JsonObject?, id: String, rawTweaks: JsonElement? = null): Theme? {
        val theme = themeObjects(pack).firstOrNull { it.str("id") == id } ?: return null
        val tweaks = sanitizeTweaks(rawTweaks, pack)
        val isLight = theme.str("contrast") == "light"
        val defaults = pack?.obj("contrastDefaults")?.obj(if (isLight) "light" else "dark") ?: JsonObject()
        val source = theme.obj("palette") ?: JsonObject()
        val palette = linkedMapOf<String, TColor>()
        for (key in PALETTE_KEYS) palette[key] = color(source.get(key), if (isLight) "#1E1E1E" else "#FFFFFF")
        palette["sub"] = if (source.has("sub") && !source.get("sub").isJsonNull) color(source.get("sub")) else palette.getValue("textSecondary")
        val dotColors = hexList(source.arr("dotColors"), 8)

        // A car style takes the car's colour unless the person picked an accent of their own.
        val isCarStyle = theme.has("bgPreset") && theme.get("bgPreset").isJsonPrimitive &&
            theme.get("bgPreset").asJsonPrimitive.isBoolean && theme.get("bgPreset").asBoolean
        val preset = if (isCarStyle) bgPreset(pack, tweaks.bgPreset) else null
        val accentHex = if (tweaks.accent != "theme" && pack?.obj("tweaks")?.obj("accents") != null) {
            color(pack.obj("tweaks")!!.obj("accents")!!.get(tweaks.accent)).c
        } else preset?.accent
        if (accentHex != null) {
            val original = palette.getValue("accent").c
            for (key in listOf("time", "label", "cardLabel", "sub")) {
                val current = palette.getValue(key)
                if (current.c == original) palette[key] = TColor(accentHex, current.a)
            }
            palette["accent"] = TColor(accentHex, 1.0)
            palette["indicatorActive"] = TColor(accentHex, 1.0)
        }
        val glass = pack?.obj("tweaks")?.obj("glass")?.num(tweaks.glass)?.takeIf { it != 0.0 } ?: 1.0
        for (key in listOf("innerCard", "iconTile")) {
            val current = palette.getValue(key)
            if (current.a < 1) palette[key] = TColor(current.c, round2(min(0.96, current.a * glass)))
        }

        var frame = frameOf(theme.obj("frame"))
        var innerFrame = frameOf(theme.obj("innerFrame"))
        var iconFrame = theme.obj("iconFrame")?.let { frameOf(it) } ?: innerFrame
        if (tweaks.frame == "none") {
            frame = frameOf(null)
            innerFrame = frameOf(null)
            iconFrame = innerFrame
        } else if (tweaks.frame == "hairline") {
            val border = palette.getValue("border")
            frame = hairline(border, border.a, 1.0)
            innerFrame = hairline(border, min(1.0, border.a * 1.2), 0.8)
            iconFrame = innerFrame
        }
        val background = theme.obj("background") ?: JsonObject()
        val colors = hexList(background.arr("colors"), 6)
        val radius = theme.obj("radius") ?: JsonObject()
        val names = (theme.obj("name") ?: JsonObject()).entrySet()
            .filter { it.value.isJsonPrimitive }
            .associate { it.key to it.value.asString }
        return Theme(
            id = id,
            n = theme.num("n")?.toInt() ?: 0,
            emoji = theme.str("emoji").orEmpty(),
            names = names,
            isLight = isLight,
            bgType = background.str("type").takeIf { it in BG_TYPES } ?: "gradient",
            bgColors = colors.ifEmpty { listOf(if (isLight) "#FFFFFF" else "#000000") },
            bgAngle = background.num("angle")?.let { it % 360 } ?: 180.0,
            texture = if (tweaks.texture) textureOf(theme.obj("texture")) else textureOf(null),
            frame = frame,
            innerFrame = innerFrame,
            iconFrame = iconFrame,
            font = theme.str("font").takeIf { it in FONTS } ?: "default",
            palette = palette,
            dotColors = dotColors,
            success = color(defaults.get("success"), if (isLight) "#1E8E5A" else "#5EE6A0"),
            warning = color(defaults.get("warning"), if (isLight) "#B26A00" else "#FFD166"),
            danger = color(defaults.get("danger"), if (isLight) "#C62844" else "#FF7A8A"),
            highlight = color(defaults.get("highlight"), "#FFFFFF"),
            radiusWidget = radius.num("widget")?.let { clamp(it, 0.0, 40.0) } ?: 22.0,
            radiusInner = radius.num("inner")?.let { clamp(it, 0.0, 30.0) } ?: 13.0,
            tweaks = tweaks,
            category = if (theme.str("category") == "auto") "auto" else "new",
            bgPreset = preset,
            scrim = preset?.let {
                val dims = pack?.obj("bgDim")
                val alpha = dims?.num(tweaks.bgDim)
                TColor(color(dims?.get("color"), "#080A0F").c, if (alpha != null) clamp(alpha, 0.0, 0.9) else 0.45)
            }
        )
    }

    /** Sizes of one widget family; compact mode makes text and gaps a little smaller. */
    fun layout(pack: JsonObject?, family: String, compact: Boolean = false): Map<String, Double> {
        val key = if (family in listOf("small", "medium", "large")) family else "large"
        val base = pack?.obj("layout")?.obj(key) ?: JsonObject()
        val scale = if (compact) pack?.obj("tweaks")?.num("compactScale")?.takeIf { it != 0.0 } ?: 0.88 else 1.0
        val result = linkedMapOf<String, Double>()
        for ((name, value) in base.entrySet()) {
            if (!value.isJsonPrimitive || !value.asJsonPrimitive.isNumber) continue
            val number = value.asDouble
            result[name] = if (name in listOf("split", "rows", "listRows", "dots", "radius", "innerRadius")) number else round2(number * scale)
        }
        if (compact) {
            result["rows"]?.takeIf { it != 0.0 }?.let { result["rows"] = max(2.0, it - 1) }
            result["listRows"]?.takeIf { it != 0.0 }?.let { result["listRows"] = max(4.0, it - 2) }
        }
        return result
    }

    fun text(pack: JsonObject?, lang: String, key: String, vars: Map<String, Any> = emptyMap()): String {
        val strings = pack?.obj("strings")
        val table = strings?.obj(lang) ?: strings?.obj("uk")
        val template = table?.str(key) ?: strings?.obj("uk")?.str(key) ?: key
        return Regex("\\{(\\w+)\\}").replace(template) { match -> vars[match.groupValues[1]]?.toString() ?: "" }
    }

    /** "Пн, 14.12": the same day label on both phones (Spanish writes 14/12). weekday: 0 = Sunday. */
    fun dayName(pack: JsonObject?, lang: String, weekday: Int, day: Int, month: Int): String {
        val table = pack?.obj("weekdays")
        val names = table?.arr(lang) ?: table?.arr("uk") ?: JsonArray()
        val name = names.getOrNull(weekday)?.takeIf { it.isJsonPrimitive }?.asString.orEmpty()
        val sep = if (lang == "es") "/" else "."
        return "$name, ${day.toString().padStart(2, '0')}$sep${month.toString().padStart(2, '0')}"
    }

    private fun JsonArray.getOrNull(index: Int): JsonElement? = if (index in 0 until size()) get(index) else null

    /** A word of the subject starting with one of the keys picks the icon; the first entry wins. */
    fun subjectIcon(pack: JsonObject?, name: String): String {
        val words = name.lowercase().split(WORD_SPLIT).filter { it.isNotEmpty() }
        for (entry in pack?.arr("subjectIcons") ?: JsonArray()) {
            if (!entry.isJsonObject) continue
            val keys = (entry.asJsonObject.arr("keys") ?: JsonArray())
                .filter { it.isJsonPrimitive }
                .map { it.asString.lowercase() }
            if (words.any { word -> keys.any { word.startsWith(it) } }) return entry.asJsonObject.str("emoji").orEmpty()
        }
        return pack?.str("defaultSubjectIcon") ?: "📘"
    }

    // ---- Drawing commands --------------------------------------------------

    private fun pt(x: Double, y: Double) = round2(x) to round2(y)

    private fun rect(x: Double, y: Double, w: Double, h: Double, c: String, a: Double) =
        Op("rect", x = round2(x), y = round2(y), w = round2(w), h = round2(h), c = c, a = round2(a))

    fun gradientOps(colors: List<String>, angle: Double, w: Double, h: Double): List<Op> {
        if (colors.size == 1) return listOf(rect(0.0, 0.0, w, h, colors[0], 1.0))
        val rad = angle * Math.PI / 180
        val dx = sin(rad)
        val dy = -cos(rad)
        val corners = listOf(0.0 to 0.0, w to 0.0, 0.0 to h, w to h).map { (x, y) -> x * dx + y * dy }
        val low = corners.min()
        val high = corners.max()
        val bands = 48
        val reach = w + h
        return (0 until bands).map { i ->
            val t0 = low + (high - low) * i / bands
            val t1 = low + (high - low) * (i + 1) / bands + if (i < bands - 1) 0.6 else 0.0
            val a0x = dx * t0
            val a0y = dy * t0
            val a1x = dx * t1
            val a1y = dy * t1
            val px = -dy * reach
            val py = dx * reach
            Op(
                "poly",
                pts = listOf(pt(a0x - px, a0y - py), pt(a0x + px, a0y + py), pt(a1x + px, a1y + py), pt(a1x - px, a1y - py)),
                c = mix(colors, (i + 0.5) / bands),
                a = 1.0
            )
        }
    }

    private fun sheenOps(theme: Theme, w: Double, h: Double): List<Op> {
        val base = if (theme.isLight) 0.22 else 0.07
        val strips = 10
        val stripH = h * 0.5 / strips
        return (0 until strips).map { k -> rect(0.0, k * stripH, w, stripH, "#FFFFFF", base * (1 - k.toDouble() / strips)) }
    }

    fun textureOps(texture: Texture, x: Double, y: Double, w: Double, h: Double): List<Op> {
        if (texture.type == "pixel_grid") {
            val ops = mutableListOf<Op>()
            var gx = texture.cell
            while (gx < w) {
                ops.add(rect(x + gx, y, texture.line, h, texture.light.c, texture.light.a))
                gx += texture.cell
            }
            var gy = texture.cell
            while (gy < h) {
                ops.add(rect(x, y + gy, w, texture.line, texture.light.c, texture.light.a))
                gy += texture.cell
            }
            return ops
        }
        if (texture.type == "carbon") {
            val cell = texture.cell
            val tile = mutableListOf<Op>()
            for (j in 0 until 4) {
                for (i in 0 until 4) {
                    val tone = if ((i + j) % 4 < 2) texture.light else texture.dark
                    tile.add(rect(i * cell, j * cell, cell, cell, tone.c, tone.a))
                }
            }
            return listOf(Op("tile", x = round2(x), y = round2(y), w = round2(w), h = round2(h), tw = round2(cell * 4), th = round2(cell * 4), ops = tile))
        }
        return emptyList()
    }

    /** Points of a rounded rectangle, clockwise from the top-left end of the top edge. */
    fun roundedPerimeter(x: Double, y: Double, w: Double, h: Double, r: Double): List<Pair<Double, Double>> {
        val radius = clamp(r, 0.0, min(w, h) / 2)
        val points = mutableListOf<Pair<Double, Double>>()
        fun edge(x0: Double, y0: Double, x1: Double, y1: Double) {
            for (s in 0 until 5) points.add((x0 + (x1 - x0) * s / 5) to (y0 + (y1 - y0) * s / 5))
        }
        fun arc(cx: Double, cy: Double, from: Double) {
            for (s in 0 until 6) {
                val angle = (from + 90.0 * s / 6) * Math.PI / 180
                points.add((cx + cos(angle) * radius) to (cy + sin(angle) * radius))
            }
        }
        edge(x + radius, y, x + w - radius, y)
        arc(x + w - radius, y + radius, -90.0)
        edge(x + w, y + radius, x + w, y + h - radius)
        arc(x + w - radius, y + h - radius, 0.0)
        edge(x + w - radius, y + h, x + radius, y + h)
        arc(x + radius, y + h - radius, 90.0)
        edge(x, y + h - radius, x, y + radius)
        arc(x + radius, y + radius, 180.0)
        return points
    }

    private fun neonOps(frame: Frame, x: Double, y: Double, w: Double, h: Double, r: Double): List<Op> {
        val points = roundedPerimeter(x, y, w, h, r)
        val per = ceil(points.size.toDouble() / NEON_CHUNKS).toInt()
        val chunks = mutableListOf<Pair<List<Pair<Double, Double>>, String>>()
        var start = 0
        while (start < points.size) {
            val chunk = points.subList(start, min(points.size, start + per + 1)).toMutableList()
            if (chunk.size < per + 1) chunk.add(points[0])
            val mid = chunk[chunk.size / 2]
            val u = ((mid.first - x) / w + (mid.second - y) / h) / 2
            chunks.add(chunk.map { (px, py) -> pt(px, py) } to mix(frame.colors, u))
            start += per
        }
        val ops = mutableListOf<Op>()
        if (frame.glow > 0) {
            for ((widthScale, alpha) in GLOW_LAYERS) {
                for ((pts, c) in chunks) ops.add(Op("path", pts = pts, lw = round2(frame.glow * widthScale), c = c, a = round2(alpha * frame.alpha)))
            }
        }
        for ((pts, c) in chunks) ops.add(Op("path", pts = pts, lw = round2(frame.width), c = c, a = round2(frame.alpha)))
        return ops
    }

    private fun pixelFrameOps(frame: Frame, x: Double, y: Double, w: Double, h: Double): List<Op> {
        val t = frame.width
        val s = frame.step
        val c = frame.colors[0]
        val a = frame.alpha
        return listOf(
            rect(x + 2 * s, y, w - 4 * s, t, c, a),
            rect(x + 2 * s, y + h - t, w - 4 * s, t, c, a),
            rect(x, y + 2 * s, t, h - 4 * s, c, a),
            rect(x + w - t, y + 2 * s, t, h - 4 * s, c, a),
            rect(x + s, y + s, t, t, c, a),
            rect(x + w - s - t, y + s, t, t, c, a),
            rect(x + s, y + h - s - t, t, t, c, a),
            rect(x + w - s - t, y + h - s - t, t, t, c, a)
        )
    }

    private fun pixelFillOps(color: TColor, x: Double, y: Double, w: Double, h: Double, s: Double): List<Op> = listOf(
        rect(x + 2 * s, y, w - 4 * s, s, color.c, color.a),
        rect(x + s, y + s, w - 2 * s, s, color.c, color.a),
        rect(x, y + 2 * s, w, h - 4 * s, color.c, color.a),
        rect(x + s, y + h - 2 * s, w - 2 * s, s, color.c, color.a),
        rect(x + 2 * s, y + h - s, w - 4 * s, s, color.c, color.a)
    )

    private fun frameOps(frame: Frame, x: Double, y: Double, w: Double, h: Double, r: Double, inset: Double): List<Op> = when (frame.style) {
        "hairline" -> {
            val i = inset + frame.width / 2
            listOf(
                Op(
                    "rrstroke", x = round2(x + i), y = round2(y + i), w = round2(w - 2 * i), h = round2(h - 2 * i),
                    r = round2(max(0.0, r - i)), lw = round2(frame.width), c = frame.colors[0], a = round2(frame.alpha)
                )
            )
        }
        "neon_glow" -> neonOps(frame, x + inset, y + inset, w - 2 * inset, h - 2 * inset, max(0.0, r - inset))
        "pixel" -> pixelFrameOps(frame, x + inset, y + inset, w - 2 * inset, h - 2 * inset)
        else -> emptyList()
    }

    /**
     * Where the car picture goes for one size, as catalogPhotoRect in template.js: cover fills
     * the widget around the centre, focus around the preset focus rect, contain shows it all.
     */
    fun photoRect(pack: JsonObject?, preset: BgPreset, family: String, w: Double, h: Double): PhotoRect {
        val crop = pack?.obj("bgCrop")
        val key = if (family in listOf("small", "medium", "large")) family else "large"
        val mode = crop?.str(key)?.takeIf { it in listOf("cover", "focus", "contain") } ?: "cover"
        val iw = preset.w.toDouble()
        val ih = preset.h.toDouble()
        val cover = max(w / iw, h / ih)
        if (mode == "contain") {
            val scale = w / iw
            val dh = ih * scale
            return PhotoRect(mode, 0.0, (h - dh) / 2, w, dh)
        }
        if (mode == "focus") {
            val pad = crop?.num("focusPad")?.let { clamp(it, 0.0, 0.5) } ?: 0.08
            val (fx, fy, fw, fh) = preset.focus
            val boxW = min(1.0, fw + 2 * pad * fw) * iw
            val boxH = min(1.0, fh + 2 * pad * fh) * ih
            val scale = max(cover, min(w / boxW, h / boxH))
            val dw = iw * scale
            val dh = ih * scale
            val cx = (fx + fw / 2) * iw * scale
            val cy = (fy + fh / 2) * ih * scale
            return PhotoRect(mode, clamp(w / 2 - cx, w - dw, 0.0), clamp(h / 2 - cy, h - dh, 0.0), dw, dh)
        }
        val dw = iw * cover
        val dh = ih * cover
        return PhotoRect(mode, (w - dw) / 2, (h - dh) / 2, dw, dh)
    }

    /** The car picture, its fade into the base colour (contain) and the scrim over it. */
    fun presetPhotoOps(pack: JsonObject?, theme: Theme, family: String, w: Double, h: Double): List<Op> {
        val preset = theme.bgPreset ?: return emptyList()
        val place = photoRect(pack, preset, family, w, h)
        val ops = mutableListOf(Op("photo", x = round2(place.x), y = round2(place.y), w = round2(place.w), h = round2(place.h)))
        if (place.mode == "contain") {
            val fade = pack?.obj("bgCrop")?.num("fade")?.let { clamp(it, 0.0, 0.5) } ?: 0.16
            val band = place.h * fade
            val steps = 8
            fun colorAt(y: Double): String =
                if (kotlin.math.abs(theme.bgAngle - 180) < 0.001) mix(theme.bgColors, clamp(y / h, 0.0, 1.0)) else theme.bgColors[0]
            for (i in 0 until steps) {
                val a = 1.0 - i.toDouble() / steps
                val top = place.y + band * i / steps
                val bottom = place.y + place.h - band * (i + 1) / steps
                val stepH = band / steps + 0.5
                ops.add(rect(0.0, top, w, stepH, colorAt(top), a))
                ops.add(rect(0.0, bottom, w, stepH, colorAt(bottom), a))
            }
        }
        val scrim = theme.scrim ?: TColor("#080A0F", 0.45)
        ops.add(rect(0.0, 0.0, w, h, scrim.c, scrim.a))
        return ops
    }

    /** The whole widget background: fill, texture, glass sheen and the outer frame. */
    fun surfaceOps(pack: JsonObject?, theme: Theme, w: Double, h: Double, photo: Boolean = false, family: String = "large"): List<Op> {
        val ops = mutableListOf<Op>()
        if (theme.bgPreset != null) {
            // A car style: the base gradient, then the picture when the app has it.
            ops.addAll(gradientOps(theme.bgColors, theme.bgAngle, w, h))
            if (photo) ops.addAll(presetPhotoOps(pack, theme, family, w, h))
        } else if (photo) {
            ops.add(Op("photo"))
            ops.add(rect(0.0, 0.0, w, h, theme.bgColors[0], 0.55))
        } else {
            ops.addAll(gradientOps(theme.bgColors, theme.bgAngle, w, h))
        }
        ops.addAll(textureOps(theme.texture, 0.0, 0.0, w, h))
        if (theme.bgType == "glass") ops.addAll(sheenOps(theme, w, h))
        val inset = pack?.obj("frameInsets")?.num(theme.frame.style) ?: 0.0
        ops.addAll(frameOps(theme.frame, 0.0, 0.0, w, h, theme.radiusWidget, inset))
        return ops
    }

    /** An inner glass card ("inner"), a stat tile ("tile") or the subject icon tile ("icon"). */
    fun cardOps(theme: Theme, w: Double, h: Double, kind: String = "inner"): List<Op> {
        val frame = if (kind == "icon") theme.iconFrame else theme.innerFrame
        val fill = theme.color(if (kind == "icon") "iconTile" else "innerCard")
        val glowPad = if (frame.style == "neon_glow") min(frame.glow, 4.0) else 0.0
        val x = glowPad
        val y = glowPad
        val cw = w - 2 * glowPad
        val ch = h - 2 * glowPad
        val r = if (kind == "icon") round2(min(cw, ch) * 0.28) else theme.radiusInner
        val ops = mutableListOf<Op>()
        if (frame.style == "pixel") {
            ops.addAll(pixelFillOps(fill, x, y, cw, ch, frame.step))
            ops.addAll(pixelFrameOps(frame, x, y, cw, ch))
            return ops
        }
        ops.add(Op("rrect", x = round2(x), y = round2(y), w = round2(cw), h = round2(ch), r = round2(r), c = fill.c, a = round2(fill.a)))
        if (theme.bgType == "glass" && kind != "icon" && r > 0) {
            val hl = theme.highlight
            ops.add(Op("path", pts = listOf(pt(x + r, y + 1), pt(x + cw - r, y + 1)), lw = 0.8, c = hl.c, a = round2(hl.a)))
        }
        ops.addAll(frameOps(frame, x, y, cw, ch, r, 0.0))
        return ops
    }

    /** One dot per lesson of the day: "done", "active" or "todo". */
    fun dotsOps(theme: Theme, states: List<String>, size: Double, gap: Double): List<Op> =
        states.mapIndexed { index, state ->
            val color = if (state == "active") theme.color("indicatorActive") else {
                val inactive = theme.color("indicatorInactive")
                val hex = if (theme.dotColors.isNotEmpty()) theme.dotColors[index % theme.dotColors.size] else inactive.c
                TColor(hex, inactive.a * if (state == "done") 0.6 else 1.0)
            }
            Op("oval", x = round2(index * (size + gap)), y = 0.0, w = round2(size), h = round2(size), c = color.c, a = round2(color.a))
        }

    fun dotsWidth(count: Int, size: Double, gap: Double): Double = if (count > 0) count * size + (count - 1) * gap else 0.0

    // ---- Geometry ---------------------------------------------------------------

    private fun box(x: Double, y: Double, w: Double, h: Double) = Box(round2(x), round2(y), round2(max(0.0, w)), round2(max(0.0, h)))

    fun geometry(
        layout: Map<String, Double>,
        family: String,
        w: Double,
        h: Double,
        header: Boolean = false,
        tiles: Boolean = false,
        blocks: Boolean = false,
        footer: Boolean = false
    ): Geometry {
        val p = layout["padding"] ?: 12.0
        val iw = w - 2 * p
        val ih = h - 2 * p
        if (family == "small") return Geometry(box(p, p, iw, ih), null, null, null, null, emptyList(), null)
        val gap = layout["gap"] ?: 10.0
        val leftW = Math.round((iw - gap) * (1 - (layout["split"] ?: 0.46)) * 100).toDouble() / 100
        val cardW = iw - gap - leftW
        if (family == "medium") {
            return Geometry(box(p, p, leftW, ih), box(p + leftW + gap, p, cardW, ih), null, null, null, emptyList(), null)
        }
        var y = p
        var headerBox: Box? = null
        if (header) {
            headerBox = box(p, y, iw, 22.0)
            y += 22 + 6
        }
        val heroH = min(layout["heroHeight"] ?: 112.0, h - y - p)
        val hero = box(p, y, leftW, heroH)
        val card = box(p + leftW + gap, y, cardW, heroH)
        y += heroH + gap
        var bottom = h - p
        val footerSize = layout["footer"] ?: 9.0
        var footerBox: Box? = null
        if (footer) {
            footerBox = box(p, bottom - footerSize * 1.4, iw, footerSize * 1.4)
            bottom -= footerSize * 1.4 + 6
        }
        val tileBoxes = mutableListOf<Box>()
        if (tiles) {
            val tileGap = 6.0
            val tileW = (iw - 2 * tileGap) / 3
            val tileH = layout["tileHeight"] ?: 40.0
            for (i in 0 until 3) tileBoxes.add(box(p + i * (tileW + tileGap), bottom - tileH, tileW, tileH))
            bottom -= tileH + gap
        }
        var blocksBox: Box? = null
        if (blocks) {
            val blocksH = (layout["rowSub"] ?: 9.0) * 2 * 1.45 + 2 * (layout["innerPadding"] ?: 9.0)
            if (bottom - blocksH - gap - y >= 40) {
                blocksBox = box(p, bottom - blocksH, iw, blocksH)
                bottom -= blocksH + gap
            }
        }
        val list = if (bottom - y >= 30) box(p, y, iw, bottom - y) else null
        return Geometry(hero, card, headerBox, list, blocksBox, tileBoxes, footerBox)
    }

    fun cardCapacity(layout: Map<String, Double>, cardBox: Box?): Int {
        if (cardBox == null) return 0
        val headerH = (layout["label"] ?: 8.5) * 1.3
        val rowH = 4 + (layout["rowTitle"] ?: 10.0) * 1.25 + (layout["rowSub"] ?: 8.5) * 1.25
        val fit = floor((cardBox.h - 2 * (layout["innerPadding"] ?: 9.0) - headerH) / rowH).toInt()
        val rows = (layout["rows"] ?: 3.0).toInt().takeIf { it != 0 } ?: 3
        return max(0, min(rows, fit))
    }

    fun listCapacity(layout: Map<String, Double>, listBox: Box?): Int {
        if (listBox == null) return 0
        val rowH = (layout["listRow"] ?: 10.5) * 1.7
        val headerH = (layout["label"] ?: 8.5) * 1.6
        val fit = floor((listBox.h - 2 * (layout["innerPadding"] ?: 9.0) - headerH) / rowH).toInt()
        return max(0, min((layout["listRows"] ?: 7.0).toInt(), fit))
    }

    /** "#AARRGGBB" for android.graphics.Color.parseColor. */
    fun argb(color: TColor): String {
        val alpha = clamp((color.a * 255).roundToLong().toDouble(), 0.0, 255.0).toInt()
        return "#" + alpha.toString(16).padStart(2, '0').uppercase() + color.c.substring(1)
    }
}

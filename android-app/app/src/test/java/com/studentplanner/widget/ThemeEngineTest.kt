package com.studentplanner.widget

import com.google.gson.JsonArray
import com.google.gson.JsonElement
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.BeforeClass
import org.junit.Test
import java.io.File
import kotlin.math.abs

/**
 * The Kotlin port of the theme engine must draw exactly what the iPhone script
 * draws. theme-ops.golden.json holds the JavaScript output (scripts/gen-theme-golden.js).
 */
class ThemeEngineTest {

    companion object {
        private lateinit var pack: JsonObject
        private lateinit var golden: JsonObject
        private const val TOLERANCE = 0.011

        @BeforeClass
        @JvmStatic
        fun load() {
            // Gradle runs unit tests from android-app/app.
            val file = listOf(File("../../shared/widget-themes.json"), File("../shared/widget-themes.json"))
                .firstOrNull { it.isFile } ?: error("shared/widget-themes.json not found")
            pack = ThemeEngine.parsePack(file.readText(Charsets.UTF_8)) ?: error("The theme pack does not parse")
            val stream = ThemeEngineTest::class.java.classLoader!!.getResourceAsStream("theme-ops.golden.json")
                ?: error("theme-ops.golden.json is missing")
            golden = JsonParser.parseString(stream.bufferedReader(Charsets.UTF_8).readText()).asJsonObject
        }
    }

    private fun near(expected: Double, actual: Double, where: String) {
        if (abs(expected - actual) > TOLERANCE) fail("$where: expected $expected, got $actual")
    }

    private fun color(expected: JsonObject, actual: ThemeEngine.TColor, where: String) {
        assertEquals("$where colour", expected.get("c").asString, actual.c)
        near(expected.get("a").asDouble, actual.a, "$where alpha")
    }

    private fun op(expected: JsonObject, actual: ThemeEngine.Op, where: String) {
        assertEquals("$where type", expected.get("t").asString, actual.t)
        for ((key, value) in expected.entrySet()) {
            val at = "$where.$key"
            when (key) {
                "t" -> Unit
                "c" -> assertEquals(at, value.asString, actual.c)
                "x" -> near(value.asDouble, actual.x, at)
                "y" -> near(value.asDouble, actual.y, at)
                "w" -> near(value.asDouble, actual.w, at)
                "h" -> near(value.asDouble, actual.h, at)
                "r" -> near(value.asDouble, actual.r, at)
                "lw" -> near(value.asDouble, actual.lw, at)
                "a" -> near(value.asDouble, actual.a, at)
                "tw" -> near(value.asDouble, actual.tw, at)
                "th" -> near(value.asDouble, actual.th, at)
                "pts" -> {
                    val points = value.asJsonArray
                    assertEquals("$at count", points.size(), actual.pts.size)
                    points.forEachIndexed { index, point ->
                        near(point.asJsonArray[0].asDouble, actual.pts[index].first, "$at[$index].x")
                        near(point.asJsonArray[1].asDouble, actual.pts[index].second, "$at[$index].y")
                    }
                }
                "ops" -> ops(value.asJsonArray, actual.ops, at)
                else -> fail("$at: unknown field")
            }
        }
    }

    private fun ops(expected: JsonArray, actual: List<ThemeEngine.Op>, where: String) {
        assertEquals("$where count", expected.size(), actual.size)
        expected.forEachIndexed { index, element -> op(element.asJsonObject, actual[index], "$where[$index]") }
    }

    private fun frame(expected: JsonObject, actual: ThemeEngine.Frame, where: String) {
        assertEquals("$where style", expected.get("style").asString, actual.style)
        assertEquals("$where colors", expected.getAsJsonArray("colors").map { it.asString }, actual.colors)
        near(expected.get("alpha").asDouble, actual.alpha, "$where alpha")
        near(expected.get("width").asDouble, actual.width, "$where width")
        near(expected.get("glow").asDouble, actual.glow, "$where glow")
        near(expected.get("step").asDouble, actual.step, "$where step")
    }

    private fun box(expected: JsonElement, actual: ThemeEngine.Box?, where: String) {
        if (expected.isJsonNull) {
            assertNull(where, actual)
            return
        }
        assertNotNull(where, actual)
        val obj = expected.asJsonObject
        near(obj.get("x").asDouble, actual!!.x, "$where.x")
        near(obj.get("y").asDouble, actual.y, "$where.y")
        near(obj.get("w").asDouble, actual.w, "$where.w")
        near(obj.get("h").asDouble, actual.h, "$where.h")
    }

    @Test
    fun resolvedThemesMatchTheIphone() {
        val cases = golden.getAsJsonArray("themes")
        // 12 new styles and the car style, three sets of tweaks each.
        assertEquals(39, cases.size())
        for (element in cases) {
            val case = element.asJsonObject
            val id = case.get("id").asString
            val tweaks = case.getAsJsonObject("tweaks")
            val where = "$id ${tweaks}"
            val theme = ThemeEngine.resolve(pack, id, tweaks) ?: error("$where: not resolved")
            assertEquals(where, tweaks, theme.tweaks.toJson())
            val palette = case.getAsJsonObject("palette")
            for ((key, value) in palette.entrySet()) {
                if (key == "dotColors") {
                    assertEquals("$where dots", value.asJsonArray.map { it.asString }, theme.dotColors)
                } else {
                    color(value.asJsonObject, theme.color(key), "$where $key")
                }
            }
            frame(case.getAsJsonObject("frame"), theme.frame, "$where frame")
            frame(case.getAsJsonObject("innerFrame"), theme.innerFrame, "$where innerFrame")
            frame(case.getAsJsonObject("iconFrame"), theme.iconFrame, "$where iconFrame")
            val texture = case.getAsJsonObject("texture")
            assertEquals("$where texture", texture.get("type").asString, theme.texture.type)
            near(texture.get("cell").asDouble, theme.texture.cell, "$where cell")
            color(texture.getAsJsonObject("light"), theme.texture.light, "$where texture light")
            color(texture.getAsJsonObject("dark"), theme.texture.dark, "$where texture dark")
            assertEquals("$where font", case.get("font").asString, theme.font)
            assertEquals("$where background", case.get("bgType").asString, theme.bgType)
            near(case.getAsJsonObject("radius").get("widget").asDouble, theme.radiusWidget, "$where radius")
            near(case.getAsJsonObject("radius").get("inner").asDouble, theme.radiusInner, "$where inner radius")

            val surface = case.get("surface")
            if (!surface.isJsonNull) ops(surface.asJsonArray, ThemeEngine.surfaceOps(pack, theme, 329.0, 155.0), "$where surface")
            ops(case.getAsJsonArray("inner"), ThemeEngine.cardOps(theme, 150.0, 120.0, "inner"), "$where inner")
            ops(case.getAsJsonArray("icon"), ThemeEngine.cardOps(theme, 26.0, 26.0, "icon"), "$where icon")
            ops(case.getAsJsonArray("tile"), ThemeEngine.cardOps(theme, 100.0, 40.0, "tile"), "$where tile")
            ops(
                case.getAsJsonArray("dots"),
                ThemeEngine.dotsOps(theme, listOf("done", "active", "todo", "todo", "todo"), 5.0, 4.0),
                "$where dots"
            )
        }
    }

    @Test
    fun layoutsAndGeometryMatchTheIphone() {
        for (element in golden.getAsJsonArray("layouts")) {
            val case = element.asJsonObject
            val layout = ThemeEngine.layout(pack, case.get("family").asString, case.get("compact").asBoolean)
            val expected = case.getAsJsonObject("layout")
            assertEquals(expected.keySet(), layout.keys)
            for ((key, value) in expected.entrySet()) near(value.asDouble, layout.getValue(key), "layout $key")
        }
        for (element in golden.getAsJsonArray("geometry")) {
            val case = element.asJsonObject
            val family = case.get("family").asString
            val parts = case.getAsJsonObject("parts")
            fun part(key: String) = parts.has(key) && parts.get(key).asBoolean
            val layout = ThemeEngine.layout(pack, family, case.get("compact").asBoolean)
            val w = case.get("w").asDouble
            val h = case.get("h").asDouble
            val where = "$family ${w}x$h compact=${case.get("compact")}"
            val geo = ThemeEngine.geometry(layout, family, w, h, part("header"), part("tiles"), part("blocks"), part("footer"))
            val expected = case.getAsJsonObject("geo")
            box(expected.get("hero"), geo.hero, "$where hero")
            box(expected.get("card"), geo.card, "$where card")
            box(expected.get("header"), geo.header, "$where header")
            box(expected.get("list"), geo.list, "$where list")
            box(expected.get("blocks"), geo.blocks, "$where blocks")
            box(expected.get("footer"), geo.footer, "$where footer")
            val tiles = expected.getAsJsonArray("tiles")
            assertEquals("$where tiles", tiles.size(), geo.tiles.size)
            tiles.forEachIndexed { index, tile -> box(tile, geo.tiles[index], "$where tile $index") }
            assertEquals("$where card rows", case.get("cardCapacity").asInt, ThemeEngine.cardCapacity(layout, geo.card))
            assertEquals("$where list rows", case.get("listCapacity").asInt, ThemeEngine.listCapacity(layout, geo.list))
        }
    }

    @Test
    fun textsAndIconsMatchTheIphone() {
        for (element in golden.getAsJsonArray("icons")) {
            val case = element.asJsonObject
            assertEquals(case.get("name").asString, case.get("icon").asString, ThemeEngine.subjectIcon(pack, case.get("name").asString))
        }
        for (element in golden.getAsJsonArray("texts")) {
            val case = element.asJsonObject
            val lang = case.get("lang").asString
            assertEquals(case.get("leftTimer").asString, ThemeEngine.text(pack, lang, "leftTimer", mapOf("t" to "05:00")))
            assertEquals(case.get("footer").asString, ThemeEngine.text(pack, lang, "footer", mapOf("date" to "14.12", "n" to 6)))
            assertEquals(case.get("missing").asString, ThemeEngine.text(pack, lang, "no_such_key"))
            assertEquals(case.get("day").asString, ThemeEngine.dayName(pack, lang, 1, 4, 12))
        }
    }

    @Test
    fun brokenTweaksFallBackToTheDefaults() {
        val raw = JsonParser.parseString(
            """{"accent":"neon","glass":7,"compact":"yes","frame":"thick","texture":0,"bgPreset":"trabant","bgDim":9,"layout":"bento"}"""
        )
        // The first car of the pack is the default one.
        val defaults = ThemeEngine.Tweaks(bgPreset = "bmw_m5")
        assertEquals(defaults, ThemeEngine.sanitizeTweaks(raw, pack))
        assertEquals(defaults, ThemeEngine.sanitizeTweaks(null, pack))
        assertEquals(defaults, ThemeEngine.sanitizeTweaks(JsonArray(), pack))
        assertEquals(ThemeEngine.Tweaks(), ThemeEngine.sanitizeTweaks(null, null))
    }

    @Test
    fun carBackgroundsMatchTheIphone() {
        val presets = golden.getAsJsonArray("presets")
        val ours = ThemeEngine.bgPresets(pack)
        assertEquals(12, ours.size)
        assertEquals(presets.size(), ours.size)
        presets.forEachIndexed { index, element ->
            val expected = element.asJsonObject
            val actual = ours[index]
            assertEquals(expected.get("id").asString, actual.id)
            assertEquals(expected.get("accent").asString, actual.accent)
            assertEquals(expected.get("file").asString, actual.file)
            assertEquals(expected.get("w").asInt, actual.w)
            assertEquals(expected.get("h").asInt, actual.h)
            expected.getAsJsonArray("focus").forEachIndexed { i, v -> near(v.asDouble, actual.focus[i], "${actual.id} focus $i") }
        }
        val cases = golden.getAsJsonArray("photos")
        assertEquals(72, cases.size())
        for (element in cases) {
            val case = element.asJsonObject
            val family = case.get("family").asString
            val w = case.get("w").asDouble
            val h = case.get("h").asDouble
            val tweaks = case.getAsJsonObject("tweaks")
            val where = "${tweaks.get("bgPreset").asString} $family ${w}x$h"
            val theme = ThemeEngine.resolve(pack, case.get("theme").asString, tweaks) ?: error("$where: not resolved")
            assertEquals(where, tweaks, theme.tweaks.toJson())
            color(case.getAsJsonObject("accent"), theme.color("accent"), "$where accent")
            color(case.getAsJsonObject("indicatorActive"), theme.color("indicatorActive"), "$where active dot")
            color(case.getAsJsonObject("scrim"), theme.scrim!!, "$where scrim")
            val rect = case.getAsJsonObject("rect")
            val preset = theme.bgPreset!!
            val place = ThemeEngine.photoRect(pack, preset, family, w, h)
            assertEquals("$where mode", rect.get("mode").asString, place.mode)
            near(rect.get("x").asDouble, place.x, "$where x")
            near(rect.get("y").asDouble, place.y, "$where y")
            near(rect.get("w").asDouble, place.w, "$where w")
            near(rect.get("h").asDouble, place.h, "$where h")
            // Never stretched; it covers the widget except in "contain".
            assertEquals("$where aspect", preset.w.toDouble() / preset.h, place.w / place.h, 0.0001)
            if (place.mode != "contain") {
                assertTrue("$where covers", place.x <= 0.0 && place.y <= 0.0 && place.x + place.w >= w - 0.001 && place.y + place.h >= h - 0.001)
            }
            ops(case.getAsJsonArray("ops"), ThemeEngine.presetPhotoOps(pack, theme, family, w, h), "$where ops")
        }
        assertEquals(listOf("auto_blueprint"), ThemeEngine.themeIdsOf(pack, "auto"))
        assertEquals(12, ThemeEngine.themeIdsOf(pack, "new").size)
        // No picture yet: the car style still draws its own dark gradient.
        val car = ThemeEngine.resolve(pack, "auto_blueprint")!!
        assertTrue(ThemeEngine.surfaceOps(pack, car, 300.0, 150.0, photo = false).none { it.t == "photo" })
        assertEquals(1, ThemeEngine.surfaceOps(pack, car, 300.0, 150.0, photo = true, family = "medium").count { it.t == "photo" })
    }

    @Test
    fun classicAndUnknownIdsAreNotCatalogStyles() {
        assertNull(ThemeEngine.resolve(pack, "aurora"))
        assertNull(ThemeEngine.resolve(pack, ""))
        assertNull(ThemeEngine.resolve(null, "cyberpunk_neon"))
        assertFalse(ThemeEngine.isCatalog(pack, "minimal_dark"))
        assertTrue(ThemeEngine.isCatalog(pack, "retro_8bit"))
        assertNull(ThemeEngine.parsePack("not json"))
        assertNull(ThemeEngine.parsePack("""{"themes":[]}"""))
    }

    /**
     * The colours are the ones of the reference picture. The main text stays at
     * 4:1 or more in the middle of the gradient and 3:1 or more at its ends, the
     * second line at 3:1 or more: the same rule as test/widget-themes.test.js.
     */
    @Test
    fun everyStyleKeepsReadableText() {
        for (id in ThemeEngine.themeIds(pack)) {
            val theme = ThemeEngine.resolve(pack, id)!!
            val middle = ThemeEngine.mix(theme.bgColors, 0.5)
            val primary = theme.color("textPrimary").c
            assertTrue("$id: main text", ThemeEngine.contrast(primary, middle) >= 4.0)
            theme.bgColors.forEach { stop -> assertTrue("$id: main text on $stop", ThemeEngine.contrast(primary, stop) >= 3.0) }
            assertTrue("$id: second line", ThemeEngine.contrast(theme.color("textSecondary").c, middle) >= 3.0)
        }
    }

    @Test
    fun catalogPaletteKeepsClassicFieldsParseable() {
        for (id in ThemeEngine.themeIds(pack)) {
            val theme = ThemeEngine.resolve(pack, id)!!
            val argb = ThemeEngine.argb(theme.color("innerCard"))
            assertTrue("$id: $argb", Regex("^#[0-9A-F]{8}$").matches(argb))
        }
    }
}

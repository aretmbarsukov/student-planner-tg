"use strict";

// The 12 catalog styles of shared/widget-themes.json: the pack itself, the shared
// drawing engine, the iPhone widget in every size and state, the old styles left
// as they were, and the file the Android port is checked against.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const { runScript } = require("./helpers/scriptable");
const { normalizeConfig } = require("../src/schedule/normalize");
const { loadThemePack, loadThemeEngine, sanitizeStyleTweaks, themeEngineModule } = require("../src/schedule/themes");
const { latestScript, buildScript } = require("../src/schedule/generator");
const { GOLDEN_PATH, goldenText } = require("../scripts/gen-theme-golden");

const { pack } = loadThemePack();
const engine = loadThemeEngine();
const HEX = /^#[0-9A-Fa-f]{6}$/;
const LANGS = ["uk", "ru", "en", "es"];
const CLASSIC = ["system", "minimal_light", "minimal_dark", "oled", "aurora", "sunset", "mint", "paper", "nord", "cyber",
  "latte", "swiss_grid", "sakura", "matrix", "rgb_gamer", "ocean", "solaris", "light", "dark", "graphite"];
const IDS = ["amber_glass", "deep_blue_frost", "cyberpunk_neon", "minimalist_chalk", "pastel_candy", "midnight_purple",
  "emerald_forest", "retro_8bit", "stealth_oled", "iridescent_pearl", "warm_terracotta", "tech_carbon"];

const TIMETABLE = {
  1: ["Математика", "Фізика", "Українська мова", "Історія", "Англійська мова", "Біологія", "Хімія"],
  2: ["Хімія", "Математика"],
  3: ["Інформатика"],
  4: ["Англійська мова", "Хімія", "Біологія"],
  5: ["Література", "Фізкультура"]
};

function preset(settings = {}, lang = "uk", schedule = {}) {
  return normalizeConfig({
    profile: { group: "10-А" },
    schedule: { timetable: TIMETABLE, startTime: "08:30", lessonDuration: 45, breakDuration: 10, extraBreaks: [{ afterSlot: 2, minutes: 20 }], ...schedule },
    exams: [{ subject: "Математика", dateISO: "2026-12-16", topic: "Алгебра" }],
    settings: { layout: { leftBlocks: ["timeline", "next_day"], rightBlocks: ["tasks", "exams"] }, ...settings }
  }, lang);
}

const at = (day, hour, minute = 0, month = 12, year = 2026) => new Date(year, month - 1, day, hour, minute).getTime();

function texts(node, out = []) {
  if (!node) return out;
  if (typeof node.text === "string" && node.text) out.push(node.text);
  // A Date made in the script's own realm: no instanceof across realms.
  if (node.date && typeof node.date.getTime === "function") out.push("<timer>");
  for (const child of node.children || []) texts(child, out);
  return out;
}

function assertClean(result, label) {
  assert.equal(result.error, null, `${label}: ${result.error && result.error.stack}`);
  assert.ok(result.widget, `${label}: no widget`);
  assert.deepEqual(result.issues, [], label);
}

test("the pack has the 12 styles with every field and colour", () => {
  // The 12 "new" styles in order, then the car collection (test/auto-blueprint.test.js).
  assert.deepEqual(pack.themes.filter(theme => theme.category === "new").map(theme => theme.id), IDS);
  assert.deepEqual(pack.themes.map(theme => theme.category), [...IDS.map(() => "new"), "auto"]);
  for (const theme of pack.themes) {
    assert.ok(theme.emoji, theme.id);
    for (const lang of LANGS) assert.ok(theme.name[lang], `${theme.id} name ${lang}`);
    assert.ok(["dark", "light"].includes(theme.contrast), theme.id);
    assert.ok(["gradient", "solid", "glass", "texture"].includes(theme.background.type), theme.id);
    assert.ok(theme.background.colors.every(color => HEX.test(color)), theme.id);
    for (const key of ["textPrimary", "textSecondary", "accent", "border", "innerCard", "indicatorActive", "indicatorInactive"]) {
      const value = theme.palette[key];
      const hex = typeof value === "string" ? value : value && value.c;
      assert.ok(HEX.test(hex), `${theme.id}.${key}`);
    }
    assert.ok(!CLASSIC.includes(theme.id), `${theme.id} clashes with a classic style`);
  }
  // The neon, pixel and carbon looks the reference asks for.
  const byId = Object.fromEntries(pack.themes.map(theme => [theme.id, theme]));
  assert.equal(byId.cyberpunk_neon.frame.style, "neon_glow");
  assert.equal(byId.retro_8bit.frame.style, "pixel");
  assert.equal(byId.retro_8bit.texture.type, "pixel_grid");
  assert.equal(byId.retro_8bit.font, "pixel");
  assert.equal(byId.tech_carbon.texture.type, "carbon");
  assert.equal(byId.stealth_oled.frame.style, "hairline");
});

test("every language has every text of the styles", () => {
  const keys = Object.keys(pack.strings.uk).sort();
  for (const lang of LANGS) assert.deepEqual(Object.keys(pack.strings[lang]).sort(), keys, lang);
  for (const lang of LANGS) assert.equal(pack.weekdays[lang].length, 7, lang);
});

// The same rule as everyStyleKeepsReadableText in ThemeEngineTest.kt.
test("text stays readable on every style", () => {
  for (const id of IDS) {
    const res = engine.resolveCatalogTheme(pack, id, {});
    const colors = res.background.colors;
    const middle = engine.catalogMix(colors, 0.5);
    const primary = res.palette.textPrimary.c;
    assert.ok(engine.catalogContrast(primary, middle) >= 4, `${id}: main text`);
    for (const stop of colors) assert.ok(engine.catalogContrast(primary, stop) >= 3, `${id}: main text on ${stop}`);
    assert.ok(engine.catalogContrast(res.palette.textSecondary.c, middle) >= 3, `${id}: second line`);
  }
});

test("the Android golden file is up to date with the engine", () => {
  assert.equal(fs.readFileSync(GOLDEN_PATH, "utf8"), goldenText(),
    "Run: node scripts/gen-theme-golden.js (then the Android ThemeEngineTest checks the Kotlin port)");
});

test("the server and the script clean the style tweaks the same way", () => {
  const samples = [
    undefined, null, [], "x", {},
    { accent: "rose", glass: "strong", compact: true, frame: "hairline", texture: false },
    { accent: "neon", glass: 2, compact: "yes", frame: "thick", texture: 0 },
    { accent: "teal", glass: "soft", frame: "none" }
  ];
  for (const sample of samples) {
    // Compared as JSON: the engine runs in its own realm.
    assert.equal(JSON.stringify(sanitizeStyleTweaks(sample)), JSON.stringify(engine.sanitizeStyleTweaks(sample, pack)), JSON.stringify(sample));
  }
});

test("tweaks change the accent, glass, frame and texture", () => {
  const base = engine.resolveCatalogTheme(pack, "tech_carbon", {});
  const tuned = engine.resolveCatalogTheme(pack, "tech_carbon", { accent: "rose", glass: "strong", frame: "none", texture: false });
  assert.equal(tuned.palette.accent.c, pack.tweaks.accents.rose.toUpperCase());
  assert.ok(tuned.palette.innerCard.a > base.palette.innerCard.a);
  assert.equal(tuned.frame.style, "none");
  assert.equal(tuned.texture.type, "none");
  assert.equal(base.texture.type, "carbon");
  const compact = engine.catalogLayout(pack, "large", true);
  assert.ok(compact.title < engine.catalogLayout(pack, "large", false).title);
});

test("the config keeps tweaks only when they are given and cleans them", () => {
  const plain = normalizeConfig({ schedule: { timetable: TIMETABLE }, settings: { theme: "cyberpunk_neon" } }, "uk");
  assert.equal(plain.settings.theme, "cyberpunk_neon");
  assert.equal(plain.settings.styleTweaks, undefined);
  const tuned = normalizeConfig({
    schedule: { timetable: TIMETABLE },
    settings: { theme: "retro_8bit", styleTweaks: { accent: "neon", glass: "strong", compact: true, extra: "<b>" } }
  }, "uk");
  assert.deepEqual(tuned.settings.styleTweaks, {
    accent: "theme", glass: "strong", compact: true, frame: "theme", texture: true,
    bgPreset: "bmw_m5", bgDim: "medium", layout: "card"
  });
  // An unknown style is the default one, as before.
  assert.equal(normalizeConfig({ schedule: { timetable: TIMETABLE }, settings: { theme: "made_up" } }, "uk").settings.theme, "aurora");
});

test("every style draws every size at every time of the day", async () => {
  const times = {
    "before lessons": at(14, 7), "in a lesson": at(14, 8, 40), "in a break": at(14, 10, 20), "after lessons": at(14, 16),
    night: at(14, 23), saturday: at(19, 12), "in the holidays": at(30, 12)
  };
  const holidays = { vacations: [{ from: "2026-12-28", to: "2027-01-10", name: "Зимові" }] };
  for (const id of IDS) {
    const base = preset({ theme: id }, "uk", holidays);
    for (const [name, now] of Object.entries(times)) {
      for (const family of ["small", "medium", "large", "extraLarge", "accessoryRectangular"]) {
        assertClean(await runScript({ preset: base, now, family }), `${id} ${family} ${name}`);
      }
    }
  }
});

test("the sizes show what the reference shows", async () => {
  const base = preset({ theme: "cyberpunk_neon" });
  const now = at(14, 8, 40);
  const small = texts((await runScript({ preset: base, now, family: "small" })).widget);
  assert.deepEqual(small.slice(0, 4), ["ЗАРАЗ", "📐", "Математика", "08:30 – 09:15"]);
  assert.ok(small.includes("<timer>"), "a live timer");
  assert.ok(!small.includes("ДАЛІ:"), "2×2 has no second card");

  const medium = texts((await runScript({ preset: base, now, family: "medium" })).widget);
  assert.ok(medium.includes("ДАЛІ:"));
  assert.ok(medium.includes("Фізика"));

  const large = texts((await runScript({ preset: base, now, family: "large" })).widget);
  assert.ok(large.includes("10-А"), "header");
  assert.ok(large.some(text => text.startsWith("СЬОГОДНІ · 7")), "lessons list");
  assert.ok(large.includes("Завдання"), "stat tiles");
  assert.ok(large.some(text => text.startsWith("🎓 16.12 Математика")), "blocks card");
  assert.ok(large.some(text => text.includes("уроків: 7")), "footer");
});

test("every language and tweak draws", async () => {
  for (const lang of LANGS) {
    for (const tweaks of [{}, { accent: "amber", glass: "soft", compact: true, frame: "hairline", texture: false }]) {
      const base = preset({ theme: "retro_8bit", styleTweaks: tweaks }, lang);
      for (const family of ["small", "medium", "large"]) {
        assertClean(await runScript({ preset: base, now: at(14, 10, 20), family }), `${lang} ${family} ${JSON.stringify(tweaks)}`);
      }
    }
  }
});

test("old styles and old saved data keep working", async () => {
  for (const theme of ["aurora", "minimal_light", "oled"]) {
    const result = await runScript({ preset: preset({ theme }), now: at(14, 8, 40), family: "medium" });
    assertClean(result, theme);
    assert.ok(!texts(result.widget).includes("ДАЛІ:"), `${theme} keeps its own look`);
  }
  // A phone with a script made before the catalog: a catalog id falls back to a classic style.
  const result = await runScript({ preset: preset({ theme: "tech_carbon" }), now: at(14, 8, 40), family: "large", themePack: false });
  assertClean(result, "no pack");
  // Saved data with broken tweaks.
  const saved = JSON.parse((await runScript({ preset: preset({ theme: "tech_carbon" }), now: at(14, 9) })).files["student-planner-state.json"]);
  saved.settings.styleTweaks = { accent: 5, glass: null, frame: ["x"] };
  assertClean(await runScript({ files: { "student-planner-state.json": JSON.stringify(saved) }, now: at(14, 9), family: "large" }), "broken tweaks");
});

test("the generated script carries the pack and its build follows it", async () => {
  const { code } = await latestScript();
  assert.ok(!/\/\*__THEME_PACK__\*\/\s*null/.test(code), "the pack marker is filled in");
  assert.ok(code.includes("\"cyberpunk_neon\""));
  const { code: personal } = await buildScript({ schedule: { timetable: TIMETABLE }, settings: { theme: "amber_glass" } }, "uk");
  assert.ok(personal.includes("\"amber_glass\""));
  // No "</script>" or similar can leave the inline JSON.
  assert.ok(!/<\/script/i.test(personal));
});

test("the builder gets the same engine as a module", () => {
  const code = themeEngineModule();
  assert.match(code, /export \{ THEME_PACK, catalogPackOf/);
  assert.ok(!/\b(ListWidget|DrawContext|FileManager|Script\.)/.test(code), "no phone-only code");
  assert.ok(!/\/\*__THEME_PACK__\*\/\s*null/.test(code));
});

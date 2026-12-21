// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: pink; icon-glyph: sf:wand.and.stars;
// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-blue; icon-glyph: calendar-alt;

const EMBEDDED_PRESET = /*__USER_CONFIG__*/ null;
// The server fills these in. A script without a build ("dev") never updates itself.
const SCRIPT_BUILD = /*__SCRIPT_BUILD__*/ "dev";
const UPDATE_ORIGIN = /*__UPDATE_ORIGIN__*/ "";
// Taken before anything can change the object: a self-update writes it into the new code.
const EMBEDDED_PRESET_JSON = JSON.stringify(EMBEDDED_PRESET);

/**
 * STUDENT PLANNER — Universal Apple-Style Schedule, Tasks & Exams Widget for Scriptable
 * Version: 3.0.0 (Schema v3, Aurora Glass UI)
 * Languages: Ukrainian (uk-UA), Spanish (es-ES)
 *
 * v3.0.0 highlights
 * - Weekend recap for small / medium / large / lock-screen widgets
 * - Weekly stats: tasks done, exams, lesson load, streak, momentum, heat strip
 * - Quick-complete tasks right from the widget
 * - Weekly goals (tasks + study hours) and weekend-stats mode
 * - New themes: Aurora, Sunset, Mint, Paper (old themes still work)
 * - Rounded glass card for accessoryRectangular lock-screen widgets
 */

// ============================================================================
// 1. CONFIGURATION & CONSTANTS
// =======================..=====================================================

const APP_VERSION = "3.0.0";
const SCHEMA_VERSION = 3;
const WEEK_STARTS_ON = 1; // Monday
// Week 1 and Week 2 alternate without a break, counted from a Monday that starts
// a Week 1. This one keeps the weeks as the odd and even calendar weeks of 2026;
// counting calendar weeks would give Week 1 twice in a row after 53-week years.
const DEFAULT_WEEK_ANCHOR = "2025-12-29";
const MAX_VACATIONS = 20;
const MAX_VACATION_DAYS = 200;
const MAX_VACATION_NAME = 40;

// Ukrainian and Russian: 1 день, 2 дні, 5 днів, 21 день.
function slavicPlural(n, one, few, many) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const STATE_FILENAME = (EMBEDDED_PRESET && EMBEDDED_PRESET.presetId)
  ? `student-planner-${EMBEDDED_PRESET.presetId}.json`
  : "student-planner-state.json";
const BACKUP_FILENAME = STATE_FILENAME.replace(/\.json$/i, "-backup.json");
const LEGACY_BACKUP_FILENAME = "student-planner-legacy-v1-backup.json";
const BG_IMAGE_FILENAME = "student-planner-bg.jpg";

const ACCENTS = {
  blue:    { hex: "#0A84FF", lightHex: "#007AFF" },
  indigo:  { hex: "#5E5CE6", lightHex: "#5856D6" },
  emerald: { hex: "#30D158", lightHex: "#28CD41" },
  amber:   { hex: "#FF9F0A", lightHex: "#FF9500" },
  rose:    { hex: "#FF375F", lightHex: "#FF2D55" },
  teal:    { hex: "#64D2FF", lightHex: "#32ADE6" }
};

// >>> WIDGET_CORE_START
// Pure settings/date helpers. They must not touch ListWidget, FileManager or any
// other Scriptable API so `test/widget.test.js` can extract this block and test
// the exact code that ships inside the generated widget.
const WIDGET_BLOCK_IDS = ["timeline", "tasks", "exams", "next_day", "free_windows"];
const STAT_TILE_IDS = ["tasks", "exams", "load", "streak", "lessons_left", "gpa", "attendance"];
// Highest grade of each supported scale: 0-10, 1-12, 1-5 and 0-100.
const GRADE_SCALES = [10, 12, 5, 100];

function gradeScaleOf(settings) {
  const scale = Number(settings && settings.gradeScale);
  return GRADE_SCALES.includes(scale) ? scale : 10;
}

// Grades are kept as entered; this moves them to another scale in proportion.
function convertGrade(value, fromScale, toScale) {
  const grade = Number(String(value).replace(",", "."));
  if (String(value).trim() === "" || !Number.isFinite(grade) || fromScale === toScale) return value;
  return String(Math.round(Math.max(0, Math.min(toScale, grade * toScale / fromScale)) * 10) / 10);
}
const LOCK_SCREEN_BLOCK_IDS = ["next_lesson", "timer", "day_schedule", "custom_text", "date"];
const LOCK_SCREEN_DEFAULT_BLOCKS = ["next_lesson", "timer", "day_schedule"];
const MAX_CUSTOM_TEXT_LENGTH = 120;

function defaultLockScreenSettings() {
  return {
    blocks: [...LOCK_SCREEN_DEFAULT_BLOCKS],
    customText: ""
  };
}

function sanitizeLockScreenSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const list = Array.isArray(src.blocks) ? src.blocks : LOCK_SCREEN_DEFAULT_BLOCKS;
  const blocks = [];
  for (const id of list) {
    if (LOCK_SCREEN_BLOCK_IDS.includes(id) && !blocks.includes(id)) blocks.push(id);
  }
  const customText = typeof src.customText === "string"
    ? src.customText.replace(/\s+/g, " ").trim().slice(0, MAX_CUSTOM_TEXT_LENGTH)
    : "";
  return { blocks, customText };
}

// Lock screen widgets have room for a couple of short lines, so the composer
// keeps the user-defined priority order and silently drops blocks without data.
function composeLockScreenEntries(settings, data) {
  const ls = sanitizeLockScreenSettings(settings);
  const source = data && typeof data === "object" ? data : {};
  const out = [];
  for (const id of ls.blocks) {
    const raw = id === "custom_text" ? ls.customText : source[id];
    const text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    if (!text) continue;
    out.push({ id, text: text.slice(0, 140) });
  }
  return out;
}

function defaultCelebrationSettings() {
  return { enabled: true, showAge: true, message: "" };
}

function sanitizeCelebrationSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    enabled: src.enabled !== false,
    showAge: src.showAge !== false,
    message: typeof src.message === "string"
      ? src.message.replace(/\s+/g, " ").trim().slice(0, MAX_CUSTOM_TEXT_LENGTH)
      : ""
  };
}

function daysInMonth(year, month) {
  // `month` is 1-12. Day 0 of the next month is the last day of this one.
  return new Date(year, month, 0).getDate();
}

// Accepts `YYYY-MM-DD` and `DD.MM` / `DD/MM` / `DD-MM` (no year). Returns the
// canonical form `YYYY-MM-DD` or `MM-DD`, or "" when the value is invalid.
function normalizeBirthdayInput(raw) {
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!value) return "";

  // Canonical yearless form (`MM-DD`) is accepted as-is so a normalized value
  // survives re-sanitization (the month comes first here, unlike user input).
  const canonical = value.match(/^(\d{2})-(\d{2})$/);
  if (canonical) {
    const month = Number(canonical[1]);
    const day = Number(canonical[2]);
    if (month >= 1 && month <= 12) {
      const limit = month === 2 ? 29 : daysInMonth(2000, month);
      if (day >= 1 && day <= limit) return value;
    }
  }

  let year = null;
  let month = 0;
  let day = 0;
  let match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
    if (year < 1900 || year > 2100) return "";
  } else {
    match = value.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/);
    if (!match) return "";
    day = Number(match[1]);
    month = Number(match[2]);
    if (match[3]) {
      year = Number(match[3]);
      if (year < 1900 || year > 2100) return "";
    }
  }

  if (!Number.isInteger(month) || month < 1 || month > 12) return "";
  if (!Number.isInteger(day) || day < 1) return "";
  const limit = year
    ? daysInMonth(year, month)
    : (month === 2 ? 29 : daysInMonth(2000, month));
  if (day > limit) return "";

  if (year) {
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  return `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseBirthday(raw) {
  if (typeof raw === "string") {
    const value = raw.trim();
    // Canonical stored forms are parsed first: `YYYY-MM-DD` and `MM-DD`.
    let match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      if (year >= 1900 && year <= 2100 && month >= 1 && month <= 12 &&
          day >= 1 && day <= daysInMonth(year, month)) {
        return { year, month, day };
      }
      return null;
    }
    match = value.match(/^(\d{2})-(\d{2})$/);
    if (match && Number(match[1]) >= 1 && Number(match[1]) <= 12) {
      const month = Number(match[1]);
      const day = Number(match[2]);
      const limit = month === 2 ? 29 : daysInMonth(2000, month);
      return day >= 1 && day <= limit ? { year: null, month, day } : null;
    }
  }
  const canonical = normalizeBirthdayInput(raw);
  if (!canonical) return null;
  const parts = canonical.split("-");
  if (parts.length === 3) {
    return { year: Number(parts[0]), month: Number(parts[1]), day: Number(parts[2]) };
  }
  return { year: null, month: Number(parts[0]), day: Number(parts[1]) };
}

// Birthday matching uses the *local* calendar day of `now` (device time zone).
// A Feb 29 birthday is observed on Feb 28 in common years, the common
// convention, so the greeting never silently disappears for three years.
function birthdayInfo(rawBirthday, now) {
  const parsed = parseBirthday(rawBirthday);
  const date = now && typeof now.getTime === "function" && !Number.isNaN(now.getTime())
    ? now
    : new Date();
  if (!parsed) return { active: false, age: null, month: null, day: null, year: null, observedDay: null };

  const month = date.getMonth() + 1;
  const day = date.getDate();
  const year = date.getFullYear();
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const observedDay = parsed.month === 2 && parsed.day === 29 && !isLeap ? 28 : parsed.day;
  const active = month === parsed.month && day === observedDay;
  let age = null;
  if (parsed.year) {
    const years = year - parsed.year;
    if (years >= 0) age = years;
  }
  return {
    active,
    age,
    month: parsed.month,
    day: parsed.day,
    year: parsed.year,
    observedDay
  };
}

// Supports `{name}` and `{age}` placeholders in a user-provided greeting.
function formatCelebrationMessage(template, name, age) {
  if (typeof template !== "string" || !template.trim()) return "";
  return template
    .replace(/\{name\}/gi, name == null ? "" : String(name))
    .replace(/\{age\}/gi, age == null ? "" : String(age))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_CUSTOM_TEXT_LENGTH);
}

function defaultWidgetLayout() {
  return {
    heroMode: "ring",
    showStatsRow: true,
    statTiles: ["tasks", "exams", "load"],
    leftBlocks: ["timeline"],
    rightBlocks: ["tasks", "exams"],
    showBreaks: true,
    showRooms: true,
    showTeachers: false,
    showFooter: true,
    lessonsPerDay: -1,
    maxBlocksPerColumn: 3,
    widgetSize: "auto"
  };
}

function sanitizeWidgetLayout(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const heroModes = ["ring", "compact", "minimal_text", "hidden"];

  const cleanBlocks = (value, fallback) => {
    const list = Array.isArray(value) ? value : fallback;
    const out = [];
    for (const id of list) {
      if (WIDGET_BLOCK_IDS.includes(id) && !out.includes(id)) out.push(id);
    }
    return out;
  };

  const leftBlocks = cleanBlocks(src.leftBlocks, ["timeline"]);
  const rightBlocks = cleanBlocks(src.rightBlocks, ["tasks", "exams"])
    .filter(id => !leftBlocks.includes(id));

  const rawTiles = Array.isArray(src.statTiles) ? src.statTiles : [];
  const statTiles = [];
  for (const id of rawTiles) {
    if (STAT_TILE_IDS.includes(id) && !statTiles.includes(id)) statTiles.push(id);
  }
  for (const id of ["tasks", "exams", "load"]) {
    if (statTiles.length >= 3) break;
    if (!statTiles.includes(id)) statTiles.push(id);
  }

  return {
    heroMode: heroModes.includes(src.heroMode) ? src.heroMode : "ring",
    showStatsRow: src.showStatsRow !== false,
    statTiles: statTiles.slice(0, 3),
    leftBlocks,
    rightBlocks,
    showBreaks: src.showBreaks !== false,
    showRooms: src.showRooms !== false,
    showTeachers: src.showTeachers === true,
    showFooter: src.showFooter !== false,
    // -1 = automatic (by widget size), 0 = every lesson of the day, 1 or 2 = limit
    lessonsPerDay: [-1, 0, 1, 2].includes(Number(src.lessonsPerDay)) ? Number(src.lessonsPerDay) : -1,
    // Keeps tall widgets from overflowing: no more than N cards per column.
    maxBlocksPerColumn: [1, 2, 3, 4].includes(Number(src.maxBlocksPerColumn))
      ? Number(src.maxBlocksPerColumn)
      : 3,
    widgetSize: ["auto", "2x2", "4x2", "4x4", "4x6"].includes(src.widgetSize) ? src.widgetSize : "auto"
  };
}

// Computes how compact a day timeline must become so that every lesson stays
// visible. `rowUnits` is the number of rendered rows (lessons + visible
// breaks). A busy day shrinks the fonts/padding down to a readable floor, a
// short day spreads the rows out instead of leaving an empty card.
function timelineRowDensity(rowUnits, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const comfort = Math.max(1, Math.min(8, Math.trunc(Number(opts.comfortRows)) || 5));
  const units = Math.max(0, Math.min(24, Math.trunc(Number(rowUnits)) || 0));
  const crowded = units > comfort;
  const ratio = crowded ? comfort / units : 1;
  const fontScale = crowded ? Math.max(0.78, Math.sqrt(ratio)) : 1;
  const padScale = crowded ? Math.max(0.55, ratio) : 1;

  const num = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  const baseRowSize = num(opts.rowSize, 8.5);
  const baseTimeSize = num(opts.timeSize, 8);
  const baseMetaSize = num(opts.metaSize, 7);
  const rawPadV = Number(opts.rowPadV);
  const basePadV = Number.isFinite(rawPadV) ? Math.max(0, rawPadV) : 2.5;
  const baseGap = num(opts.rowGap, 2);
  const spare = Math.max(0, comfort - units);
  const rawExtraPad = Number(opts.sparePadV);
  const extraPad = Number.isFinite(rawExtraPad) ? Math.max(0, rawExtraPad) : 0.9;
  const maxPad = num(opts.maxRowPadV, 6.5);

  return {
    rowSize: Math.max(6.5, baseRowSize * fontScale),
    timeSize: Math.max(6, baseTimeSize * fontScale),
    metaSize: Math.max(5.5, baseMetaSize * fontScale),
    rowPadV: Math.min(maxPad, Math.max(0.5, basePadV * padScale + spare * extraPad)),
    rowGap: Math.max(0.5, baseGap * (crowded ? padScale : 1)),
    breakSize: Math.max(6.5, 7.5 * fontScale),
    breakPadV: Math.max(0, 1.5 * padScale),
    breakGap: Math.max(0.5, 2 * padScale)
  };
}

// A new school term: absences and grades go, subjects and the timetable stay.
// Grades live in exams, so exams that have passed or have a grade are removed.
function startNewQuarter(store, todayISO) {
  store.attendance = {};
  store.exams = (store.exams || []).filter(exam =>
    !String(exam.grade ?? "").trim() && String(exam.dateISO || "") >= todayISO);
  return store;
}
// <<< WIDGET_CORE_END

// >>> THEME_ENGINE_START
// Catalog styles (shared/widget-themes.json). Pure code: no Scriptable API, so the
// Mini App runs this same block for its previews (served as /js/theme-engine.js)
// and the tests check it against the Kotlin port (ThemeEngine.kt) through one
// golden file of drawing commands. Keep both in step: same numbers, same order.
// The server fills THEME_PACK in; a script without it simply has no catalog styles.
const THEME_PACK = /*__THEME_PACK__*/ null;
const CATALOG = catalogPackOf(THEME_PACK);

const CATALOG_HEX = /^#[0-9A-Fa-f]{6}$/;
const CATALOG_FRAMES = ["none", "hairline", "neon_glow", "pixel"];
const CATALOG_TEXTURES = ["none", "carbon", "pixel_grid"];
const CATALOG_FONTS = ["default", "mono", "pixel"];
const CATALOG_FAMILIES = ["small", "medium", "large"];
const CATALOG_GLOW_LAYERS = [[2.0, 0.10], [1.2, 0.18], [0.6, 0.30]];
const CATALOG_NEON_CHUNKS = 22;

function catalogRound(value) {
  return Math.round(value * 100) / 100;
}

function catalogClamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// Every color of the pack becomes { c: "#RRGGBB", a: 0..1 }.
function catalogColor(value, fallback = "#000000") {
  if (typeof value === "string" && CATALOG_HEX.test(value)) return { c: value.toUpperCase(), a: 1 };
  if (value && typeof value === "object" && typeof value.c === "string" && CATALOG_HEX.test(value.c)) {
    const alpha = Number(value.a);
    return { c: value.c.toUpperCase(), a: Number.isFinite(alpha) ? catalogClamp(alpha, 0, 1) : 1 };
  }
  return { c: fallback, a: 1 };
}

function catalogHexToRgb(hex) {
  const value = parseInt(String(hex).slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function catalogRgbToHex(rgb) {
  return "#" + rgb.map(channel => catalogClamp(Math.round(channel), 0, 255).toString(16).padStart(2, "0"))
    .join("").toUpperCase();
}

// Even stops: t = 0 is the first color, t = 1 the last.
function catalogMix(colors, t) {
  if (colors.length === 1) return colors[0];
  const scaled = catalogClamp(t, 0, 1) * (colors.length - 1);
  const index = Math.min(colors.length - 2, Math.floor(scaled));
  const local = scaled - index;
  const a = catalogHexToRgb(colors[index]);
  const b = catalogHexToRgb(colors[index + 1]);
  return catalogRgbToHex([0, 1, 2].map(i => a[i] + (b[i] - a[i]) * local));
}

function catalogLuminance(hex) {
  const [r, g, b] = catalogHexToRgb(hex).map(channel => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function catalogContrast(hexA, hexB) {
  const a = catalogLuminance(hexA);
  const b = catalogLuminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// A translucent color laid over an opaque one.
function catalogOver(top, bottomHex) {
  const a = catalogHexToRgb(top.c);
  const b = catalogHexToRgb(bottomHex);
  return catalogRgbToHex([0, 1, 2].map(i => a[i] * top.a + b[i] * (1 - top.a)));
}

function catalogFrame(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const style = CATALOG_FRAMES.includes(source.style) ? source.style : "none";
  const colors = (Array.isArray(source.colors) ? source.colors : [])
    .filter(color => typeof color === "string" && CATALOG_HEX.test(color))
    .slice(0, 4)
    .map(color => color.toUpperCase());
  const number = (value, fallback, max) => Number.isFinite(Number(value)) ? catalogClamp(Number(value), 0, max) : fallback;
  return {
    style: colors.length ? style : "none",
    colors: colors.length ? colors : ["#FFFFFF"],
    alpha: number(source.alpha, 1, 1),
    width: number(source.width, 1, 6),
    glow: number(source.glow, 0, 16),
    step: number(source.step, 3, 8)
  };
}

function catalogTexture(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const type = CATALOG_TEXTURES.includes(source.type) ? source.type : "none";
  return {
    type,
    cell: Number.isFinite(Number(source.cell)) ? catalogClamp(Number(source.cell), 2, 24) : 4,
    line: Number.isFinite(Number(source.line)) ? catalogClamp(Number(source.line), 0.25, 3) : 0.75,
    light: catalogColor({ c: source.c, a: source.a }, "#FFFFFF"),
    dark: catalogColor({ c: source.dark, a: source.darkA }, "#000000")
  };
}

/** Checks the pack the server put in. Returns null when it is missing or broken. */
function catalogPackOf(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.themes)) return null;
  const themes = raw.themes
    .filter(theme => theme && typeof theme === "object" && /^[a-z0-9_]{2,40}$/.test(String(theme.id || "")))
    .slice(0, 64);
  if (!themes.length) return null;
  return { ...raw, themes };
}

function catalogThemeIds(pack) {
  return pack ? pack.themes.map(theme => theme.id) : [];
}

function isCatalogTheme(pack, id) {
  return Boolean(pack && pack.themes.some(theme => theme.id === id));
}

const CATALOG_BG_DIMS = ["low", "medium", "high"];
const CATALOG_LAYOUTS = ["card", "full"];
const CATALOG_BG_FILE = /^bg\/[a-z0-9_]{2,40}\.jpg$/;

/** The car backgrounds of the pack (bgPresets), checked. A new car is one entry plus its picture. */
function catalogBgPresets(pack) {
  const list = pack && Array.isArray(pack.bgPresets) ? pack.bgPresets : [];
  const result = [];
  for (const raw of list.slice(0, 64)) {
    if (!raw || typeof raw !== "object" || !/^[a-z0-9_]{2,40}$/.test(String(raw.id || ""))) continue;
    if (!CATALOG_BG_FILE.test(String(raw.file || "")) || !CATALOG_HEX.test(String(raw.accent || ""))) continue;
    const w = Math.trunc(Number(raw.w));
    const h = Math.trunc(Number(raw.h));
    if (!(w > 0 && w <= 4096 && h > 0 && h <= 4096)) continue;
    const focus = Array.isArray(raw.focus) && raw.focus.length === 4 && raw.focus.every(v => Number.isFinite(Number(v)))
      ? raw.focus.map(v => catalogClamp(Number(v), 0, 1))
      : [0.25, 0.25, 0.5, 0.5];
    if (focus[2] <= 0 || focus[3] <= 0) continue;
    result.push({
      id: raw.id,
      emoji: String(raw.emoji || ""),
      name: String(raw.name || raw.id).slice(0, 60),
      accent: String(raw.accent).toUpperCase(),
      file: raw.file,
      w,
      h,
      focus
    });
  }
  return result;
}

function catalogBgPreset(pack, id) {
  return catalogBgPresets(pack).find(preset => preset.id === id) || null;
}

/** Catalog style ids of one menu: "new" (the 12) or "auto" (the car collection). */
function catalogThemeIdsOf(pack, category) {
  return pack ? pack.themes.filter(theme => (theme.category || "new") === category).map(theme => theme.id) : [];
}

function sanitizeStyleTweaks(raw, pack = null) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const accents = pack && pack.tweaks && pack.tweaks.accents ? Object.keys(pack.tweaks.accents)
    : ["blue", "indigo", "emerald", "amber", "rose", "teal"];
  const presets = catalogBgPresets(pack).map(preset => preset.id);
  return {
    accent: accents.includes(source.accent) ? source.accent : "theme",
    glass: ["soft", "normal", "strong"].includes(source.glass) ? source.glass : "normal",
    compact: source.compact === true,
    frame: ["theme", "hairline", "none"].includes(source.frame) ? source.frame : "theme",
    texture: source.texture !== false,
    bgPreset: presets.includes(source.bgPreset) ? source.bgPreset : (presets[0] || ""),
    bgDim: CATALOG_BG_DIMS.includes(source.bgDim) ? source.bgDim : "medium",
    layout: CATALOG_LAYOUTS.includes(source.layout) ? source.layout : "card"
  };
}

/** A catalog theme with the person's tweaks applied, or null for a classic theme. */
function resolveCatalogTheme(pack, id, rawTweaks = {}) {
  if (!pack) return null;
  const theme = pack.themes.find(item => item.id === id);
  if (!theme) return null;
  const tweaks = sanitizeStyleTweaks(rawTweaks, pack);
  const isLight = theme.contrast === "light";
  const defaults = (pack.contrastDefaults || {})[isLight ? "light" : "dark"] || {};
  const source = theme.palette && typeof theme.palette === "object" ? theme.palette : {};
  const palette = {};
  for (const key of ["textPrimary", "textSecondary", "textMuted", "label", "cardLabel", "time", "accent",
    "border", "innerCard", "iconTile", "indicatorActive", "indicatorInactive"]) {
    palette[key] = catalogColor(source[key], isLight ? "#1E1E1E" : "#FFFFFF");
  }
  // The line under the time: its own color where the theme has one (Stealth OLED: green).
  palette.sub = source.sub ? catalogColor(source.sub) : palette.textSecondary;
  palette.dotColors = (Array.isArray(source.dotColors) ? source.dotColors : [])
    .filter(color => typeof color === "string" && CATALOG_HEX.test(color))
    .slice(0, 8)
    .map(color => color.toUpperCase());

  // A car style takes the car's colour unless the person picked an accent of their own.
  const preset = theme.bgPreset === true ? catalogBgPreset(pack, tweaks.bgPreset) : null;
  const accentHex = tweaks.accent !== "theme" && pack.tweaks && pack.tweaks.accents
    ? catalogColor(pack.tweaks.accents[tweaks.accent]).c
    : (preset ? preset.accent : null);
  if (accentHex) {
    const original = palette.accent.c;
    for (const key of ["time", "label", "cardLabel", "sub"]) {
      if (palette[key].c === original) palette[key] = { c: accentHex, a: palette[key].a };
    }
    palette.accent = { c: accentHex, a: 1 };
    palette.indicatorActive = { c: accentHex, a: 1 };
  }
  const glass = ((pack.tweaks || {}).glass || {})[tweaks.glass] || 1;
  for (const key of ["innerCard", "iconTile"]) {
    if (palette[key].a < 1) palette[key] = { c: palette[key].c, a: catalogRound(Math.min(0.96, palette[key].a * glass)) };
  }

  let frame = catalogFrame(theme.frame);
  let innerFrame = catalogFrame(theme.innerFrame);
  let iconFrame = theme.iconFrame ? catalogFrame(theme.iconFrame) : innerFrame;
  if (tweaks.frame === "none") {
    frame = catalogFrame(null);
    innerFrame = catalogFrame(null);
    iconFrame = innerFrame;
  } else if (tweaks.frame === "hairline") {
    frame = catalogFrame({ style: "hairline", colors: [palette.border.c], alpha: palette.border.a, width: 1 });
    innerFrame = catalogFrame({ style: "hairline", colors: [palette.border.c], alpha: Math.min(1, palette.border.a * 1.2), width: 0.8 });
    iconFrame = innerFrame;
  }
  const background = theme.background && typeof theme.background === "object" ? theme.background : {};
  const colors = (Array.isArray(background.colors) ? background.colors : [])
    .filter(color => typeof color === "string" && CATALOG_HEX.test(color))
    .slice(0, 6)
    .map(color => color.toUpperCase());
  const radius = theme.radius && typeof theme.radius === "object" ? theme.radius : {};
  const dims = pack.bgDim && typeof pack.bgDim === "object" ? pack.bgDim : {};
  const dimAlpha = Number(dims[tweaks.bgDim]);
  return {
    id: theme.id,
    category: theme.category === "auto" ? "auto" : "new",
    // The car picture under this style, or null; the phone loads and caches the file.
    bgPreset: preset,
    scrim: preset ? {
      c: catalogColor(dims.color, "#080A0F").c,
      a: Number.isFinite(dimAlpha) ? catalogClamp(dimAlpha, 0, 0.9) : 0.45
    } : null,
    n: Number(theme.n) || 0,
    emoji: String(theme.emoji || ""),
    name: theme.name && typeof theme.name === "object" ? theme.name : {},
    isLight,
    background: {
      type: ["gradient", "solid", "glass", "texture"].includes(background.type) ? background.type : "gradient",
      colors: colors.length ? colors : [isLight ? "#FFFFFF" : "#000000"],
      angle: Number.isFinite(Number(background.angle)) ? Number(background.angle) % 360 : 180
    },
    texture: tweaks.texture ? catalogTexture(theme.texture) : catalogTexture(null),
    frame,
    innerFrame,
    iconFrame,
    font: CATALOG_FONTS.includes(theme.font) ? theme.font : "default",
    palette,
    success: catalogColor(defaults.success, isLight ? "#1E8E5A" : "#5EE6A0"),
    warning: catalogColor(defaults.warning, isLight ? "#B26A00" : "#FFD166"),
    danger: catalogColor(defaults.danger, isLight ? "#C62844" : "#FF7A8A"),
    highlight: catalogColor(defaults.highlight, "#FFFFFF"),
    radius: {
      widget: Number.isFinite(Number(radius.widget)) ? catalogClamp(Number(radius.widget), 0, 40) : 22,
      inner: Number.isFinite(Number(radius.inner)) ? catalogClamp(Number(radius.inner), 0, 30) : 13
    },
    tweaks
  };
}

/** Sizes of one widget family; compact mode makes text and gaps a little smaller. */
function catalogLayout(pack, family, compact = false) {
  const key = CATALOG_FAMILIES.includes(family) ? family : "large";
  const base = (pack && pack.layout && pack.layout[key]) || {};
  const scale = compact ? Number((pack.tweaks || {}).compactScale) || 0.88 : 1;
  const result = {};
  for (const [name, value] of Object.entries(base)) {
    if (typeof value !== "number") continue;
    if (["split", "rows", "listRows", "dots", "radius", "innerRadius"].includes(name)) result[name] = value;
    else result[name] = catalogRound(value * scale);
  }
  if (compact) {
    if (result.rows) result.rows = Math.max(2, result.rows - 1);
    if (result.listRows) result.listRows = Math.max(4, result.listRows - 2);
  }
  return result;
}

function catalogText(pack, lang, key, vars = {}) {
  const strings = (pack && pack.strings) || {};
  const table = strings[lang] || strings.uk || {};
  const template = table[key] !== undefined ? table[key] : ((strings.uk || {})[key] || key);
  return String(template).replace(/\{(\w+)\}/g, (_, name) => (vars[name] !== undefined ? String(vars[name]) : ""));
}

// "Пн, 14.12": the same day label on both phones (Spanish writes 14/12).
function catalogDayName(pack, lang, weekday, day, month) {
  const table = (pack && pack.weekdays) || {};
  const names = Array.isArray(table[lang]) ? table[lang] : (Array.isArray(table.uk) ? table.uk : []);
  const name = names[weekday] || "";
  const sep = lang === "es" ? "/" : ".";
  return `${name}, ${String(day).padStart(2, "0")}${sep}${String(month).padStart(2, "0")}`;
}

function catalogBgPresetName(pack, id) {
  const preset = catalogBgPreset(pack, id);
  return preset ? preset.name : id;
}

function catalogThemeName(pack, id, lang) {
  const theme = pack && pack.themes.find(item => item.id === id);
  if (!theme || !theme.name) return id;
  return theme.name[lang] || theme.name.en || theme.name.uk || id;
}

// A word of the subject starting with one of the keys picks the icon; the first entry wins.
function subjectIcon(pack, name) {
  const words = String(name || "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const entries = (pack && Array.isArray(pack.subjectIcons)) ? pack.subjectIcons : [];
  for (const entry of entries) {
    const keys = Array.isArray(entry.keys) ? entry.keys : [];
    if (words.some(word => keys.some(key => word.startsWith(String(key).toLowerCase())))) return String(entry.emoji || "");
  }
  return String((pack && pack.defaultSubjectIcon) || "📘");
}

/** The classic token names the existing screens use (lock screen, weekend recap). */
function catalogClassicTokens(resolved) {
  const p = resolved.palette;
  const bg = resolved.background.colors;
  const glow = resolved.frame.style === "none" ? p.accent.c : resolved.frame.colors[0];
  return {
    isLight: resolved.isLight,
    isMinimal: true,
    bg1: bg[0],
    bg2: bg[bg.length - 1],
    card: p.innerCard,
    cardAlt: { c: p.innerCard.c, a: catalogRound(p.innerCard.a * 0.75) },
    cardStrong: { c: p.innerCard.c, a: catalogRound(Math.min(1, p.innerCard.a * 1.3)) },
    pill: p.iconTile,
    border: p.border,
    glassLine: resolved.highlight,
    textPrimary: p.textPrimary,
    textSecondary: p.textSecondary,
    textMuted: p.textMuted,
    trackBg: p.indicatorInactive,
    accentHex: p.accent.c,
    successHex: resolved.success.c,
    warningHex: resolved.warning.c,
    dangerHex: resolved.danger.c,
    nightHex: p.label.c,
    glowHex: glow
  };
}

// ---- Drawing commands --------------------------------------------------------
// rect {x,y,w,h,c,a} · rrect {x,y,w,h,r,c,a} · rrstroke {x,y,w,h,r,lw,c,a} ·
// poly {pts,c,a} · path {pts,lw,c,a} (open polyline) · oval {x,y,w,h,c,a} ·
// tile {x,y,w,h,tw,th,ops} (ops repeated over the area) · photo {} (the person's photo, aspect-fill)
// or photo {x,y,w,h} (the car picture drawn into exactly that rect, which may reach past the widget).

function catalogOp(type, fields) {
  const op = { t: type };
  for (const [key, value] of Object.entries(fields)) {
    if (key === "pts") op.pts = value.map(([x, y]) => [catalogRound(x), catalogRound(y)]);
    else if (key === "ops") op.ops = value;
    else op[key] = typeof value === "number" ? catalogRound(value) : value;
  }
  return op;
}

function catalogGradientOps(colors, angle, w, h) {
  if (colors.length === 1) return [catalogOp("rect", { x: 0, y: 0, w, h, c: colors[0], a: 1 })];
  const rad = angle * Math.PI / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const corners = [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => x * dx + y * dy);
  const min = Math.min(...corners);
  const max = Math.max(...corners);
  const bands = 48;
  const reach = w + h;
  const ops = [];
  for (let i = 0; i < bands; i++) {
    const t0 = min + (max - min) * i / bands;
    const t1 = min + (max - min) * (i + 1) / bands + (i < bands - 1 ? 0.6 : 0);
    const a0 = [dx * t0, dy * t0];
    const a1 = [dx * t1, dy * t1];
    const px = -dy * reach;
    const py = dx * reach;
    ops.push(catalogOp("poly", {
      pts: [[a0[0] - px, a0[1] - py], [a0[0] + px, a0[1] + py], [a1[0] + px, a1[1] + py], [a1[0] - px, a1[1] - py]],
      c: catalogMix(colors, (i + 0.5) / bands),
      a: 1
    }));
  }
  return ops;
}

function catalogSheenOps(resolved, w, h) {
  const base = resolved.isLight ? 0.22 : 0.07;
  const strips = 10;
  const stripH = h * 0.5 / strips;
  const ops = [];
  for (let k = 0; k < strips; k++) {
    ops.push(catalogOp("rect", { x: 0, y: k * stripH, w, h: stripH, c: "#FFFFFF", a: base * (1 - k / strips) }));
  }
  return ops;
}

function catalogTextureOps(texture, x, y, w, h) {
  if (texture.type === "pixel_grid") {
    const ops = [];
    for (let gx = texture.cell; gx < w; gx += texture.cell) {
      ops.push(catalogOp("rect", { x: x + gx, y, w: texture.line, h, c: texture.light.c, a: texture.light.a }));
    }
    for (let gy = texture.cell; gy < h; gy += texture.cell) {
      ops.push(catalogOp("rect", { x, y: y + gy, w, h: texture.line, c: texture.light.c, a: texture.light.a }));
    }
    return ops;
  }
  if (texture.type === "carbon") {
    // A 2x2 twill: cells light up in diagonal pairs, which reads as woven carbon.
    const cell = texture.cell;
    const tileOps = [];
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 4; i++) {
        const tone = (i + j) % 4 < 2 ? texture.light : texture.dark;
        tileOps.push(catalogOp("rect", { x: i * cell, y: j * cell, w: cell, h: cell, c: tone.c, a: tone.a }));
      }
    }
    return [catalogOp("tile", { x, y, w, h, tw: cell * 4, th: cell * 4, ops: tileOps })];
  }
  return [];
}

// Points of a rounded rectangle, clockwise from the top-left end of the top edge.
function catalogRoundedPerimeter(x, y, w, h, r) {
  const radius = catalogClamp(r, 0, Math.min(w, h) / 2);
  const points = [];
  const edge = (x0, y0, x1, y1) => {
    for (let s = 0; s < 5; s++) points.push([x0 + (x1 - x0) * s / 5, y0 + (y1 - y0) * s / 5]);
  };
  const arc = (cx, cy, from) => {
    for (let s = 0; s < 6; s++) {
      const angle = (from + 90 * s / 6) * Math.PI / 180;
      points.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
    }
  };
  edge(x + radius, y, x + w - radius, y);
  arc(x + w - radius, y + radius, -90);
  edge(x + w, y + radius, x + w, y + h - radius);
  arc(x + w - radius, y + h - radius, 0);
  edge(x + w - radius, y + h, x + radius, y + h);
  arc(x + radius, y + h - radius, 90);
  edge(x, y + h - radius, x, y + radius);
  arc(x + radius, y + radius, 180);
  return points;
}

function catalogNeonOps(frame, x, y, w, h, r) {
  const points = catalogRoundedPerimeter(x, y, w, h, r);
  const per = Math.ceil(points.length / CATALOG_NEON_CHUNKS);
  const chunks = [];
  for (let start = 0; start < points.length; start += per) {
    const chunk = points.slice(start, start + per + 1);
    if (chunk.length < per + 1) chunk.push(points[0]);
    const mid = chunk[Math.floor(chunk.length / 2)];
    const u = ((mid[0] - x) / w + (mid[1] - y) / h) / 2;
    chunks.push({ pts: chunk, c: catalogMix(frame.colors, u) });
  }
  const ops = [];
  if (frame.glow > 0) {
    for (const [widthScale, alpha] of CATALOG_GLOW_LAYERS) {
      for (const chunk of chunks) {
        ops.push(catalogOp("path", { pts: chunk.pts, lw: frame.glow * widthScale, c: chunk.c, a: alpha * frame.alpha }));
      }
    }
  }
  for (const chunk of chunks) ops.push(catalogOp("path", { pts: chunk.pts, lw: frame.width, c: chunk.c, a: frame.alpha }));
  return ops;
}

// Stepped corners: the bars stop two steps short of each corner and one block joins them.
function catalogPixelFrameOps(frame, x, y, w, h) {
  const t = frame.width;
  const s = frame.step;
  const c = frame.colors[0];
  const a = frame.alpha;
  return [
    catalogOp("rect", { x: x + 2 * s, y, w: w - 4 * s, h: t, c, a }),
    catalogOp("rect", { x: x + 2 * s, y: y + h - t, w: w - 4 * s, h: t, c, a }),
    catalogOp("rect", { x, y: y + 2 * s, w: t, h: h - 4 * s, c, a }),
    catalogOp("rect", { x: x + w - t, y: y + 2 * s, w: t, h: h - 4 * s, c, a }),
    catalogOp("rect", { x: x + s, y: y + s, w: t, h: t, c, a }),
    catalogOp("rect", { x: x + w - s - t, y: y + s, w: t, h: t, c, a }),
    catalogOp("rect", { x: x + s, y: y + h - s - t, w: t, h: t, c, a }),
    catalogOp("rect", { x: x + w - s - t, y: y + h - s - t, w: t, h: t, c, a })
  ];
}

// The same stepped shape filled, in strips that never overlap (overlaps would show through glass).
function catalogPixelFillOps(color, x, y, w, h, s) {
  return [
    catalogOp("rect", { x: x + 2 * s, y, w: w - 4 * s, h: s, c: color.c, a: color.a }),
    catalogOp("rect", { x: x + s, y: y + s, w: w - 2 * s, h: s, c: color.c, a: color.a }),
    catalogOp("rect", { x, y: y + 2 * s, w, h: h - 4 * s, c: color.c, a: color.a }),
    catalogOp("rect", { x: x + s, y: y + h - 2 * s, w: w - 2 * s, h: s, c: color.c, a: color.a }),
    catalogOp("rect", { x: x + 2 * s, y: y + h - s, w: w - 4 * s, h: s, c: color.c, a: color.a })
  ];
}

function catalogFrameOps(frame, x, y, w, h, r, inset) {
  if (frame.style === "hairline") {
    const i = inset + frame.width / 2;
    return [catalogOp("rrstroke", {
      x: x + i, y: y + i, w: w - 2 * i, h: h - 2 * i, r: Math.max(0, r - i), lw: frame.width, c: frame.colors[0], a: frame.alpha
    })];
  }
  if (frame.style === "neon_glow") {
    return catalogNeonOps(frame, x + inset, y + inset, w - 2 * inset, h - 2 * inset, Math.max(0, r - inset));
  }
  if (frame.style === "pixel") {
    return catalogPixelFrameOps(frame, x + inset, y + inset, w - 2 * inset, h - 2 * inset);
  }
  return [];
}

/**
 * Where the car picture goes for one size. Never stretched: one scale for both sides.
 * cover fills the widget around the centre; focus fills it around the preset focus rect
 * (kept whole where it can be); contain shows the whole picture across the width.
 */
function catalogPhotoRect(pack, preset, family, w, h) {
  const crop = (pack && pack.bgCrop) || {};
  const key = CATALOG_FAMILIES.includes(family) ? family : "large";
  const mode = ["cover", "focus", "contain"].includes(crop[key]) ? crop[key] : "cover";
  const iw = preset.w;
  const ih = preset.h;
  const cover = Math.max(w / iw, h / ih);
  if (mode === "contain") {
    const scale = w / iw;
    const dh = ih * scale;
    return { mode, x: 0, y: (h - dh) / 2, w: w, h: dh };
  }
  if (mode === "focus") {
    const pad = Number.isFinite(Number(crop.focusPad)) ? catalogClamp(Number(crop.focusPad), 0, 0.5) : 0.08;
    const [fx, fy, fw, fh] = preset.focus;
    const boxW = Math.min(1, fw + 2 * pad * fw) * iw;
    const boxH = Math.min(1, fh + 2 * pad * fh) * ih;
    const scale = Math.max(cover, Math.min(w / boxW, h / boxH));
    const dw = iw * scale;
    const dh = ih * scale;
    const cx = (fx + fw / 2) * iw * scale;
    const cy = (fy + fh / 2) * ih * scale;
    const x = catalogClamp(w / 2 - cx, w - dw, 0);
    const y = catalogClamp(h / 2 - cy, h - dh, 0);
    return { mode, x, y, w: dw, h: dh };
  }
  const dw = iw * cover;
  const dh = ih * cover;
  return { mode, x: (w - dw) / 2, y: (h - dh) / 2, w: dw, h: dh };
}

/** The car picture, its fade into the base colour (contain) and the scrim that keeps text readable. */
function catalogPresetPhotoOps(pack, resolved, family, w, h) {
  const rect = catalogPhotoRect(pack, resolved.bgPreset, family, w, h);
  const ops = [catalogOp("photo", { x: rect.x, y: rect.y, w: rect.w, h: rect.h })];
  if (rect.mode === "contain") {
    const crop = (pack && pack.bgCrop) || {};
    const fade = Number.isFinite(Number(crop.fade)) ? catalogClamp(Number(crop.fade), 0, 0.5) : 0.16;
    const band = rect.h * fade;
    const steps = 8;
    const colors = resolved.background.colors;
    const angle = resolved.background.angle;
    // The base gradient runs top to bottom, so its colour at a row is the mix at y / h.
    const colorAt = y => (Math.abs(angle - 180) < 0.001 ? catalogMix(colors, catalogClamp(y / h, 0, 1)) : colors[0]);
    for (let i = 0; i < steps; i++) {
      const a = 1 - i / steps;
      const top = rect.y + band * i / steps;
      const bottom = rect.y + rect.h - band * (i + 1) / steps;
      const stepH = band / steps + 0.5;
      ops.push(catalogOp("rect", { x: 0, y: top, w, h: stepH, c: colorAt(top), a }));
      ops.push(catalogOp("rect", { x: 0, y: bottom, w, h: stepH, c: colorAt(bottom), a }));
    }
  }
  ops.push(catalogOp("rect", { x: 0, y: 0, w, h, c: resolved.scrim.c, a: resolved.scrim.a }));
  return ops;
}

/** The whole widget background: fill, texture, glass sheen and the outer frame. */
function catalogSurfaceOps(pack, resolved, w, h, opts = {}) {
  const ops = [];
  if (resolved.bgPreset) {
    // A car style: the base gradient, then the picture once the phone has it.
    ops.push(...catalogGradientOps(resolved.background.colors, resolved.background.angle, w, h));
    if (opts.photo) ops.push(...catalogPresetPhotoOps(pack, resolved, opts.family || "large", w, h));
  } else if (opts.photo) {
    ops.push(catalogOp("photo", {}));
    ops.push(catalogOp("rect", { x: 0, y: 0, w, h, c: resolved.background.colors[0], a: 0.55 }));
  } else {
    ops.push(...catalogGradientOps(resolved.background.colors, resolved.background.angle, w, h));
  }
  ops.push(...catalogTextureOps(resolved.texture, 0, 0, w, h));
  if (resolved.background.type === "glass") ops.push(...catalogSheenOps(resolved, w, h));
  const insets = (pack && pack.frameInsets) || {};
  const inset = Number(insets[resolved.frame.style]) || 0;
  ops.push(...catalogFrameOps(resolved.frame, 0, 0, w, h, resolved.radius.widget, inset));
  return ops;
}

/** An inner glass card ("inner"), a stat tile ("tile") or the subject icon tile ("icon"). */
function catalogCardOps(resolved, w, h, kind = "inner") {
  const p = resolved.palette;
  const frame = kind === "icon" ? resolved.iconFrame : resolved.innerFrame;
  const fill = kind === "icon" ? p.iconTile : p.innerCard;
  const glowPad = frame.style === "neon_glow" ? Math.min(frame.glow, 4) : 0;
  const x = glowPad;
  const y = glowPad;
  const cw = w - 2 * glowPad;
  const ch = h - 2 * glowPad;
  const r = kind === "icon" ? catalogRound(Math.min(cw, ch) * 0.28) : resolved.radius.inner;
  const ops = [];
  if (frame.style === "pixel") {
    ops.push(...catalogPixelFillOps(fill, x, y, cw, ch, frame.step));
    ops.push(...catalogPixelFrameOps(frame, x, y, cw, ch));
    return ops;
  }
  ops.push(catalogOp("rrect", { x, y, w: cw, h: ch, r, c: fill.c, a: fill.a }));
  if (resolved.background.type === "glass" && kind !== "icon" && r > 0) {
    const hl = resolved.highlight;
    ops.push(catalogOp("path", { pts: [[x + r, y + 1], [x + cw - r, y + 1]], lw: 0.8, c: hl.c, a: hl.a }));
  }
  ops.push(...catalogFrameOps(frame, x, y, cw, ch, r, 0));
  return ops;
}

/** One dot per lesson of the day: "done", "active" or "todo". */
function catalogDotsOps(resolved, states, size, gap) {
  const p = resolved.palette;
  const ops = [];
  states.forEach((state, index) => {
    let color;
    if (state === "active") color = p.indicatorActive;
    else {
      const hex = p.dotColors.length ? p.dotColors[index % p.dotColors.length] : p.indicatorInactive.c;
      color = { c: hex, a: p.indicatorInactive.a * (state === "done" ? 0.6 : 1) };
    }
    ops.push(catalogOp("oval", { x: index * (size + gap), y: 0, w: size, h: size, c: color.c, a: catalogRound(color.a) }));
  });
  return ops;
}

function catalogDotsWidth(count, size, gap) {
  return count > 0 ? count * size + (count - 1) * gap : 0;
}
/**
 * Where each part of a catalog widget goes, in points (iOS) or dp (Android).
 * parts: { header, tiles, blocks, footer } say which optional rows of the large size are shown.
 */
function catalogGeometry(layout, family, w, h, parts = {}) {
  const box = (x, y, bw, bh) => ({ x: catalogRound(x), y: catalogRound(y), w: catalogRound(Math.max(0, bw)), h: catalogRound(Math.max(0, bh)) });
  const p = layout.padding;
  const iw = w - 2 * p;
  const ih = h - 2 * p;
  const result = { hero: null, card: null, header: null, list: null, blocks: null, tiles: [], footer: null };
  if (family === "small") {
    result.hero = box(p, p, iw, ih);
    return result;
  }
  const gap = layout.gap;
  const leftW = Math.round((iw - gap) * (1 - layout.split) * 100) / 100;
  const cardW = iw - gap - leftW;
  if (family === "medium") {
    result.hero = box(p, p, leftW, ih);
    result.card = box(p + leftW + gap, p, cardW, ih);
    return result;
  }
  let y = p;
  if (parts.header) {
    result.header = box(p, y, iw, 22);
    y += 22 + 6;
  }
  const heroH = Math.min(layout.heroHeight, h - y - p);
  result.hero = box(p, y, leftW, heroH);
  result.card = box(p + leftW + gap, y, cardW, heroH);
  y += heroH + gap;
  let bottom = h - p;
  if (parts.footer) {
    result.footer = box(p, bottom - layout.footer * 1.4, iw, layout.footer * 1.4);
    bottom -= layout.footer * 1.4 + 6;
  }
  if (parts.tiles) {
    const tileGap = 6;
    const tileW = (iw - 2 * tileGap) / 3;
    for (let i = 0; i < 3; i++) {
      result.tiles.push(box(p + i * (tileW + tileGap), bottom - layout.tileHeight, tileW, layout.tileHeight));
    }
    bottom -= layout.tileHeight + gap;
  }
  if (parts.blocks) {
    const blocksH = layout.rowSub * 2 * 1.45 + 2 * layout.innerPadding;
    if (bottom - blocksH - gap - y >= 40) {
      result.blocks = box(p, bottom - blocksH, iw, blocksH);
      bottom -= blocksH + gap;
    }
  }
  if (bottom - y >= 30) result.list = box(p, y, iw, bottom - y);
  return result;
}

/** How many "later" rows fit into the card next to the main block. */
function catalogCardCapacity(layout, cardBox) {
  if (!cardBox) return 0;
  const headerH = layout.label * 1.3;
  const rowH = 4 + layout.rowTitle * 1.25 + layout.rowSub * 1.25;
  const fit = Math.floor((cardBox.h - 2 * layout.innerPadding - headerH) / rowH);
  return Math.max(0, Math.min(layout.rows || 3, fit));
}

/** How many lesson rows fit into the list card of the large size. */
function catalogListCapacity(layout, listBox) {
  if (!listBox) return 0;
  const rowH = layout.listRow * 1.7;
  const headerH = layout.label * 1.6;
  const fit = Math.floor((listBox.h - 2 * layout.innerPadding - headerH) / rowH);
  return Math.max(0, Math.min(layout.listRows, fit));
}
// <<< THEME_ENGINE_END


const SUBJECT_COLOR_PRESETS = [
  { key: "sky",     hex: "#38BDF8" },
  { key: "emerald", hex: "#34D399" },
  { key: "violet",  hex: "#A78BFA" },
  { key: "amber",   hex: "#FBBF24" },
  { key: "rose",    hex: "#FB7185" },
  { key: "orange",  hex: "#F97316" },
  { key: "teal",    hex: "#2DD4BF" },
  { key: "purple",  hex: "#C084FC" },
  { key: "blue",    hex: "#60A5FA" },
  { key: "lime",    hex: "#A3E635" }
];

// ============================================================================
// 2. LOCALIZATION ENGINE (uk-UA, ru-RU, en-US, es-ES)
// ============================================================================

const I18N = {
  uk: {
    langName: "Українська",
    weekdaysFull: ["Неділя", "Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця", "Субота"],
    weekdaysShort: ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"],
    monthsShort: ["січ.", "лют.", "бер.", "квіт.", "трав.", "черв.", "лип.", "серп.", "вер.", "жовт.", "лист.", "груд."],
    monthsFull: ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"],
    colors: {
      sky: "Небесний", emerald: "Смарагдовий", violet: "Фіолетовий", amber: "Бурштиновий",
      rose: "Рожевий", orange: "Помаранчевий", teal: "Бірюзовий", purple: "Пурпуровий",
      blue: "Синій", lime: "Лаймовий"
    },
    themes: {
      system: "Автоматична (iOS)",
      minimal_light: "Мінімальна світла",
      minimal_dark: "Мінімальна темна",
      oled: "Чистий OLED",
      swiss_grid: "Швейцарська сітка",
      aurora: "Aurora Glass",
      sunset: "Sunset Glass",
      mint: "Mint Breeze",
      paper: "Теплий папір",
      sakura: "Сакура",
      nord: "Північний холод",
      cyber: "Кібер-неон",
      matrix: "Матриця",
      rgb_gamer: "RGB геймер",
      ocean: "Глибокий океан",
      solaris: "Соляріс",
      latte: "Еспресо лате",
      light: "Apple Light",
      dark: "Apple Dark",
      graphite: "Graphite"
    },
    accents: {
      blue: "Синій Apple", indigo: "Індиго", emerald: "Зелений",
      amber: "Помаранчевий", rose: "Малиновий", teal: "Блакитний"
    },
    layoutTitle: "Макет віджетів",
    layoutHero: "Головна картка",
    layoutHeroRing: "Повна + кільце",
    layoutHeroCompact: "Компактний рядок",
    layoutHeroMinimal: "Мінімальний текст",
    layoutHeroHidden: "Приховати",
    layoutStatsRow: "Смуга 3 показників",
    layoutBlocksTitle: "Віконця віджета",
    layoutBreaks: "Показувати перерви",
    layoutRooms: "Показувати кабінети",
    layoutTeachers: "Показувати викладачів",
    layoutFooter: "Нижній рядок статусу",
    layoutLessons: "Скільки уроків показувати",
    layoutLessonsAuto: "Авто (за розміром)",
    layoutLessonsOne: "1 урок",
    layoutLessonsTwo: "2 уроки",
    layoutLessonsAll: "Усі уроки",
    layoutWidgetSize: "Профіль віджета",
    layoutSizeAuto: "Авто",
    layoutSize2x2: "2×2 · компактний",
    layoutSize4x2: "4×2 · рядок",
    layoutSize4x4: "4×4 · великий",
    layoutSize4x6: "4×6 · максимум",
    layoutSizeProfileHint: "Профіль керує щільністю вмісту; фізичний розмір віджета обирається на головному екрані iPhone.",
    layoutCardRadius: "Заокруглення карток",
    layoutRadiusSharp: "Гострі",
    layoutRadiusRounded: "Заокруглені",
    layoutRadiusPill: "Пігулка",
    layoutBgStyle: "Фон",
    layoutBgClean: "Чистий",
    layoutBgGlow: "Aurora сяйво",
    layoutOn: "Увімк.",
    layoutOff: "Вимк.",
    layoutLeft: "Ліва",
    layoutRight: "Права",
    layoutMoveUp: "Вгору",
    layoutMoveDown: "Вниз",
    layoutReorderLeft: "Порядок лівої колонки",
    layoutReorderRight: "Порядок правої колонки",
    statsLessonsLeft: "Залишилось",
    statsGpa: "Середній бал",
    statsAttendance: "Відвідування",
    statsAbsent: "Пропуски",
    statsRequiredGrade: n => `Далі потрібно ${n}`,
    statsAttendanceRate: (present, total) => `${present}/${total} присутність`,
    attendanceMenu: "Відвідування предметів",
    subjectLinks: "Посилання та нотатки предметів",
    subjectLinksEmpty: "Посилання та нотатки ще не додано",
    subjectLinkOpen: "Відкрити посилання",
    subjectNote: "Нотатка",
    wizSubjUrl: "Посилання (Zoom / Classroom / інше)",
    attendancePresent: "Відмітити присутність",
    attendanceAbsent: "Додати пропуск",
    attendanceUndoPresent: "Скасувати присутність",
    attendanceUndoAbsent: "Скасувати пропуск",
    attendanceSafeLimit: "Безпечний ліміт пропусків",
    attendanceWarning: n => `Увага: пропусків уже ${n}, безпечний ліміт перевищено.`,
    gpaTargetPrompt: max => `Цільовий середній бал (до ${max})`,
    gradeScaleTitle: "Шкала оцінок",
    gradeScaleConvert: "Перерахувати вже поставлені оцінки й ціль під нову шкалу?",
    gradeScaleConvertYes: "Перерахувати",
    gradeScaleConvertNo: "Залишити як є",
    blocks: {
      timeline: "Розклад",
      tasks: "Завдання",
      exams: "Екзамени",
      next_day: "Наступний день",
      free_windows: "Вільні вікна"
    },
    today: "Сьогодні",
    tomorrow: "Завтра",
    yesterday: "Вчора",
    inDays: n => `через ${n} дн.`,
    daysAgo: n => `${n} дн. тому`,
    badgeNow: end => `ДО ${end}`,
    badgeBreak: end => `ПЕРЕРВА · ${end}`,
    badgeBefore: start => `О ${start}`,
    badgeDone: "ЗАВЕРШЕНО",
    badgeDayOff: "ВИХІДНИЙ",
    badgeNight: "НІЧ",
    defaultPlannerTitle: "Student Planner",
    lessonNum: n => `Заняття #${n}`,
    firstLessonNum: n => `1-ше заняття #${n}`,
    breakTitle: "Перерва",
    breakNext: n => `Перерва · далі #${n}`,
    roomShort: r => `Каб. ${r}`,
    classesFinished: "Заняття завершено",
    freeDayTitle: "Вільний день",
    freeDaySubtitle: "Сьогодні занять за розкладом немає",
    badgeVacation: "КАНІКУЛИ",
    vacationDefault: "Канікули",
    vacationDaysLeft: n => `ще ${n} ${slavicPlural(n, "день", "дні", "днів")}`,
    vacationLastDay: "останній день канікул",
    vacationLength: n => `${n} ${slavicPlural(n, "день", "дні", "днів")}`,
    daysShort: "дн.",
    vacationsTitle: "Канікули",
    addVacation: "Додати канікули",
    vacationsDesc: "Дні без уроків: віджет рахує, скільки лишилось",
    vacationPickHint: "Спершу обери перший день канікул, потім останній.",
    vacationNext: "Далі",
    vacationNamePlaceholder: "Назва, напр. Зимові канікули",
    vacationTooLong: n => `Канікули можуть тривати до ${n} днів.`,
    vacationsFull: n => `Можна додати до ${n} періодів канікул.`,
    currentWeek: n => `Зараз іде: Тиждень ${n}`,
    currentWeekHint: "Торкнись, якщо тижні переплутались",
    weekNumberLabel: n => `Тиждень ${n}`,
    nextDayPrefix: d => `Далі: ${d}`,
    todayPrefix: d => `Сьогодні: ${d}`,
    startsAt: t => `Початок о ${t}`,
    tasksTitle: "Завдання",
    examsTitle: "Екзамени",
    nextDayScheduleTitle: "Наступний день",
    avgGradeShort: g => `Ср. ${g}`,
    avgGradeFull: g => `Середній бал: ${g}`,
    noActiveTasks: "Активних завдань немає",
    noActiveTasksHint: "Усі дедлайни закрито",
    noUpcomingExams: "Запланованих екзаменів немає",
    lastGradeInfo: (subj, g) => `Останній: ${subj} (${g})`,
    tapToConfigure: "Натисни для налаштування",
    tapForCalendar: "Натисни для календаря",
    scheduleNotSet: "Розклад не заповнено",
    dueAt: (d, t) => `${d} · до ${t}`,
    overdue: "Прострочено",
    lessonsCount: n => `${n} зан.`,
    save: "Зберегти",
    cancel: "Скасувати",
    delete: "Видалити",
    edit: "Редагувати",
    add: "Додати",
    back: "Назад",
    next: "Далі",
    skip: "Пропустити",
    finish: "Завершити",
    done: "Готово",
    confirm: "Підтвердити",
    yes: "Так",
    no: "Ні",
    ok: "ОК",
    close: "Закрити",
    wizStepOf: (cur, tot) => `Крок ${cur} з ${tot}`,
    wizWelcomeTitle: "Student Planner",
    wizWelcomeDesc: "Персональний розклад занять, дедлайни завдань та календар екзаменів прямо на головному екрані iPhone.",
    wizChooseLang: "Мова інтерфейсу",
    wizStartBtn: "Почати налаштування",
    wizStudyTitle: "Інформація про навчання",
    wizStudySub: "Заповни основні дані про свій курс або групу",
    wizInstitution: "Навчальний заклад (необов'язково)",
    wizInstitutionPh: "Наприклад: Ліцей №1 або Університет",
    wizCourse: "Курс або клас (необов'язково)",
    wizCoursePh: "Наприклад: 11-А або 2 курс",
    wizGroup: "Назва групи / підгрупи",
    wizGroupPh: "Наприклад: КН-21 або Група А",
    wizDefaultRoom: "Аудиторія за замовчуванням",
    wizDefaultRoomPh: "Наприклад: 204 або B-12",
    wizSlotsCount: "Кількість занять на день",
    wizDaysTitle: "Навчальні дні",
    wizDaysSub: "Обери дні тижня, коли у тебе є заняття",
    wizDaysError: "Обери хоча б один навчальний день.",
    wizTimesTitle: "Розклад дзвінків і перерв",
    wizTimesSub: "Налаштуй початок, тривалість занять і перерви",
    wizAutoGenTimes: "Автозаповнення часу занять",
    wizAutoGenDesc: "Вкажи початок 1-ї пари та тривалість у хвилинах",
    wizFirstStart: "Початок 1-го заняття (ГГ:ХХ)",
    wizLessonDur: "Тривалість заняття (хв)",
    wizDefaultGap: "Пауза між заняттями (хв)",
    wizEditSlotTime: n => `Заняття #${n}`,
    wizStartTime: "Початок (ГГ:ХХ)",
    wizEndTime: "Завершення (ГГ:ХХ)",
    wizAddBreak: "Додати перерву",
    wizBreakAfter: n => `Після заняття #${n}`,
    wizBreakName: "Назва перерви (необов'язково)",
    wizRemoveBreak: "Видалити перерву",
    wizSubjectsTitle: "Список предметів",
    wizSubjectsSub: "Додай предмети, викладачів та кольори",
    wizAddSubject: "Додати предмет",
    wizSubjName: "Назва предмета",
    wizSubjTeacher: "Викладач (необов'язково)",
    wizSubjNote: "Нотатка / аудиторія (необов'язково)",
    wizSubjColor: "Колір предмета",
    wizSubjRequired: "Введи назву предмета.",
    wizTimetableTitle: "Тижневий розклад",
    wizTimetableSub: "Признач предмети на кожен навчальний день",
    wizCopyPrevDay: "Скопіювати з попереднього дня",
    wizClearDay: "Очистити день",
    wizEmptySlot: "Вікно (немає заняття)",
    wizSelectSubject: "Обери предмет",
    wizSummaryTitle: "Усе готово до роботи",
    wizSummarySub: "Перевір налаштування перед запуском віджета",
    wizSummaryStats: (days, slots, subjs) => `Активних днів: ${days} · Занять: ${slots} · Предметів: ${subjs}`,
    menuSubtitle: "Керування розкладом, завданнями та віджетом",
    secProfile: "Мій профіль",
    secProfileDesc: "Навчальний заклад, група, предмети та викладачі",
    secSchedule: "Розклад",
    secScheduleDesc: "Тижневий план, час дзвінків, перерви та заміни",
    secTasks: "Завдання",
    secTasksDesc: "Дедлайни, контроль виконання та прив'язка до предметів",
    secExams: "Екзамени",
    secExamsDesc: "Дати іспитів, теми, оцінки та середній бал",
    secReminders: "🔔 Нагадування",
    secRemindersDesc: "Сповіщення перед уроком, про дедлайни й екзамени",
    remindLessons: "Перед уроком",
    remindTasks: "Дедлайни завдань",
    remindTasksHint: "За годину до дедлайну або о 19:00 напередодні",
    remindExams: "Екзамени",
    remindExamsHint: "О 19:00 напередодні",
    remindOff: "Вимкнено",
    remindOn: "Увімкнено",
    remindMinutes: n => `За ${n} хв`,
    remindHelpTitle: "Не приходять сповіщення?",
    remindHelp: "Нагадування надсилає застосунок Scriptable. Якщо їх нема: Параметри → Scriptable → Сповіщення → Дозволити. Список нагадувань оновлюється, коли оновлюється віджет або ти відкриваєш скрипт.",
    remindFailed: "Не вдалося запланувати нагадування. Дозволь сповіщення: Параметри → Scriptable → Сповіщення.",
    notifLesson: (subject, n) => `${subject} через ${n} хв`,
    notifLessonBody: (time, room) => `Початок о ${time}${room ? ` · каб. ${room}` : ""}`,
    notifTask: title => `⏰ ${title}`,
    notifTaskAt: (time, subject) => `Дедлайн о ${time}${subject ? ` · ${subject}` : ""}`,
    notifTaskTomorrow: subject => `Дедлайн завтра${subject ? ` · ${subject}` : ""}`,
    notifExam: subject => `Завтра екзамен: ${subject}`,
    notifExamBody: topic => `${topic ? `Тема: ${topic}. ` : ""}Повтори головне й добре виспись 💪`,
    secPersonalization: "Персоналізація",
    secPersonalizationDesc: "Мова, тема Apple, акценти, формат часу та нічний режим",
    secData: "Дані та резервні копії",
    secDataDesc: "Експорт, імпорт, відновлення та майстер налаштування",
    secCalendarJump: "Календар на рік",
    secCalendarJumpDesc: "Обрати будь-яку дату для перегляду або події",
    returnToToday: "Повернутися на сьогодні",
    previewLargeBtn: "Попередній перегляд великого віджета",
    applyAndClose: "Готово (оновити віджет)",
    openCodeBtn: "Відкрити редактор коду",
    addTask: "Додати завдання",
    editTask: "Редагувати завдання",
    taskTitleField: "Що потрібно зробити",
    taskDueDate: "Дата здачі",
    taskDueTime: "Час здачі",
    taskSubject: "Предмет",
    taskNoSubject: "Без прив'язки до предмета",
    markCompleted: "Позначити виконаним",
    taskCompletedList: "Виконані завдання",
    clearCompleted: "Очистити виконані",
    addExam: "Додати екзамен",
    editExam: "Редагувати екзамен",
    examDate: "Дата екзамену",
    examTopic: "Тема (необов'язково)",
    examGrade: max => `Оцінка від 0 до ${max} (необов'язково)`,
    invalidGrade: max => `Оцінка має бути числом від 0 до ${max}.`,
    invalidTime: "Введи коректний час у форматі ГГ:ХХ (наприклад, 08:30).",
    exceptionsTitle: "Винятки для конкретних дат",
    exceptionsDesc: "Заміни занять або вихідні дні на конкретну дату",
    addException: "Додати зміну на дату",
    dayOffSwitch: "Зробити день вихідним (без занять)",
    overrideSlot: n => `Замінити заняття #${n}`,
    resetDateOverride: "Скасувати зміни для цієї дати",
    timeFormat: "Формат часу",
    time24h: "24-годинний (15:10)",
    time12h: "12-годинний (3:10 PM)",
    showBattery: "Показувати заряд батареї",
    nightModeRule: "Увімкнення нічного режиму",
    nightAfterClasses: "Одразу після завершення пар",
    nightFixedHour: "За фіксованою годиною (21:00–07:00)",
    morningHourLabel: "Ранковий перехід на новий день",
    bgImageLabel: "Фонове / прозоре зображення",
    bgImageSet: "Обрати фото з галереї",
    bgImageClear: "Прибрати фонове фото",
    exportClipboard: "Експортувати налаштування в буфер",
    exportFile: "Зберегти файл конфігурації (.json)",
    importClipboard: "Імпортувати налаштування з буфера",
    importFile: "Відкрити файл конфігурації (.json)",
    createBackup: "Створити резервну копію",
    restoreBackup: "Відновити з резервної копії",
    rerunWizard: "Запустити майстер налаштування знову",
    newQuarter: "🔄 Нова чверть",
    newQuarterConfirm: "Пропуски й оцінки буде скинуто, а екзамени, що вже минули або мають оцінку, видалено. Предмети, розклад і завдання залишаться. Скасувати це не можна.",
    newQuarterAction: "Скинути",
    newQuarterDone: "Готово! Нова чверть почалася, предмети й розклад на місці.",
    factoryReset: "Скинути всі налаштування",
    factoryResetConfirm: "Усі дані розкладу, завдань та екзаменів буде видалено. Продовжити?",
    exportedMsg: "Конфігурацію скопійовано в буфер обміну.",
    importedMsg: "Налаштування успішно імпортовано.",
    importErrorMsg: "Не вдалося прочитати дані. Перевір формат JSON.",
    updateScript: "🔄 Оновити скрипт",
    updateDone: "Скрипт оновлено. Закрий його й відкрий знову, щоб побачити нову версію. Розклад, завдання й оцінки на місці.",
    updateCurrent: "У тебе найновіша версія скрипту.",
    updateFailed: "Не вдалося перевірити оновлення. Перевір інтернет і спробуй пізніше.",
    updateUnavailable: "Цей скрипт не оновлюється сам. Створи віджет у боті заново, і далі оновлення приходитимуть самі.",
    updatedNotice: "✨ Скрипт оновився сам. Розклад, завдання й оцінки на місці.",
    styleLinked: "✅ Віджет під'єднано до бота: стиль з меню «🎨 Оформлення віджета» підтягуватиметься сам. Розклад збережено.",
    styleLinkFailed: "Не вдалося під'єднати стиль. Перевір інтернет і спробуй ще раз із бота.",
    backupCreatedMsg: "Резервну копію збережено.",
    backupRestoredMsg: "Дані відновлено з резервної копії.",
    noBackupMsg: "Резервну копію ще не створено.",
    runDiagnostics: "Запустити перевірку логіки (тести)",
    diagnosticsTitle: "Результати діагностики",

    // ---- v3.0: Weekly recap & stats ----
    statsTitle: "Статистика",
    statsSubtitle: "Тижневий підсумок, навантаження та цілі",
    statsWeekRecap: "Підсумок тижня",
    statsWeekNumber: n => `Тиждень ${n}`,
    statsWeekOf: (a, b) => `${a} – ${b}`,
    statsTasksDone: "Виконано завдань",
    statsTasks: "Завдання",
    statsExams: "Екзамени",
    statsLessons: "Пари",
    statsHours: "Години",
    statsLoad: "Завантаження",
    statsAvg: "Середній бал",
    statsStreak: "Серія",
    statsBusiest: "Найважчий день",
    statsFreeDays: "Вільні дні",
    statsCompletion: "Виконання",
    statsOf: (a, b) => `${a} з ${b}`,
    statsWeekGoal: "Ціль тижня",
    statsGoalReached: "Ціль виконано",
    statsGoalLeft: n => `Ще ${n} до цілі`,
    statsNextWeek: "Наступний тиждень",
    statsNextWeekValue: (l, e) => `${l} пар · ${e} екз.`,
    statsMotivationHigh: "Ти виклався на максимум. Час відпочити.",
    statsMotivationMid: "Хороший темп. Тримай баланс.",
    statsMotivationLow: "Спокійний тиждень. Є час на себе.",
    statsLoadLight: "Легкий",
    statsLoadBalanced: "Збалансований",
    statsLoadHeavy: "Щільний",
    statsLoadIntense: "Інтенсивний",
    statsNoData: "Ще немає даних за цей тиждень",
    statsTapForDetails: "Натисни для деталей",
    statsWeekendMode: "Статистика на вихідних",
    statsWeekendAuto: "Автоматично (сб–нд)",
    statsWeekendAlways: "Завжди",
    statsWeekendOff: "Вимкнено",
    statsTaskGoal: "Ціль завдань на тиждень",
    statsStudyGoal: "Ціль годин навчання",
    statsSetGoal: "Змінити цілі",
    statsGoalSaved: "Цілі збережено.",
    statsDone: "виконано",
    statsRemaining: "залишилось",
    statsOverdue: "прострочено",
    statsExamsWeek: "Екзамени цього тижня",
    statsNextExam: "Найближчий екзамен",
    statsNoExams: "Екзаменів немає",
    statsFreeWindow: "Вільне вікно",
    statsNoFreeWindow: "Вільного вікна немає",
    statsMomentumUp: n => `+${n} до минулого тижня`,
    statsMomentumDown: n => `−${n} до минулого тижня`,
    statsMomentumSame: "Як минулого тижня",
    statsTopSubject: "Найбільше пар",
    statsHeat: "Активність",
    statsWeek: "Тиждень",
    statsQuickDone: "Позначити виконаним",
    statsOpen: "Відкрити статистику",
    statsNoTasks: "Немає завдань",
    statsAllDone: "Усе виконано",
    statsKeepGoing: "Продовжуй у тому ж дусі",
    statsBreak: "Перерва",
    statsMinutes: n => `${n} хв`,
    statsHoursShort: n => `${n} год`,
    statsLessonsShort: n => `${n} пар`,
    statsExamsShort: n => `${n} екз.`,
    statsTasksShort: (a, b) => `${a}/${b}`,
    statsGoal: "Ціль",
    statsStreakShort: "Серія",
    statsLoadShort: "Навантаження",
    statsWeekLoad: "Навантаження тижня",
    statsBestDay: "Найактивніший день",
    statsFreeDaysCount: n => `${n} вільн.`,
    statsEmptyWeek: "Тиждень без пар",
    statsNextSchool: "Далі навчання",
    statsTaskRate: "Виконання завдань",
    statsExamAvg: "Середній бал",
    statsNoGrades: "Ще немає оцінок",
    statsWeekOverview: "Огляд тижня",
    statsToday: "Сьогодні",
    statsTomorrow: "Завтра",
    statsNow: "Зараз",
    statsUntil: time => `до ${time}`,
    statsIn: time => `через ${time}`,
    statsTaskCompleted: "Завдання виконано",
    statsTaskAlreadyDone: "Це завдання вже виконано",
    statsWeekSummary: "Підсумок",
    statsProgress: "Прогрес",
    statsGreat: "Чудово",
    statsGood: "Добре",
    statsLow: "Повільно",
    statsStreakLabel: "Днів поспіль",
    statsWeekGoalShort: "Ціль",
    statsStudyGoalShort: "Години",
    statsRecapHint: "Натисни, щоб відкрити статистику",
    statsWeekendBadge: "ВИХІДНІ",
    statsFreeWindowNow: "Вільне вікно",
    statsNextLesson: "Наступна пара",
    statsNoSchedule: "Розклад не заповнено",
    statsRestoreTask: "Повернути в активні",
    statsTaskRestored: "Завдання знову активне",
    statsWeekendRecap: "Тижневий підсумок",
    statsDays: "днів",
    statsFocus: "Фокус тижня",
    birthdayGreeting: name => `З Днем народження, ${name}! 🎉`,
    birthdayGreetingNoName: "З Днем народження! 🎉",
    birthdayAge: years => `${years} ${years % 10 === 1 && years % 100 !== 11 ? "рік" : (years % 10 >= 2 && years % 10 <= 4 && (years % 100 < 12 || years % 100 > 14) ? "роки" : "років")}`,
    profileName: "Твоє ім'я",
    profileNamePh: "Наприклад, Олена",
    birthdayTitle: "День народження",
    birthdayPh: "РРРР-ММ-ДД або ДД.ММ",
    birthdayHint: "Показує привітання у віджеті саме цього дня.",
    celebrationTitle: "Привітання з днем народження",
    celebrationShowAge: "Показувати вік",
    lockScreenTitle: "Екран блокування",
    lockBlockNextLesson: "Найближча пара",
    lockBlockTimer: "Таймер до кінця",
    lockBlockDaySchedule: "Розклад на день",
    lockBlockCustomText: "Власний текст",
    lockBlockDate: "Дата",
    lockCustomTextTitle: "Текст на екрані блокування",
    lockCustomTextPh: "Наприклад: не забудь зошит",
    layoutMaxBlocks: "Блоків у колонці"
  },

  ru: {
    langName: "Русский",
    weekdaysFull: ["Воскресенье", "Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота"],
    weekdaysShort: ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"],
    monthsShort: ["янв.", "фев.", "мар.", "апр.", "мая", "июн.", "июл.", "авг.", "сен.", "окт.", "ноя.", "дек."],
    monthsFull: ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"],
    colors: {
      sky: "Небесный", emerald: "Изумрудный", violet: "Фиолетовый", amber: "Янтарный",
      rose: "Розовый", orange: "Оранжевый", teal: "Бирюзовый", purple: "Пурпурный",
      blue: "Синий", lime: "Лаймовый"
    },
    themes: {
      system: "Автоматическая (iOS)",
      minimal_light: "Минимальная светлая",
      minimal_dark: "Минимальная тёмная",
      oled: "Чистый OLED",
      swiss_grid: "Швейцарская сетка",
      aurora: "Aurora Glass",
      sunset: "Sunset Glass",
      mint: "Mint Breeze",
      paper: "Тёплая бумага",
      sakura: "Сакура",
      nord: "Северный холод",
      cyber: "Кибер-неон",
      matrix: "Матрица",
      rgb_gamer: "RGB геймер",
      ocean: "Глубокий океан",
      solaris: "Солярис",
      latte: "Эспрессо латте",
      light: "Apple Light",
      dark: "Apple Dark",
      graphite: "Graphite"
    },
    accents: {
      blue: "Синий Apple", indigo: "Индиго", emerald: "Зелёный",
      amber: "Оранжевый", rose: "Малиновый", teal: "Голубой"
    },
    layoutTitle: "Макет виджетов",
    layoutHero: "Главная карточка",
    layoutHeroRing: "Полная + кольцо",
    layoutHeroCompact: "Компактная строка",
    layoutHeroMinimal: "Минимальный текст",
    layoutHeroHidden: "Скрыть",
    layoutStatsRow: "Полоса 3 показателей",
    layoutBlocksTitle: "Окна виджета",
    layoutBreaks: "Показывать перемены",
    layoutRooms: "Показывать кабинеты",
    layoutTeachers: "Показывать преподавателей",
    layoutFooter: "Нижняя строка статуса",
    layoutLessons: "Сколько уроков показывать",
    layoutLessonsAuto: "Авто (по размеру)",
    layoutLessonsOne: "1 урок",
    layoutLessonsTwo: "2 урока",
    layoutLessonsAll: "Все уроки",
    layoutWidgetSize: "Профиль виджета",
    layoutSizeAuto: "Авто",
    layoutSize2x2: "2×2 · компактный",
    layoutSize4x2: "4×2 · строка",
    layoutSize4x4: "4×4 · большой",
    layoutSize4x6: "4×6 · максимум",
    layoutSizeProfileHint: "Профиль задаёт плотность содержимого; физический размер выбирается на главном экране iPhone.",
    layoutCardRadius: "Скругление карточек",
    layoutRadiusSharp: "Острые",
    layoutRadiusRounded: "Скруглённые",
    layoutRadiusPill: "Пилюля",
    layoutBgStyle: "Фон",
    layoutBgClean: "Чистый",
    layoutBgGlow: "Aurora свечение",
    layoutOn: "Вкл.",
    layoutOff: "Выкл.",
    layoutLeft: "Левая",
    layoutRight: "Правая",
    layoutMoveUp: "Вверх",
    layoutMoveDown: "Вниз",
    layoutReorderLeft: "Порядок левой колонки",
    layoutReorderRight: "Порядок правой колонки",
    statsLessonsLeft: "Осталось",
    statsGpa: "Средний балл",
    statsAttendance: "Посещаемость",
    statsAbsent: "Пропуски",
    statsRequiredGrade: n => `Дальше нужно ${n}`,
    statsAttendanceRate: (present, total) => `${present}/${total} присутствий`,
    attendanceMenu: "Посещаемость предметов",
    subjectLinks: "Ссылки и заметки предметов",
    subjectLinksEmpty: "Ссылок и заметок пока нет",
    subjectLinkOpen: "Открыть ссылку",
    subjectNote: "Заметка",
    wizSubjUrl: "Ссылка (Zoom / Classroom / другое)",
    attendancePresent: "Отметить присутствие",
    attendanceAbsent: "Добавить пропуск",
    attendanceUndoPresent: "Отменить присутствие",
    attendanceUndoAbsent: "Отменить пропуск",
    attendanceSafeLimit: "Безопасный лимит пропусков",
    attendanceWarning: n => `Внимание: уже ${n} пропусков, безопасный лимит превышен.`,
    gpaTargetPrompt: max => `Целевой средний балл (до ${max})`,
    gradeScaleTitle: "Шкала оценок",
    gradeScaleConvert: "Пересчитать уже поставленные оценки и цель под новую шкалу?",
    gradeScaleConvertYes: "Пересчитать",
    gradeScaleConvertNo: "Оставить как есть",
    blocks: {
      timeline: "Расписание",
      tasks: "Задания",
      exams: "Экзамены",
      next_day: "Следующий день",
      free_windows: "Свободные окна"
    },
    today: "Сегодня",
    tomorrow: "Завтра",
    yesterday: "Вчера",
    inDays: n => `через ${n} дн.`,
    daysAgo: n => `${n} дн. назад`,
    badgeNow: end => `ДО ${end}`,
    badgeBreak: end => `ПЕРЕРЫВ · ${end}`,
    badgeBefore: start => `В ${start}`,
    badgeDone: "ЗАВЕРШЕНО",
    badgeDayOff: "ВЫХОДНОЙ",
    badgeNight: "НОЧЬ",
    defaultPlannerTitle: "Student Planner",
    lessonNum: n => `Занятие #${n}`,
    firstLessonNum: n => `1-е занятие #${n}`,
    breakTitle: "Перерыв",
    breakNext: n => `Перерыв · далее #${n}`,
    roomShort: r => `Каб. ${r}`,
    classesFinished: "Занятия завершены",
    freeDayTitle: "Свободный день",
    freeDaySubtitle: "Сегодня занятий по расписанию нет",
    badgeVacation: "КАНИКУЛЫ",
    vacationDefault: "Каникулы",
    vacationDaysLeft: n => `ещё ${n} ${slavicPlural(n, "день", "дня", "дней")}`,
    vacationLastDay: "последний день каникул",
    vacationLength: n => `${n} ${slavicPlural(n, "день", "дня", "дней")}`,
    daysShort: "дн.",
    vacationsTitle: "Каникулы",
    addVacation: "Добавить каникулы",
    vacationsDesc: "Дни без уроков: виджет считает, сколько осталось",
    vacationPickHint: "Сначала выбери первый день каникул, потом последний.",
    vacationNext: "Далее",
    vacationNamePlaceholder: "Название, напр. Зимние каникулы",
    vacationTooLong: n => `Каникулы могут длиться до ${n} дней.`,
    vacationsFull: n => `Можно добавить до ${n} периодов каникул.`,
    currentWeek: n => `Сейчас идёт: Неделя ${n}`,
    currentWeekHint: "Нажми, если недели перепутались",
    weekNumberLabel: n => `Неделя ${n}`,
    nextDayPrefix: d => `Далее: ${d}`,
    todayPrefix: d => `Сегодня: ${d}`,
    startsAt: t => `Начало в ${t}`,
    tasksTitle: "Задания",
    examsTitle: "Экзамены",
    nextDayScheduleTitle: "Следующий день",
    avgGradeShort: g => `Ср. ${g}`,
    avgGradeFull: g => `Средний балл: ${g}`,
    noActiveTasks: "Активных заданий нет",
    noActiveTasksHint: "Все дедлайны закрыты",
    noUpcomingExams: "Запланированных экзаменов нет",
    lastGradeInfo: (subj, g) => `Последний: ${subj} (${g})`,
    tapToConfigure: "Нажми для настройки",
    tapForCalendar: "Нажми для календаря",
    scheduleNotSet: "Расписание не заполнено",
    dueAt: (d, t) => `${d} · до ${t}`,
    overdue: "Просрочено",
    lessonsCount: n => `${n} зан.`,
    save: "Сохранить",
    cancel: "Отмена",
    delete: "Удалить",
    edit: "Редактировать",
    add: "Добавить",
    back: "Назад",
    next: "Далее",
    skip: "Пропустить",
    finish: "Завершить",
    done: "Готово",
    confirm: "Подтвердить",
    yes: "Да",
    no: "Нет",
    ok: "ОК",
    close: "Закрыть",
    wizStepOf: (cur, tot) => `Шаг ${cur} из ${tot}`,
    wizWelcomeTitle: "Student Planner",
    wizWelcomeDesc: "Персональное расписание занятий, дедлайны заданий и календарь экзаменов прямо на главном экране iPhone.",
    wizChooseLang: "Язык интерфейса",
    wizStartBtn: "Начать настройку",
    wizStudyTitle: "Информация об учёбе",
    wizStudySub: "Заполни основные данные о своём курсе или группе",
    wizInstitution: "Учебное заведение (необязательно)",
    wizInstitutionPh: "Например: Лицей №1 или Университет",
    wizCourse: "Курс или класс (необязательно)",
    wizCoursePh: "Например: 11-А или 2 курс",
    wizGroup: "Название группы / подгруппы",
    wizGroupPh: "Например: КН-21 или Группа А",
    wizDefaultRoom: "Аудитория по умолчанию",
    wizDefaultRoomPh: "Например: 204 или B-12",
    wizSlotsCount: "Количество занятий в день",
    wizDaysTitle: "Учебные дни",
    wizDaysSub: "Выбери дни недели, когда у тебя есть занятия",
    wizDaysError: "Выбери хотя бы один учебный день.",
    wizTimesTitle: "Расписание звонков и перемен",
    wizTimesSub: "Настрой начало, длительность занятий и перемены",
    wizAutoGenTimes: "Автозаполнение времени занятий",
    wizAutoGenDesc: "Укажи начало 1-й пары и длительность в минутах",
    wizFirstStart: "Начало 1-го занятия (ЧЧ:ММ)",
    wizLessonDur: "Длительность занятия (мин)",
    wizDefaultGap: "Пауза между занятиями (мин)",
    wizEditSlotTime: n => `Занятие #${n}`,
    wizStartTime: "Начало (ЧЧ:ММ)",
    wizEndTime: "Окончание (ЧЧ:ММ)",
    wizAddBreak: "Добавить перемену",
    wizBreakAfter: n => `После занятия #${n}`,
    wizBreakName: "Название перемены (необязательно)",
    wizRemoveBreak: "Удалить перемену",
    wizSubjectsTitle: "Список предметов",
    wizSubjectsSub: "Добавь предметы, преподавателей и цвета",
    wizAddSubject: "Добавить предмет",
    wizSubjName: "Название предмета",
    wizSubjTeacher: "Преподаватель (необязательно)",
    wizSubjNote: "Заметка / аудитория (необязательно)",
    wizSubjColor: "Цвет предмета",
    wizSubjRequired: "Введи название предмета.",
    wizTimetableTitle: "Расписание на неделю",
    wizTimetableSub: "Назначь предметы на каждый учебный день",
    wizCopyPrevDay: "Скопировать с предыдущего дня",
    wizClearDay: "Очистить день",
    wizEmptySlot: "Окно (нет занятия)",
    wizSelectSubject: "Выбери предмет",
    wizSummaryTitle: "Всё готово к работе",
    wizSummarySub: "Проверь настройки перед запуском виджета",
    wizSummaryStats: (days, slots, subjs) => `Активных дней: ${days} · Занятий: ${slots} · Предметов: ${subjs}`,
    menuSubtitle: "Управление расписанием, заданиями и виджетом",
    secProfile: "Мой профиль",
    secProfileDesc: "Учебное заведение, группа, предметы и преподаватели",
    secSchedule: "Расписание",
    secScheduleDesc: "Недельный план, время звонков, перемены и замены",
    secTasks: "Задания",
    secTasksDesc: "Дедлайны, контроль выполнения и привязка к предметам",
    secExams: "Экзамены",
    secExamsDesc: "Даты экзаменов, темы, оценки и средний балл",
    secReminders: "🔔 Напоминания",
    secRemindersDesc: "Уведомления перед уроком, о дедлайнах и экзаменах",
    remindLessons: "Перед уроком",
    remindTasks: "Дедлайны заданий",
    remindTasksHint: "За час до дедлайна или в 19:00 накануне",
    remindExams: "Экзамены",
    remindExamsHint: "В 19:00 накануне",
    remindOff: "Выключено",
    remindOn: "Включено",
    remindMinutes: n => `За ${n} мин`,
    remindHelpTitle: "Не приходят уведомления?",
    remindHelp: "Напоминания присылает приложение Scriptable. Если их нет: Настройки → Scriptable → Уведомления → Разрешить. Список напоминаний обновляется, когда обновляется виджет или ты открываешь скрипт.",
    remindFailed: "Не получилось запланировать напоминания. Разреши уведомления: Настройки → Scriptable → Уведомления.",
    notifLesson: (subject, n) => `${subject} через ${n} мин`,
    notifLessonBody: (time, room) => `Начало в ${time}${room ? ` · каб. ${room}` : ""}`,
    notifTask: title => `⏰ ${title}`,
    notifTaskAt: (time, subject) => `Дедлайн в ${time}${subject ? ` · ${subject}` : ""}`,
    notifTaskTomorrow: subject => `Дедлайн завтра${subject ? ` · ${subject}` : ""}`,
    notifExam: subject => `Завтра экзамен: ${subject}`,
    notifExamBody: topic => `${topic ? `Тема: ${topic}. ` : ""}Повтори главное и хорошо выспись 💪`,
    secPersonalization: "Персонализация",
    secPersonalizationDesc: "Язык, тема Apple, акценты, формат времени и ночной режим",
    secData: "Данные и резервные копии",
    secDataDesc: "Экспорт, импорт, восстановление и мастер настройки",
    secCalendarJump: "Календарь на год",
    secCalendarJumpDesc: "Выбрать любую дату для просмотра или события",
    returnToToday: "Вернуться к сегодня",
    previewLargeBtn: "Предпросмотр большого виджета",
    applyAndClose: "Готово (обновить виджет)",
    openCodeBtn: "Открыть редактор кода",
    addTask: "Добавить задание",
    editTask: "Редактировать задание",
    taskTitleField: "Что нужно сделать",
    taskDueDate: "Дата сдачи",
    taskDueTime: "Время сдачи",
    taskSubject: "Предмет",
    taskNoSubject: "Без привязки к предмету",
    markCompleted: "Отметить выполненным",
    taskCompletedList: "Выполненные задания",
    clearCompleted: "Очистить выполненные",
    addExam: "Добавить экзамен",
    editExam: "Редактировать экзамен",
    examDate: "Дата экзамена",
    examTopic: "Тема (необязательно)",
    examGrade: max => `Оценка от 0 до ${max} (необязательно)`,
    invalidGrade: max => `Оценка должна быть числом от 0 до ${max}.`,
    invalidTime: "Введи корректное время в формате ЧЧ:ММ (например, 08:30).",
    exceptionsTitle: "Исключения для конкретных дат",
    exceptionsDesc: "Замены занятий или выходные дни на конкретную дату",
    addException: "Добавить изменение на дату",
    dayOffSwitch: "Сделать день выходным (без занятий)",
    overrideSlot: n => `Заменить занятие #${n}`,
    resetDateOverride: "Отменить изменения для этой даты",
    timeFormat: "Формат времени",
    time24h: "24-часовой (15:10)",
    time12h: "12-часовой (3:10 PM)",
    showBattery: "Показывать заряд батареи",
    nightModeRule: "Включение ночного режима",
    nightAfterClasses: "Сразу после окончания пар",
    nightFixedHour: "По фиксированному часу (21:00–07:00)",
    morningHourLabel: "Утренний переход на новый день",
    bgImageLabel: "Фоновое / прозрачное изображение",
    bgImageSet: "Выбрать фото из галереи",
    bgImageClear: "Убрать фоновое фото",
    exportClipboard: "Экспортировать настройки в буфер",
    exportFile: "Сохранить файл конфигурации (.json)",
    importClipboard: "Импортировать настройки из буфера",
    importFile: "Открыть файл конфигурации (.json)",
    createBackup: "Создать резервную копию",
    restoreBackup: "Восстановить из резервной копии",
    rerunWizard: "Запустить мастер настройки снова",
    newQuarter: "🔄 Новая четверть",
    newQuarterConfirm: "Пропуски и оценки будут сброшены, а прошедшие экзамены и экзамены с оценкой удалены. Предметы, расписание и задания останутся. Отменить это нельзя.",
    newQuarterAction: "Сбросить",
    newQuarterDone: "Готово! Новая четверть началась, предметы и расписание на месте.",
    factoryReset: "Сбросить все настройки",
    factoryResetConfirm: "Все данные расписания, заданий и экзаменов будут удалены. Продолжить?",
    exportedMsg: "Конфигурация скопирована в буфер обмена.",
    importedMsg: "Настройки успешно импортированы.",
    importErrorMsg: "Не удалось прочитать данные. Проверь формат JSON.",
    updateScript: "🔄 Обновить скрипт",
    updateDone: "Скрипт обновлён. Закрой его и открой снова, чтобы увидеть новую версию. Расписание, задания и оценки на месте.",
    updateCurrent: "У тебя самая новая версия скрипта.",
    updateFailed: "Не удалось проверить обновление. Проверь интернет и попробуй позже.",
    updateUnavailable: "Этот скрипт не обновляется сам. Создай виджет в боте заново, и дальше обновления будут приходить сами.",
    updatedNotice: "✨ Скрипт обновился сам. Расписание, задания и оценки на месте.",
    styleLinked: "✅ Виджет подключён к боту: стиль из меню «🎨 Оформление виджета» будет подтягиваться сам. Расписание сохранено.",
    styleLinkFailed: "Не удалось подключить стиль. Проверь интернет и попробуй ещё раз из бота.",
    backupCreatedMsg: "Резервная копия сохранена.",
    backupRestoredMsg: "Данные восстановлены из резервной копии.",
    noBackupMsg: "Резервная копия ещё не создана.",
    runDiagnostics: "Запустить проверку логики (тесты)",
    diagnosticsTitle: "Результаты диагностики",
    statsTitle: "Статистика",
    statsSubtitle: "Недельный итог, нагрузка и цели",
    statsWeekRecap: "Итог недели",
    statsWeekNumber: n => `Неделя ${n}`,
    statsWeekOf: (a, b) => `${a} – ${b}`,
    statsTasksDone: "Выполнено заданий",
    statsTasks: "Задания",
    statsExams: "Экзамены",
    statsLessons: "Пары",
    statsHours: "Часы",
    statsLoad: "Нагрузка",
    statsAvg: "Средний балл",
    statsStreak: "Серия",
    statsBusiest: "Самый тяжёлый день",
    statsFreeDays: "Свободные дни",
    statsCompletion: "Выполнение",
    statsOf: (a, b) => `${a} из ${b}`,
    statsWeekGoal: "Цель недели",
    statsGoalReached: "Цель выполнена",
    statsGoalLeft: n => `Ещё ${n} до цели`,
    statsNextWeek: "Следующая неделя",
    statsNextWeekValue: (l, e) => `${l} пар · ${e} экз.`,
    statsMotivationHigh: "Ты выложился по максимуму. Время отдохнуть.",
    statsMotivationMid: "Хороший темп. Держи баланс.",
    statsMotivationLow: "Спокойная неделя. Есть время на себя.",
    statsLoadLight: "Лёгкая",
    statsLoadBalanced: "Сбалансированная",
    statsLoadHeavy: "Плотная",
    statsLoadIntense: "Интенсивная",
    statsNoData: "Пока нет данных за эту неделю",
    statsTapForDetails: "Нажми для деталей",
    statsWeekendMode: "Статистика на выходных",
    statsWeekendAuto: "Автоматически (сб–вс)",
    statsWeekendAlways: "Всегда",
    statsWeekendOff: "Выключено",
    statsTaskGoal: "Цель заданий на неделю",
    statsStudyGoal: "Цель часов учёбы",
    statsSetGoal: "Изменить цели",
    statsGoalSaved: "Цели сохранены.",
    statsDone: "выполнено",
    statsRemaining: "осталось",
    statsOverdue: "просрочено",
    statsExamsWeek: "Экзамены этой недели",
    statsNextExam: "Ближайший экзамен",
    statsNoExams: "Экзаменов нет",
    statsFreeWindow: "Свободное окно",
    statsNoFreeWindow: "Свободного окна нет",
    statsMomentumUp: n => `+${n} к прошлой неделе`,
    statsMomentumDown: n => `−${n} к прошлой неделе`,
    statsMomentumSame: "Как на прошлой неделе",
    statsTopSubject: "Больше всего пар",
    statsHeat: "Активность",
    statsWeek: "Неделя",
    statsQuickDone: "Отметить выполненным",
    statsOpen: "Открыть статистику",
    statsNoTasks: "Нет заданий",
    statsAllDone: "Всё выполнено",
    statsKeepGoing: "Продолжай в том же духе",
    statsBreak: "Перерыв",
    statsMinutes: n => `${n} мин`,
    statsHoursShort: n => `${n} ч`,
    statsLessonsShort: n => `${n} пар`,
    statsExamsShort: n => `${n} экз.`,
    statsTasksShort: (a, b) => `${a}/${b}`,
    statsGoal: "Цель",
    statsStreakShort: "Серия",
    statsLoadShort: "Нагрузка",
    statsWeekLoad: "Нагрузка недели",
    statsBestDay: "Самый активный день",
    statsFreeDaysCount: n => `${n} своб.`,
    statsEmptyWeek: "Неделя без пар",
    statsNextSchool: "Далее учёба",
    statsTaskRate: "Выполнение заданий",
    statsExamAvg: "Средний балл",
    statsNoGrades: "Пока нет оценок",
    statsWeekOverview: "Обзор недели",
    statsToday: "Сегодня",
    statsTomorrow: "Завтра",
    statsNow: "Сейчас",
    statsUntil: time => `до ${time}`,
    statsIn: time => `через ${time}`,
    statsTaskCompleted: "Задание выполнено",
    statsTaskAlreadyDone: "Это задание уже выполнено",
    statsWeekSummary: "Итог",
    statsProgress: "Прогресс",
    statsGreat: "Отлично",
    statsGood: "Хорошо",
    statsLow: "Медленно",
    statsStreakLabel: "Дней подряд",
    statsWeekGoalShort: "Цель",
    statsStudyGoalShort: "Часы",
    statsRecapHint: "Нажми, чтобы открыть статистику",
    statsWeekendBadge: "ВЫХОДНЫЕ",
    statsFreeWindowNow: "Свободное окно",
    statsNextLesson: "Следующая пара",
    statsNoSchedule: "Расписание не заполнено",
    statsRestoreTask: "Вернуть в активные",
    statsTaskRestored: "Задание снова активно",
    statsWeekendRecap: "Итог выходных",
    statsDays: "дней",
    statsFocus: "Фокус недели",
    birthdayGreeting: name => `С Днём рождения, ${name}! 🎉`,
    birthdayGreetingNoName: "С Днём рождения! 🎉",
    birthdayAge: years => `${years} ${years % 10 === 1 && years % 100 !== 11 ? "год" : (years % 10 >= 2 && years % 10 <= 4 && (years % 100 < 12 || years % 100 > 14) ? "года" : "лет")}`,
    profileName: "Твоё имя",
    profileNamePh: "Например, Елена",
    birthdayTitle: "День рождения",
    birthdayPh: "ГГГГ-ММ-ДД или ДД.ММ",
    birthdayHint: "Показывает поздравление в виджете именно в этот день.",
    celebrationTitle: "Поздравление с днём рождения",
    celebrationShowAge: "Показывать возраст",
    lockScreenTitle: "Экран блокировки",
    lockBlockNextLesson: "Ближайшая пара",
    lockBlockTimer: "Таймер до конца",
    lockBlockDaySchedule: "Расписание на день",
    lockBlockCustomText: "Свой текст",
    lockBlockDate: "Дата",
    lockCustomTextTitle: "Текст на экране блокировки",
    lockCustomTextPh: "Например: не забудь тетрадь",
    layoutMaxBlocks: "Блоков в колонке"
  },

  en: {
    langName: "English",
    weekdaysFull: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
    weekdaysShort: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    monthsShort: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    monthsFull: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    colors: {
      sky: "Sky", emerald: "Emerald", violet: "Violet", amber: "Amber",
      rose: "Rose", orange: "Orange", teal: "Teal", purple: "Purple",
      blue: "Blue", lime: "Lime"
    },
    themes: {
      system: "Automatic (iOS)",
      minimal_light: "Minimal Light",
      minimal_dark: "Minimal Dark",
      oled: "Pure OLED",
      swiss_grid: "Swiss Grid",
      aurora: "Aurora Glass",
      sunset: "Sunset Glass",
      mint: "Mint Breeze",
      paper: "Warm Paper",
      sakura: "Sakura",
      nord: "Nordic Frost",
      cyber: "Cyber Neon",
      matrix: "Matrix",
      rgb_gamer: "RGB Gamer",
      ocean: "Deep Ocean",
      solaris: "Solaris",
      latte: "Espresso Latte",
      light: "Apple Light",
      dark: "Apple Dark",
      graphite: "Graphite"
    },
    accents: {
      blue: "Apple Blue", indigo: "Indigo", emerald: "Green",
      amber: "Orange", rose: "Crimson", teal: "Cyan"
    },
    layoutTitle: "Widget layout",
    layoutHero: "Hero card",
    layoutHeroRing: "Full + Ring",
    layoutHeroCompact: "Compact bar",
    layoutHeroMinimal: "Minimal text",
    layoutHeroHidden: "Hidden",
    layoutStatsRow: "3-tile stats strip",
    layoutBlocksTitle: "Widget blocks",
    layoutBreaks: "Show breaks",
    layoutRooms: "Show rooms",
    layoutTeachers: "Show teachers",
    layoutFooter: "Bottom status bar",
    layoutLessons: "Lessons to show",
    layoutLessonsAuto: "Auto (by size)",
    layoutLessonsOne: "1 lesson",
    layoutLessonsTwo: "2 lessons",
    layoutLessonsAll: "All lessons",
    layoutWidgetSize: "Widget profile",
    layoutSizeAuto: "Auto",
    layoutSize2x2: "2×2 · compact",
    layoutSize4x2: "4×2 · wide",
    layoutSize4x4: "4×4 · large",
    layoutSize4x6: "4×6 · maximum",
    layoutSizeProfileHint: "This profile controls content density; choose the physical widget size on the iPhone Home Screen.",
    layoutCardRadius: "Card corners",
    layoutRadiusSharp: "Sharp",
    layoutRadiusRounded: "Rounded",
    layoutRadiusPill: "Pill",
    layoutBgStyle: "Background",
    layoutBgClean: "Clean",
    layoutBgGlow: "Aurora glow",
    layoutOn: "On",
    layoutOff: "Off",
    layoutLeft: "Left",
    layoutRight: "Right",
    layoutMoveUp: "Up",
    layoutMoveDown: "Down",
    layoutReorderLeft: "Reorder left column",
    layoutReorderRight: "Reorder right column",
    statsLessonsLeft: "Left",
    statsGpa: "Average grade",
    statsAttendance: "Attendance",
    statsAbsent: "Missed",
    statsRequiredGrade: n => `Next grade: ${n}`,
    statsAttendanceRate: (present, total) => `${present}/${total} attended`,
    attendanceMenu: "Subject attendance",
    subjectLinks: "Subject links & notes",
    subjectLinksEmpty: "No subject links or notes yet",
    subjectLinkOpen: "Open link",
    subjectNote: "Note",
    wizSubjUrl: "Link (Zoom / Classroom / other)",
    attendancePresent: "Mark present",
    attendanceAbsent: "Add absence",
    attendanceUndoPresent: "Undo attendance",
    attendanceUndoAbsent: "Undo absence",
    attendanceSafeLimit: "Safe missed-class limit",
    attendanceWarning: n => `Warning: ${n} missed classes; the safe limit has been reached.`,
    gpaTargetPrompt: max => `Target average grade (up to ${max})`,
    gradeScaleTitle: "Grading scale",
    gradeScaleConvert: "Convert the grades you already have and the target to the new scale?",
    gradeScaleConvertYes: "Convert",
    gradeScaleConvertNo: "Keep as they are",
    blocks: {
      timeline: "Schedule",
      tasks: "Tasks",
      exams: "Exams",
      next_day: "Next day",
      free_windows: "Free windows"
    },
    today: "Today",
    tomorrow: "Tomorrow",
    yesterday: "Yesterday",
    inDays: n => `in ${n} d.`,
    daysAgo: n => `${n} d. ago`,
    badgeNow: end => `UNTIL ${end}`,
    badgeBreak: end => `BREAK · ${end}`,
    badgeBefore: start => `AT ${start}`,
    badgeDone: "FINISHED",
    badgeDayOff: "DAY OFF",
    badgeNight: "NIGHT",
    defaultPlannerTitle: "Student Planner",
    lessonNum: n => `Lesson #${n}`,
    firstLessonNum: n => `1st lesson #${n}`,
    breakTitle: "Break",
    breakNext: n => `Break · next #${n}`,
    roomShort: r => `Room ${r}`,
    classesFinished: "Classes finished",
    freeDayTitle: "Free day",
    freeDaySubtitle: "No classes scheduled today",
    badgeVacation: "HOLIDAYS",
    vacationDefault: "Holidays",
    vacationDaysLeft: n => `${n} ${n === 1 ? "day" : "days"} left`,
    vacationLastDay: "last day of the holidays",
    vacationLength: n => `${n} ${n === 1 ? "day" : "days"}`,
    daysShort: "d",
    vacationsTitle: "Holidays",
    addVacation: "Add holidays",
    vacationsDesc: "Days without classes; the widget counts down",
    vacationPickHint: "Pick the first day of the holidays, then the last one.",
    vacationNext: "Next",
    vacationNamePlaceholder: "Name, e.g. Winter holidays",
    vacationTooLong: n => `Holidays can last up to ${n} days.`,
    vacationsFull: n => `You can add up to ${n} holiday periods.`,
    currentWeek: n => `This week: Week ${n}`,
    currentWeekHint: "Tap if the weeks are mixed up",
    weekNumberLabel: n => `Week ${n}`,
    nextDayPrefix: d => `Next: ${d}`,
    todayPrefix: d => `Today: ${d}`,
    startsAt: t => `Starts at ${t}`,
    tasksTitle: "Tasks",
    examsTitle: "Exams",
    nextDayScheduleTitle: "Next day",
    avgGradeShort: g => `Avg. ${g}`,
    avgGradeFull: g => `Average grade: ${g}`,
    noActiveTasks: "No active tasks",
    noActiveTasksHint: "All deadlines cleared",
    noUpcomingExams: "No upcoming exams",
    lastGradeInfo: (subj, g) => `Latest: ${subj} (${g})`,
    tapToConfigure: "Tap to configure",
    tapForCalendar: "Tap for calendar",
    scheduleNotSet: "Schedule not set",
    dueAt: (d, t) => `${d} · by ${t}`,
    overdue: "Overdue",
    lessonsCount: n => `${n} lessons`,
    save: "Save",
    cancel: "Cancel",
    delete: "Delete",
    edit: "Edit",
    add: "Add",
    back: "Back",
    next: "Next",
    skip: "Skip",
    finish: "Finish",
    done: "Done",
    confirm: "Confirm",
    yes: "Yes",
    no: "No",
    ok: "OK",
    close: "Close",
    wizStepOf: (cur, tot) => `Step ${cur} of ${tot}`,
    wizWelcomeTitle: "Student Planner",
    wizWelcomeDesc: "Your class schedule, task deadlines and exam calendar right on your iPhone Home Screen.",
    wizChooseLang: "Interface language",
    wizStartBtn: "Start setup",
    wizStudyTitle: "Study information",
    wizStudySub: "Fill in the basics about your course or group",
    wizInstitution: "School / university (optional)",
    wizInstitutionPh: "E.g. High School #1 or University",
    wizCourse: "Year or grade (optional)",
    wizCoursePh: "E.g. 11-A or Year 2",
    wizGroup: "Group / class name",
    wizGroupPh: "E.g. CS-21 or Group A",
    wizDefaultRoom: "Default room",
    wizDefaultRoomPh: "E.g. 204 or B-12",
    wizSlotsCount: "Classes per day",
    wizDaysTitle: "Study days",
    wizDaysSub: "Select the days of the week when you have classes",
    wizDaysError: "Select at least one study day.",
    wizTimesTitle: "Bell schedule & breaks",
    wizTimesSub: "Set the start time, lesson length and breaks",
    wizAutoGenTimes: "Auto-fill lesson times",
    wizAutoGenDesc: "Enter the first lesson start time and its duration in minutes",
    wizFirstStart: "First lesson start (HH:MM)",
    wizLessonDur: "Lesson duration (min)",
    wizDefaultGap: "Break between lessons (min)",
    wizEditSlotTime: n => `Lesson #${n}`,
    wizStartTime: "Start (HH:MM)",
    wizEndTime: "End (HH:MM)",
    wizAddBreak: "Add break",
    wizBreakAfter: n => `After lesson #${n}`,
    wizBreakName: "Break name (optional)",
    wizRemoveBreak: "Remove break",
    wizSubjectsTitle: "Subjects",
    wizSubjectsSub: "Add subjects, teachers and colors",
    wizAddSubject: "Add subject",
    wizSubjName: "Subject name",
    wizSubjTeacher: "Teacher (optional)",
    wizSubjNote: "Note / room (optional)",
    wizSubjColor: "Subject color",
    wizSubjRequired: "Enter a subject name.",
    wizTimetableTitle: "Weekly timetable",
    wizTimetableSub: "Assign subjects to each study day",
    wizCopyPrevDay: "Copy from previous day",
    wizClearDay: "Clear day",
    wizEmptySlot: "Free slot (no class)",
    wizSelectSubject: "Select subject",
    wizSummaryTitle: "All set",
    wizSummarySub: "Review your settings before launching the widget",
    wizSummaryStats: (days, slots, subjs) => `Active days: ${days} · Lessons: ${slots} · Subjects: ${subjs}`,
    menuSubtitle: "Manage schedule, tasks and widget",
    secProfile: "My profile",
    secProfileDesc: "School, group, subjects and teachers",
    secSchedule: "Schedule",
    secScheduleDesc: "Weekly plan, bell times, breaks and changes",
    secTasks: "Tasks",
    secTasksDesc: "Deadlines, completion status and subject links",
    secExams: "Exams",
    secExamsDesc: "Exam dates, topics, grades and average",
    secReminders: "🔔 Reminders",
    secRemindersDesc: "Notifications before lessons, deadlines and exams",
    remindLessons: "Before a lesson",
    remindTasks: "Task deadlines",
    remindTasksHint: "An hour before the deadline, or at 19:00 the day before",
    remindExams: "Exams",
    remindExamsHint: "At 19:00 the day before",
    remindOff: "Off",
    remindOn: "On",
    remindMinutes: n => `${n} min before`,
    remindHelpTitle: "Not getting notifications?",
    remindHelp: "Reminders are sent by the Scriptable app. If they don't arrive: Settings → Scriptable → Notifications → Allow. The list of reminders is refreshed whenever the widget refreshes or you open the script.",
    remindFailed: "Couldn't schedule reminders. Allow notifications: Settings → Scriptable → Notifications.",
    notifLesson: (subject, n) => `${subject} in ${n} min`,
    notifLessonBody: (time, room) => `Starts at ${time}${room ? ` · room ${room}` : ""}`,
    notifTask: title => `⏰ ${title}`,
    notifTaskAt: (time, subject) => `Due at ${time}${subject ? ` · ${subject}` : ""}`,
    notifTaskTomorrow: subject => `Due tomorrow${subject ? ` · ${subject}` : ""}`,
    notifExam: subject => `Exam tomorrow: ${subject}`,
    notifExamBody: topic => `${topic ? `Topic: ${topic}. ` : ""}Go over the key points and get some sleep 💪`,
    secPersonalization: "Personalization",
    secPersonalizationDesc: "Language, Apple theme, accents, time format and night mode",
    secData: "Data & backups",
    secDataDesc: "Export, import, restore and setup wizard",
    secCalendarJump: "Year calendar",
    secCalendarJumpDesc: "Pick any date to view or add an event",
    returnToToday: "Back to today",
    previewLargeBtn: "Preview large widget",
    applyAndClose: "Done (refresh widget)",
    openCodeBtn: "Open code editor",
    addTask: "Add task",
    editTask: "Edit task",
    taskTitleField: "What needs to be done",
    taskDueDate: "Due date",
    taskDueTime: "Due time",
    taskSubject: "Subject",
    taskNoSubject: "No subject",
    markCompleted: "Mark as completed",
    taskCompletedList: "Completed tasks",
    clearCompleted: "Clear completed",
    addExam: "Add exam",
    editExam: "Edit exam",
    examDate: "Exam date",
    examTopic: "Topic (optional)",
    examGrade: max => `Grade 0–${max} (optional)`,
    invalidGrade: max => `Grade must be a number from 0 to ${max}.`,
    invalidTime: "Enter a valid time in HH:MM format (e.g. 08:30).",
    exceptionsTitle: "Date-specific exceptions",
    exceptionsDesc: "Replace lessons or mark days off on a specific date",
    addException: "Add date change",
    dayOffSwitch: "Make this a day off (no classes)",
    overrideSlot: n => `Replace lesson #${n}`,
    resetDateOverride: "Reset changes for this date",
    timeFormat: "Time format",
    time24h: "24-hour (15:10)",
    time12h: "12-hour (3:10 PM)",
    showBattery: "Show battery level",
    nightModeRule: "Night mode trigger",
    nightAfterClasses: "Right after classes",
    nightFixedHour: "Fixed hour (21:00–07:00)",
    morningHourLabel: "Morning new-day switch",
    bgImageLabel: "Background / transparent image",
    bgImageSet: "Choose photo from library",
    bgImageClear: "Remove background photo",
    exportClipboard: "Export settings to clipboard",
    exportFile: "Save config file (.json)",
    importClipboard: "Import settings from clipboard",
    importFile: "Open config file (.json)",
    createBackup: "Create backup",
    restoreBackup: "Restore from backup",
    rerunWizard: "Run setup wizard again",
    newQuarter: "🔄 New term",
    newQuarterConfirm: "Absences and grades will be reset, and past exams and exams with a grade will be deleted. Subjects, timetable and tasks stay. This can't be undone.",
    newQuarterAction: "Reset",
    newQuarterDone: "Done! A new term has started, your subjects and timetable are still here.",
    factoryReset: "Reset all settings",
    factoryResetConfirm: "All schedule, task and exam data will be deleted. Continue?",
    exportedMsg: "Settings copied to clipboard.",
    importedMsg: "Settings imported successfully.",
    importErrorMsg: "Could not read the data. Check the JSON format.",
    updateScript: "🔄 Update the script",
    updateDone: "The script is updated. Close it and open it again to see the new version. Your timetable, tasks and grades are kept.",
    updateCurrent: "You have the newest version of the script.",
    updateFailed: "Could not check for updates. Check the internet and try again later.",
    updateUnavailable: "This script does not update itself. Create the widget in the bot again, and updates will then arrive by themselves.",
    updatedNotice: "✨ The script updated itself. Your timetable, tasks and grades are kept.",
    styleLinked: "✅ The widget is linked to the bot: the style from “🎨 Widget look” now comes over by itself. Your timetable is kept.",
    styleLinkFailed: "Could not link the style. Check the internet and try again from the bot.",
    backupCreatedMsg: "Backup saved.",
    backupRestoredMsg: "Data restored from backup.",
    noBackupMsg: "No backup has been created yet.",
    runDiagnostics: "Run logic diagnostics (tests)",
    diagnosticsTitle: "Diagnostics results",
    statsTitle: "Statistics",
    statsSubtitle: "Weekly recap, workload and goals",
    statsWeekRecap: "Week recap",
    statsWeekNumber: n => `Week ${n}`,
    statsWeekOf: (a, b) => `${a} – ${b}`,
    statsTasksDone: "Tasks done",
    statsTasks: "Tasks",
    statsExams: "Exams",
    statsLessons: "Lessons",
    statsHours: "Hours",
    statsLoad: "Load",
    statsAvg: "Average grade",
    statsStreak: "Streak",
    statsBusiest: "Busiest day",
    statsFreeDays: "Free days",
    statsCompletion: "Completion",
    statsOf: (a, b) => `${a} of ${b}`,
    statsWeekGoal: "Weekly goal",
    statsGoalReached: "Goal reached",
    statsGoalLeft: n => `${n} to go`,
    statsNextWeek: "Next week",
    statsNextWeekValue: (l, e) => `${l} lessons · ${e} exams`,
    statsMotivationHigh: "You gave it your all. Time to rest.",
    statsMotivationMid: "Good pace. Keep the balance.",
    statsMotivationLow: "Calm week. Time for yourself.",
    statsLoadLight: "Light",
    statsLoadBalanced: "Balanced",
    statsLoadHeavy: "Heavy",
    statsLoadIntense: "Intense",
    statsNoData: "No data for this week yet",
    statsTapForDetails: "Tap for details",
    statsWeekendMode: "Weekend statistics",
    statsWeekendAuto: "Automatic (Sat–Sun)",
    statsWeekendAlways: "Always",
    statsWeekendOff: "Off",
    statsTaskGoal: "Weekly task goal",
    statsStudyGoal: "Weekly study hours goal",
    statsSetGoal: "Change goals",
    statsGoalSaved: "Goals saved.",
    statsDone: "done",
    statsRemaining: "remaining",
    statsOverdue: "overdue",
    statsExamsWeek: "Exams this week",
    statsNextExam: "Next exam",
    statsNoExams: "No exams",
    statsFreeWindow: "Free window",
    statsNoFreeWindow: "No free window",
    statsMomentumUp: n => `+${n} vs last week`,
    statsMomentumDown: n => `−${n} vs last week`,
    statsMomentumSame: "Same as last week",
    statsTopSubject: "Most lessons",
    statsHeat: "Activity",
    statsWeek: "Week",
    statsQuickDone: "Mark as done",
    statsOpen: "Open statistics",
    statsNoTasks: "No tasks",
    statsAllDone: "All done",
    statsKeepGoing: "Keep it up",
    statsBreak: "Break",
    statsMinutes: n => `${n} min`,
    statsHoursShort: n => `${n} h`,
    statsLessonsShort: n => `${n} lessons`,
    statsExamsShort: n => `${n} exams`,
    statsTasksShort: (a, b) => `${a}/${b}`,
    statsGoal: "Goal",
    statsStreakShort: "Streak",
    statsLoadShort: "Load",
    statsWeekLoad: "Weekly load",
    statsBestDay: "Most active day",
    statsFreeDaysCount: n => `${n} free`,
    statsEmptyWeek: "Week without classes",
    statsNextSchool: "Upcoming classes",
    statsTaskRate: "Tasks completed",
    statsExamAvg: "Average grade",
    statsNoGrades: "No grades yet",
    statsWeekOverview: "Week overview",
    statsToday: "Today",
    statsTomorrow: "Tomorrow",
    statsNow: "Now",
    statsUntil: time => `until ${time}`,
    statsIn: time => `in ${time}`,
    statsTaskCompleted: "Task completed",
    statsTaskAlreadyDone: "This task is already done",
    statsWeekSummary: "Summary",
    statsProgress: "Progress",
    statsGreat: "Great",
    statsGood: "Good",
    statsLow: "Slow",
    statsStreakLabel: "Days in a row",
    statsWeekGoalShort: "Goal",
    statsStudyGoalShort: "Hours",
    statsRecapHint: "Tap to open statistics",
    statsWeekendBadge: "WEEKEND",
    statsFreeWindowNow: "Free window",
    statsNextLesson: "Next lesson",
    statsNoSchedule: "Schedule not set",
    statsRestoreTask: "Restore to active",
    statsTaskRestored: "Task is active again",
    statsWeekendRecap: "Weekend recap",
    statsDays: "days",
    statsFocus: "Weekly focus",
    birthdayGreeting: name => `Happy Birthday, ${name}! 🎉`,
    birthdayGreetingNoName: "Happy Birthday! 🎉",
    birthdayAge: years => `${years} ${years === 1 ? "year" : "years"}`,
    profileName: "Your name",
    profileNamePh: "For example, Elena",
    birthdayTitle: "Birthday",
    birthdayPh: "YYYY-MM-DD or DD.MM",
    birthdayHint: "Shows a greeting in the widget on this day.",
    celebrationTitle: "Birthday greeting",
    celebrationShowAge: "Show age",
    lockScreenTitle: "Lock screen",
    lockBlockNextLesson: "Next lesson",
    lockBlockTimer: "Lesson timer",
    lockBlockDaySchedule: "Day schedule",
    lockBlockCustomText: "Custom text",
    lockBlockDate: "Date",
    lockCustomTextTitle: "Lock screen text",
    lockCustomTextPh: "E.g. bring the notebook",
    layoutMaxBlocks: "Blocks per column"
  },

  es: {
    langName: "Español",
    weekdaysFull: ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"],
    weekdaysShort: ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"],
    monthsShort: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
    monthsFull: ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"],
    colors: {
      sky: "Celeste", emerald: "Esmeralda", violet: "Violeta", amber: "Ámbar",
      rose: "Rosa", orange: "Naranja", teal: "Turquesa", purple: "Púrpura",
      blue: "Azul", lime: "Lima"
    },
    themes: {
      system: "Automático (iOS)",
      minimal_light: "Minimal clara",
      minimal_dark: "Minimal oscura",
      oled: "OLED puro",
      swiss_grid: "Cuadrícula suiza",
      aurora: "Aurora Glass",
      sunset: "Sunset Glass",
      mint: "Brisa menta",
      paper: "Papel cálido",
      sakura: "Sakura",
      nord: "Frío nórdico",
      cyber: "Neón cyber",
      matrix: "Matrix",
      rgb_gamer: "RGB gamer",
      ocean: "Océano profundo",
      solaris: "Solaris",
      latte: "Latte espresso",
      light: "Apple Light",
      dark: "Apple Dark",
      graphite: "Graphite"
    },
    accents: {
      blue: "Azul Apple", indigo: "Índigo", emerald: "Verde",
      amber: "Naranja", rose: "Carmesí", teal: "Cian"
    },
    layoutTitle: "Diseño del widget",
    layoutHero: "Tarjeta principal",
    layoutHeroRing: "Completa + anillo",
    layoutHeroCompact: "Barra compacta",
    layoutHeroMinimal: "Texto minimal",
    layoutHeroHidden: "Oculta",
    layoutStatsRow: "Franja de 3 métricas",
    layoutBlocksTitle: "Bloques del widget",
    layoutBreaks: "Mostrar descansos",
    layoutRooms: "Mostrar aulas",
    layoutTeachers: "Mostrar profesores",
    layoutFooter: "Barra de estado inferior",
    layoutLessons: "Clases a mostrar",
    layoutLessonsAuto: "Auto (por tamaño)",
    layoutLessonsOne: "1 clase",
    layoutLessonsTwo: "2 clases",
    layoutLessonsAll: "Todas las clases",
    layoutWidgetSize: "Perfil del widget",
    layoutSizeAuto: "Auto",
    layoutSize2x2: "2×2 · compacto",
    layoutSize4x2: "4×2 · ancho",
    layoutSize4x4: "4×4 · grande",
    layoutSize4x6: "4×6 · máximo",
    layoutSizeProfileHint: "El perfil controla la densidad del contenido; el tamaño físico se elige en la pantalla de inicio del iPhone.",
    layoutCardRadius: "Esquinas de tarjetas",
    layoutRadiusSharp: "Rectas",
    layoutRadiusRounded: "Redondeadas",
    layoutRadiusPill: "Píldora",
    layoutBgStyle: "Fondo",
    layoutBgClean: "Limpio",
    layoutBgGlow: "Brillo aurora",
    layoutOn: "Sí",
    layoutOff: "No",
    layoutLeft: "Izquierda",
    layoutRight: "Derecha",
    layoutMoveUp: "Subir",
    layoutMoveDown: "Bajar",
    layoutReorderLeft: "Orden columna izquierda",
    layoutReorderRight: "Orden columna derecha",
    statsLessonsLeft: "Quedan",
    statsGpa: "Nota media",
    statsAttendance: "Asistencia",
    statsAbsent: "Faltas",
    statsRequiredGrade: n => `Siguiente nota: ${n}`,
    statsAttendanceRate: (present, total) => `${present}/${total} asistencia`,
    attendanceMenu: "Asistencia por asignatura",
    subjectLinks: "Enlaces y notas de asignaturas",
    subjectLinksEmpty: "Aún no hay enlaces ni notas",
    subjectLinkOpen: "Abrir enlace",
    subjectNote: "Nota",
    wizSubjUrl: "Enlace (Zoom / Classroom / otro)",
    attendancePresent: "Marcar asistencia",
    attendanceAbsent: "Añadir falta",
    attendanceUndoPresent: "Deshacer asistencia",
    attendanceUndoAbsent: "Deshacer falta",
    attendanceSafeLimit: "Límite seguro de faltas",
    attendanceWarning: n => `Aviso: ${n} faltas; se alcanzó el límite seguro.`,
    gpaTargetPrompt: max => `Nota media objetivo (hasta ${max})`,
    gradeScaleTitle: "Escala de notas",
    gradeScaleConvert: "¿Convertir las notas que ya tienes y el objetivo a la nueva escala?",
    gradeScaleConvertYes: "Convertir",
    gradeScaleConvertNo: "Dejar como están",
    blocks: {
      timeline: "Horario",
      tasks: "Tareas",
      exams: "Exámenes",
      next_day: "Próximo día",
      free_windows: "Huecos libres"
    },
    today: "Hoy",
    tomorrow: "Mañana",
    yesterday: "Ayer",
    inDays: n => `en ${n} d.`,
    daysAgo: n => `hace ${n} d.`,
    badgeNow: end => `HASTA ${end}`,
    badgeBreak: end => `DESCANSO · ${end}`,
    badgeBefore: start => `A LAS ${start}`,
    badgeDone: "FINALIZADO",
    badgeDayOff: "LIBRE",
    badgeNight: "NOCHE",
    defaultPlannerTitle: "Student Planner",
    lessonNum: n => `Clase #${n}`,
    firstLessonNum: n => `1.ª clase #${n}`,
    breakTitle: "Descanso",
    breakNext: n => `Descanso · sigue #${n}`,
    roomShort: r => `Aula ${r}`,
    classesFinished: "Clases terminadas",
    freeDayTitle: "Día libre",
    freeDaySubtitle: "Hoy no hay clases programadas",
    badgeVacation: "VACACIONES",
    vacationDefault: "Vacaciones",
    vacationDaysLeft: n => (n === 1 ? "queda 1 día" : `quedan ${n} días`),
    vacationLastDay: "último día de vacaciones",
    vacationLength: n => `${n} ${n === 1 ? "día" : "días"}`,
    daysShort: "d",
    vacationsTitle: "Vacaciones",
    addVacation: "Añadir vacaciones",
    vacationsDesc: "Días sin clases; el widget hace la cuenta atrás",
    vacationPickHint: "Elige el primer día de vacaciones y luego el último.",
    vacationNext: "Siguiente",
    vacationNamePlaceholder: "Nombre, p. ej. Vacaciones de invierno",
    vacationTooLong: n => `Las vacaciones pueden durar hasta ${n} días.`,
    vacationsFull: n => `Puedes añadir hasta ${n} periodos de vacaciones.`,
    currentWeek: n => `Esta semana: Semana ${n}`,
    currentWeekHint: "Toca si las semanas están cambiadas",
    weekNumberLabel: n => `Semana ${n}`,
    nextDayPrefix: d => `Siguiente: ${d}`,
    todayPrefix: d => `Hoy: ${d}`,
    startsAt: t => `Empieza a las ${t}`,
    tasksTitle: "Tareas",
    examsTitle: "Exámenes",
    nextDayScheduleTitle: "Próximo día",
    avgGradeShort: g => `Med. ${g}`,
    avgGradeFull: g => `Nota media: ${g}`,
    noActiveTasks: "Sin tareas pendientes",
    noActiveTasksHint: "Todas las entregas al día",
    noUpcomingExams: "Sin exámenes próximos",
    lastGradeInfo: (subj, g) => `Último: ${subj} (${g})`,
    tapToConfigure: "Toca para configurar",
    tapForCalendar: "Toca para abrir calendario",
    scheduleNotSet: "Horario sin configurar",
    dueAt: (d, t) => `${d} · hasta ${t}`,
    overdue: "Vencida",
    lessonsCount: n => `${n} clases`,
    save: "Guardar",
    cancel: "Cancelar",
    delete: "Eliminar",
    edit: "Editar",
    add: "Añadir",
    back: "Atrás",
    next: "Siguiente",
    skip: "Omitir",
    finish: "Finalizar",
    done: "Listo",
    confirm: "Confirmar",
    yes: "Sí",
    no: "No",
    ok: "OK",
    close: "Cerrar",
    wizStepOf: (cur, tot) => `Paso ${cur} de ${tot}`,
    wizWelcomeTitle: "Student Planner",
    wizWelcomeDesc: "Tu horario de clases, entregas y calendario de exámenes directamente en la pantalla de inicio del iPhone.",
    wizChooseLang: "Idioma de la interfaz",
    wizStartBtn: "Comenzar configuración",
    wizStudyTitle: "Información académica",
    wizStudySub: "Introduce los datos básicos de tu curso o grupo",
    wizInstitution: "Centro educativo (opcional)",
    wizInstitutionPh: "Ej.: Universidad o Instituto",
    wizCourse: "Curso o nivel (opcional)",
    wizCoursePh: "Ej.: 2.º Grado Medio o Bachillerato",
    wizGroup: "Nombre del grupo",
    wizGroupPh: "Ej.: Grupo A o 10-A",
    wizDefaultRoom: "Aula por defecto",
    wizDefaultRoomPh: "Ej.: 104 o Aula 3",
    wizSlotsCount: "Número de clases al día",
    wizDaysTitle: "Días lectivos",
    wizDaysSub: "Selecciona los días de la semana en los que tienes clase",
    wizDaysError: "Selecciona al menos un día lectivo.",
    wizTimesTitle: "Horario y descansos",
    wizTimesSub: "Configura el inicio, la duración de las clases y los descansos",
    wizAutoGenTimes: "Autocompletar horas de clase",
    wizAutoGenDesc: "Indica el inicio de la 1.ª clase y su duración en minutos",
    wizFirstStart: "Inicio de la 1.ª clase (HH:MM)",
    wizLessonDur: "Duración de cada clase (min)",
    wizDefaultGap: "Pausa entre clases (min)",
    wizEditSlotTime: n => `Clase #${n}`,
    wizStartTime: "Inicio (HH:MM)",
    wizEndTime: "Fin (HH:MM)",
    wizAddBreak: "Añadir descanso",
    wizBreakAfter: n => `Después de la clase #${n}`,
    wizBreakName: "Nombre del descanso (opcional)",
    wizRemoveBreak: "Eliminar descanso",
    wizSubjectsTitle: "Asignaturas",
    wizSubjectsSub: "Añade tus asignaturas, profesores y colores",
    wizAddSubject: "Añadir asignatura",
    wizSubjName: "Nombre de la asignatura",
    wizSubjTeacher: "Profesor/a (opcional)",
    wizSubjNote: "Nota / aula (opcional)",
    wizSubjColor: "Color de la asignatura",
    wizSubjRequired: "Introduce el nombre de la asignatura.",
    wizTimetableTitle: "Horario semanal",
    wizTimetableSub: "Asigna cada asignatura a su día y hora",
    wizCopyPrevDay: "Copiar del día anterior",
    wizClearDay: "Vaciar día",
    wizEmptySlot: "Hora libre (sin clase)",
    wizSelectSubject: "Seleccionar asignatura",
    wizSummaryTitle: "Todo listo",
    wizSummarySub: "Revisa tu configuración antes de activar el widget",
    wizSummaryStats: (days, slots, subjs) => `Días activos: ${days} · Clases: ${slots} · Asignaturas: ${subjs}`,
    menuSubtitle: "Gestión de horario, tareas y widget",
    secProfile: "Mi perfil",
    secProfileDesc: "Centro educativo, grupo, asignaturas y profesores",
    secSchedule: "Horario",
    secScheduleDesc: "Plan semanal, horas, descansos y cambios por fecha",
    secTasks: "Tareas",
    secTasksDesc: "Entregas, estado de progreso y asignatura asociada",
    secExams: "Exámenes",
    secExamsDesc: "Fechas, temas, notas y promedio académico",
    secReminders: "🔔 Recordatorios",
    secRemindersDesc: "Avisos antes de clase, de entregas y de exámenes",
    remindLessons: "Antes de clase",
    remindTasks: "Entregas de tareas",
    remindTasksHint: "Una hora antes de la entrega o a las 19:00 del día anterior",
    remindExams: "Exámenes",
    remindExamsHint: "A las 19:00 del día anterior",
    remindOff: "Desactivado",
    remindOn: "Activado",
    remindMinutes: n => `${n} min antes`,
    remindHelpTitle: "¿No te llegan los avisos?",
    remindHelp: "Los recordatorios los envía la app Scriptable. Si no llegan: Ajustes → Scriptable → Notificaciones → Permitir. La lista de recordatorios se actualiza cuando se actualiza el widget o abres el script.",
    remindFailed: "No se pudieron programar los recordatorios. Permite las notificaciones: Ajustes → Scriptable → Notificaciones.",
    notifLesson: (subject, n) => `${subject} en ${n} min`,
    notifLessonBody: (time, room) => `Empieza a las ${time}${room ? ` · aula ${room}` : ""}`,
    notifTask: title => `⏰ ${title}`,
    notifTaskAt: (time, subject) => `Entrega a las ${time}${subject ? ` · ${subject}` : ""}`,
    notifTaskTomorrow: subject => `Entrega mañana${subject ? ` · ${subject}` : ""}`,
    notifExam: subject => `Examen mañana: ${subject}`,
    notifExamBody: topic => `${topic ? `Tema: ${topic}. ` : ""}Repasa lo esencial y duerme bien 💪`,
    secPersonalization: "Personalización",
    secPersonalizationDesc: "Idioma, tema Apple, acentos, formato 12/24h y modo noche",
    secData: "Datos y copias",
    secDataDesc: "Exportar, importar, restaurar y asistente inicial",
    secCalendarJump: "Calendario anual",
    secCalendarJumpDesc: "Elegir cualquier fecha para consultar o añadir evento",
    returnToToday: "Volver a hoy",
    previewLargeBtn: "Vista previa del widget grande",
    applyAndClose: "Listo (actualizar widget)",
    openCodeBtn: "Abrir editor de código",
    addTask: "Añadir tarea",
    editTask: "Editar tarea",
    taskTitleField: "Descripción de la tarea",
    taskDueDate: "Fecha de entrega",
    taskDueTime: "Hora límite",
    taskSubject: "Asignatura",
    taskNoSubject: "Sin asignatura asociada",
    markCompleted: "Marcar como completada",
    taskCompletedList: "Tareas completadas",
    clearCompleted: "Borrar completadas",
    addExam: "Añadir examen",
    editExam: "Editar examen",
    examDate: "Fecha del examen",
    examTopic: "Tema (opcional)",
    examGrade: max => `Nota de 0 a ${max} (opcional)`,
    invalidGrade: max => `La nota debe ser un número entre 0 y ${max}.`,
    invalidTime: "Introduce una hora válida en formato HH:MM (ej. 08:30).",
    exceptionsTitle: "Excepciones por fecha",
    exceptionsDesc: "Sustituciones de clase o días festivos en una fecha concreta",
    addException: "Añadir cambio en fecha",
    dayOffSwitch: "Marcar como día libre (sin clases)",
    overrideSlot: n => `Sustituir clase #${n}`,
    resetDateOverride: "Restaurar horario normal en esta fecha",
    timeFormat: "Formato de hora",
    time24h: "24 horas (15:10)",
    time12h: "12 horas (3:10 PM)",
    showBattery: "Mostrar nivel de batería",
    nightModeRule: "Activación del modo noche",
    nightAfterClasses: "Justo al terminar las clases",
    nightFixedHour: "A hora fija (21:00–07:00)",
    morningHourLabel: "Cambio matinal al nuevo día",
    bgImageLabel: "Imagen de fondo / transparente",
    bgImageSet: "Elegir imagen de Fotos",
    bgImageClear: "Quitar imagen de fondo",
    exportClipboard: "Exportar configuración al portapapeles",
    exportFile: "Guardar archivo de configuración (.json)",
    importClipboard: "Importar configuración desde portapapeles",
    importFile: "Abrir archivo de configuración (.json)",
    createBackup: "Crear copia de seguridad",
    restoreBackup: "Restaurar copia de seguridad",
    rerunWizard: "Ejecutar asistente inicial de nuevo",
    newQuarter: "🔄 Nuevo trimestre",
    newQuarterConfirm: "Se restablecerán las faltas y las notas, y se eliminarán los exámenes pasados y los que tienen nota. Las asignaturas, el horario y las tareas se mantienen. No se puede deshacer.",
    newQuarterAction: "Restablecer",
    newQuarterDone: "¡Listo! Ha empezado un nuevo trimestre, tus asignaturas y tu horario siguen aquí.",
    factoryReset: "Restablecer todos los ajustes",
    factoryResetConfirm: "Se eliminarán todos los datos de horario, tareas y exámenes. ¿Continuar?",
    exportedMsg: "Configuración copiada al portapapeles.",
    importedMsg: "Configuración importada correctamente.",
    importErrorMsg: "No se pudieron leer los datos. Comprueba el formato JSON.",
    updateScript: "🔄 Actualizar el script",
    updateDone: "El script se ha actualizado. Ciérralo y ábrelo de nuevo para ver la nueva versión. Tu horario, tareas y notas se conservan.",
    updateCurrent: "Tienes la versión más reciente del script.",
    updateFailed: "No se pudo buscar actualizaciones. Revisa internet e inténtalo más tarde.",
    updateUnavailable: "Este script no se actualiza solo. Crea el widget otra vez en el bot y las actualizaciones llegarán solas.",
    updatedNotice: "✨ El script se actualizó solo. Tu horario, tareas y notas se conservan.",
    styleLinked: "✅ El widget está vinculado al bot: el estilo de «🎨 Aspecto del widget» llegará solo. Tu horario se conserva.",
    styleLinkFailed: "No se pudo vincular el estilo. Revisa internet e inténtalo de nuevo desde el bot.",
    backupCreatedMsg: "Copia de seguridad guardada.",
    backupRestoredMsg: "Datos restaurados desde la copia de seguridad.",
    noBackupMsg: "No existe ninguna copia de seguridad previa.",
    runDiagnostics: "Ejecutar diagnóstico de lógica (tests)",
    diagnosticsTitle: "Resultados del diagnóstico",

    // ---- v3.0: Resumen semanal y estadísticas ----
    statsTitle: "Estadísticas",
    statsSubtitle: "Resumen semanal, carga y metas",
    statsWeekRecap: "Resumen semanal",
    statsWeekNumber: n => `Semana ${n}`,
    statsWeekOf: (a, b) => `${a} – ${b}`,
    statsTasksDone: "Tareas hechas",
    statsTasks: "Tareas",
    statsExams: "Exámenes",
    statsLessons: "Clases",
    statsHours: "Horas",
    statsLoad: "Carga",
    statsAvg: "Nota media",
    statsStreak: "Racha",
    statsBusiest: "Día más cargado",
    statsFreeDays: "Días libres",
    statsCompletion: "Cumplimiento",
    statsOf: (a, b) => `${a} de ${b}`,
    statsWeekGoal: "Meta semanal",
    statsGoalReached: "Meta cumplida",
    statsGoalLeft: n => `Faltan ${n}`,
    statsNextWeek: "Próxima semana",
    statsNextWeekValue: (l, e) => `${l} clases · ${e} exám.`,
    statsMotivationHigh: "Te has esforzado al máximo. Descansa.",
    statsMotivationMid: "Buen ritmo. Mantén el equilibrio.",
    statsMotivationLow: "Semana tranquila. Tiempo para ti.",
    statsLoadLight: "Ligera",
    statsLoadBalanced: "Equilibrada",
    statsLoadHeavy: "Densa",
    statsLoadIntense: "Intensa",
    statsNoData: "Aún no hay datos esta semana",
    statsTapForDetails: "Toca para ver detalles",
    statsWeekendMode: "Estadísticas en fin de semana",
    statsWeekendAuto: "Automático (sáb–dom)",
    statsWeekendAlways: "Siempre",
    statsWeekendOff: "Desactivado",
    statsTaskGoal: "Meta de tareas por semana",
    statsStudyGoal: "Meta de horas de estudio",
    statsSetGoal: "Cambiar metas",
    statsGoalSaved: "Metas guardadas.",
    statsDone: "hechas",
    statsRemaining: "pendientes",
    statsOverdue: "vencidas",
    statsExamsWeek: "Exámenes de esta semana",
    statsNextExam: "Próximo examen",
    statsNoExams: "Sin exámenes",
    statsFreeWindow: "Hueco libre",
    statsNoFreeWindow: "Sin huecos libres",
    statsMomentumUp: n => `+${n} respecto a la semana pasada`,
    statsMomentumDown: n => `−${n} respecto a la semana pasada`,
    statsMomentumSame: "Igual que la semana pasada",
    statsTopSubject: "Más clases",
    statsHeat: "Actividad",
    statsWeek: "Semana",
    statsQuickDone: "Marcar como hecha",
    statsOpen: "Abrir estadísticas",
    statsNoTasks: "Sin tareas",
    statsAllDone: "Todo hecho",
    statsKeepGoing: "Sigue así",
    statsBreak: "Descanso",
    statsMinutes: n => `${n} min`,
    statsHoursShort: n => `${n} h`,
    statsLessonsShort: n => `${n} clases`,
    statsExamsShort: n => `${n} exám.`,
    statsTasksShort: (a, b) => `${a}/${b}`,
    statsGoal: "Meta",
    statsStreakShort: "Racha",
    statsLoadShort: "Carga",
    statsWeekLoad: "Carga semanal",
    statsBestDay: "Día más activo",
    statsFreeDaysCount: n => `${n} libres`,
    statsEmptyWeek: "Semana sin clases",
    statsNextSchool: "Próximas clases",
    statsTaskRate: "Tareas completadas",
    statsExamAvg: "Nota media",
    statsNoGrades: "Sin notas todavía",
    statsWeekOverview: "Vista semanal",
    statsToday: "Hoy",
    statsTomorrow: "Mañana",
    statsNow: "Ahora",
    statsUntil: time => `hasta ${time}`,
    statsIn: time => `en ${time}`,
    statsTaskCompleted: "Tarea completada",
    statsTaskAlreadyDone: "Esta tarea ya está hecha",
    statsWeekSummary: "Resumen",
    statsProgress: "Progreso",
    statsGreat: "Genial",
    statsGood: "Bien",
    statsLow: "Lento",
    statsStreakLabel: "Días seguidos",
    statsWeekGoalShort: "Meta",
    statsStudyGoalShort: "Horas",
    statsRecapHint: "Toca para abrir estadísticas",
    statsWeekendBadge: "FIN DE SEMANA",
    statsFreeWindowNow: "Hueco libre",
    statsNextLesson: "Próxima clase",
    statsNoSchedule: "Horario sin configurar",
    statsRestoreTask: "Volver a activa",
    statsTaskRestored: "La tarea vuelve a estar activa",
    statsWeekendRecap: "Resumen del fin de semana",
    statsDays: "días",
    statsFocus: "Enfoque semanal",
    birthdayGreeting: name => `¡Feliz cumpleaños, ${name}! 🎉`,
    birthdayGreetingNoName: "¡Feliz cumpleaños! 🎉",
    birthdayAge: years => `${years} ${years === 1 ? "año" : "años"}`,
    profileName: "Tu nombre",
    profileNamePh: "Por ejemplo, Elena",
    birthdayTitle: "Cumpleaños",
    birthdayPh: "AAAA-MM-DD o DD.MM",
    birthdayHint: "Muestra un saludo en el widget ese día.",
    celebrationTitle: "Saludo de cumpleaños",
    celebrationShowAge: "Mostrar edad",
    lockScreenTitle: "Pantalla de bloqueo",
    lockBlockNextLesson: "Próxima clase",
    lockBlockTimer: "Temporizador",
    lockBlockDaySchedule: "Horario del día",
    lockBlockCustomText: "Texto propio",
    lockBlockDate: "Fecha",
    lockCustomTextTitle: "Texto en la pantalla de bloqueo",
    lockCustomTextPh: "Ej.: lleva el cuaderno",
    layoutMaxBlocks: "Bloques por columna"
  }
};

function t(lang, key, ...args) {
  const dict = I18N[lang] || I18N.uk;
  const val = dict[key] !== undefined ? dict[key] : I18N.uk[key];
  if (typeof val === "function") return val(...args);
  return val !== undefined ? val : key;
}

// ============================================================================
// 3. THEME ENGINE (Apple HIG Light / Dark / OLED / Graphite / System)
// ============================================================================

function resolveEffectiveThemeKey(themeSetting) {
  let isDark = true;
  try {
    if (typeof Device !== "undefined" && typeof Device.isUsingDarkAppearance === "function") {
      isDark = Device.isUsingDarkAppearance();
    }
  } catch (e) {}
  if (!themeSetting || themeSetting === "system") return isDark ? "minimal_dark" : "minimal_light";
  if (themeSetting === "dark") return "minimal_dark";
  if (themeSetting === "light") return "minimal_light";
  return themeSetting;
}

// A catalog style: the classic token names filled from the shared pack, plus the
// resolved theme itself for the catalog renderer.
function getCatalogTheme(settings) {
  const res = resolveCatalogTheme(CATALOG, settings.theme, settings.styleTweaks);
  if (!res) return null;
  const tokens = catalogClassicTokens(res);
  const color = catalogColorOf;
  const accentHex = tokens.accentHex;
  return {
    ...tokens,
    effectiveKey: res.id,
    card: color(tokens.card),
    cardAlt: color(tokens.cardAlt),
    cardStrong: color(tokens.cardStrong),
    pill: color(tokens.pill),
    border: color(tokens.border),
    glassLine: color(tokens.glassLine),
    textPrimary: color(tokens.textPrimary),
    textSecondary: color(tokens.textSecondary),
    textMuted: color(tokens.textMuted),
    trackBg: color(tokens.trackBg),
    cardRadius: res.radius.inner || 8,
    accent: new Color(accentHex),
    glow: new Color(tokens.glowHex),
    success: new Color(tokens.successHex),
    warning: new Color(tokens.warningHex),
    danger: new Color(tokens.dangerHex),
    night: new Color(tokens.nightHex),
    accentSoft: new Color(accentHex, res.isLight ? 0.14 : 0.20),
    accentLine: new Color(accentHex, res.isLight ? 0.45 : 0.65),
    catalog: res
  };
}

function getTheme(settings) {
  const catalogTheme = getCatalogTheme(settings);
  if (catalogTheme) return catalogTheme;
  const effective = resolveEffectiveThemeKey(settings.theme);
  const accentDef = ACCENTS[settings.accent] || ACCENTS.blue;
  const cardRadii = { sharp: 8, rounded: 14, pill: 20 };

  const palettes = {
    minimal_light: {
      isLight: true,
      isMinimal: true,
      bg1: "#FFFFFF",
      bg2: "#F5F5F7",
      card: new Color("#FFFFFF", 0.96),
      cardAlt: new Color("#F5F5F7", 0.95),
      cardStrong: new Color("#FFFFFF", 0.98),
      pill: new Color("#ECECF0", 0.92),
      border: new Color("#E1E1E6", 0.90),
      glassLine: new Color("#FFFFFF", 0.80),
      textPrimary: new Color("#111214"),
      textSecondary: new Color("#3A3A3C", 0.92),
      textMuted: new Color("#8E8E93"),
      trackBg: new Color("#E5E5EA"),
      successHex: "#0F9D6E",
      warningHex: "#D97706",
      dangerHex: "#E11D48",
      nightHex: "#5E5CE6",
      glowHex: "#0A84FF"
    },
    minimal_dark: {
      isLight: false,
      isMinimal: true,
      bg1: "#111214",
      bg2: "#1A1C1F",
      card: new Color("#1A1C1F", 0.96),
      cardAlt: new Color("#202226", 0.94),
      cardStrong: new Color("#24262B", 0.98),
      pill: new Color("#2A2C31", 0.92),
      border: new Color("#33363C", 0.80),
      glassLine: new Color("#FFFFFF", 0.06),
      textPrimary: new Color("#F5F5F7"),
      textSecondary: new Color("#C7C7CC", 0.92),
      textMuted: new Color("#8E8E93"),
      trackBg: new Color("#2C2F35"),
      successHex: "#30D158",
      warningHex: "#FF9F0A",
      dangerHex: "#FF453A",
      nightHex: "#64D2FF",
      glowHex: "#5E5CE6"
    },
    oled: {
      isLight: false,
      isMinimal: true,
      bg1: "#000000",
      bg2: "#05060A",
      card: new Color("#0D0E12", 0.98),
      cardAlt: new Color("#08090D", 0.96),
      cardStrong: new Color("#15171D", 0.98),
      pill: new Color("#1A1C22", 0.92),
      border: new Color("#2A2D36", 0.70),
      glassLine: new Color("#FFFFFF", 0.06),
      textPrimary: new Color("#FFFFFF"),
      textSecondary: new Color("#D1D1D6", 0.92),
      textMuted: new Color("#7C7C82"),
      trackBg: new Color("#202228"),
      successHex: "#30D158",
      warningHex: "#FFD60A",
      dangerHex: "#FF453A",
      nightHex: "#64D2FF",
      glowHex: "#5E5CE6"
    },
    aurora: {
      isLight: false,
      bg1: "#070B1A",
      bg2: "#150A2A",
      card: new Color("#111A34", 0.82),
      cardAlt: new Color("#0B1226", 0.78),
      cardStrong: new Color("#1A2547", 0.92),
      pill: new Color("#1E2A4D", 0.78),
      border: new Color("#46527F", 0.50),
      glassLine: new Color("#FFFFFF", 0.10),
      textPrimary: new Color("#F7F8FF"),
      textSecondary: new Color("#C9D0EE", 0.90),
      textMuted: new Color("#8B94B8"),
      trackBg: new Color("#2A3358", 0.80),
      successHex: "#3DDC97",
      warningHex: "#FFC857",
      dangerHex: "#FF6B81",
      nightHex: "#B39DFF",
      glowHex: "#6EE7FF"
    },
    sunset: {
      isLight: false,
      bg1: "#170A12",
      bg2: "#2A0F20",
      card: new Color("#2A1422", 0.82),
      cardAlt: new Color("#1E0D19", 0.80),
      cardStrong: new Color("#3A1B2E", 0.92),
      pill: new Color("#3B1D30", 0.78),
      border: new Color("#7A3B5A", 0.50),
      glassLine: new Color("#FFFFFF", 0.10),
      textPrimary: new Color("#FFF5F8"),
      textSecondary: new Color("#F3C7D8", 0.90),
      textMuted: new Color("#B58CA0"),
      trackBg: new Color("#4A2438", 0.80),
      successHex: "#7EE787",
      warningHex: "#FFD166",
      dangerHex: "#FF5C7A",
      nightHex: "#FF9EBB",
      glowHex: "#FFB86B"
    },
    mint: {
      isLight: true,
      bg1: "#EAFBF4",
      bg2: "#DDF2FF",
      card: new Color("#FFFFFF", 0.86),
      cardAlt: new Color("#F4FFFB", 0.90),
      cardStrong: new Color("#FFFFFF", 0.95),
      pill: new Color("#D8EEE8", 0.90),
      border: new Color("#B7D8D0", 0.80),
      glassLine: new Color("#FFFFFF", 0.70),
      textPrimary: new Color("#0F2A2A"),
      textSecondary: new Color("#2F4F4F", 0.92),
      textMuted: new Color("#6B8A87"),
      trackBg: new Color("#CBE6DF"),
      successHex: "#0F9D6E",
      warningHex: "#D97706",
      dangerHex: "#E11D48",
      nightHex: "#6D5BD0",
      glowHex: "#2DD4BF"
    },
    paper: {
      isLight: true,
      bg1: "#FBF7F0",
      bg2: "#F3E9DA",
      card: new Color("#FFFFFF", 0.90),
      cardAlt: new Color("#FCF8F2", 0.92),
      cardStrong: new Color("#FFFFFF", 0.96),
      pill: new Color("#EDE3D3", 0.90),
      border: new Color("#D8C7AE", 0.80),
      glassLine: new Color("#FFFFFF", 0.70),
      textPrimary: new Color("#2B2118"),
      textSecondary: new Color("#5A4A3A", 0.92),
      textMuted: new Color("#8B7A66"),
      trackBg: new Color("#E6D9C6"),
      successHex: "#2E7D32",
      warningHex: "#C2410C",
      dangerHex: "#B91C1C",
      nightHex: "#6D5BD0",
      glowHex: "#F59E0B"
    },
    nord: {
      isLight: false,
      bg1: "#1E2430",
      bg2: "#272F3F",
      card: new Color("#2A3342", 0.90),
      cardAlt: new Color("#232B38", 0.88),
      cardStrong: new Color("#33405A", 0.94),
      pill: new Color("#35415A", 0.84),
      border: new Color("#4C5D7A", 0.60),
      glassLine: new Color("#FFFFFF", 0.08),
      textPrimary: new Color("#ECEFF4"),
      textSecondary: new Color("#D8DEE9", 0.92),
      textMuted: new Color("#9AA7BD"),
      trackBg: new Color("#3B4A63"),
      successHex: "#A3BE8C",
      warningHex: "#EBCB8B",
      dangerHex: "#BF616A",
      nightHex: "#88C0D0",
      glowHex: "#8FBCBB"
    },
    cyber: {
      isLight: false,
      bg1: "#090614",
      bg2: "#140A2E",
      card: new Color("#130B26", 0.90),
      cardAlt: new Color("#0C0718", 0.88),
      cardStrong: new Color("#1C1038", 0.94),
      pill: new Color("#22134A", 0.84),
      border: new Color("#5B2EFF", 0.55),
      glassLine: new Color("#00F0FF", 0.10),
      textPrimary: new Color("#F2E9FF"),
      textSecondary: new Color("#C9B8FF", 0.92),
      textMuted: new Color("#8B7BB8"),
      trackBg: new Color("#2A1A55"),
      successHex: "#39FF14",
      warningHex: "#FFE600",
      dangerHex: "#FF2E97",
      nightHex: "#00F0FF",
      glowHex: "#FF00E5"
    },
    latte: {
      isLight: true,
      bg1: "#F6EFEA",
      bg2: "#EFE4DC",
      card: new Color("#FFFDFB", 0.92),
      cardAlt: new Color("#F7EEE7", 0.92),
      cardStrong: new Color("#FFFFFF", 0.96),
      pill: new Color("#EADDD3", 0.90),
      border: new Color("#D9C4B5", 0.80),
      glassLine: new Color("#FFFFFF", 0.70),
      textPrimary: new Color("#3A2A22"),
      textSecondary: new Color("#5C463B", 0.92),
      textMuted: new Color("#8C7568"),
      trackBg: new Color("#E3D2C6"),
      successHex: "#4F8A5B",
      warningHex: "#B26A2E",
      dangerHex: "#B33939",
      nightHex: "#7A5AA6",
      glowHex: "#D9A066"
    },
    swiss_grid: {
      isLight: true,
      isMinimal: true,
      bg1: "#F7F7F5",
      bg2: "#FFFFFF",
      card: new Color("#FFFFFF", 0.98),
      cardAlt: new Color("#F0F0EE", 0.96),
      cardStrong: new Color("#FFFFFF"),
      pill: new Color("#E7E7E4"),
      border: new Color("#252525", 0.24),
      glassLine: new Color("#FFFFFF", 0.9),
      textPrimary: new Color("#171717"),
      textSecondary: new Color("#444444"),
      textMuted: new Color("#777777"),
      trackBg: new Color("#DCDCD8"),
      successHex: "#16734B", warningHex: "#A15C00", dangerHex: "#C1262D",
      nightHex: "#222222", glowHex: "#E53935"
    },
    sakura: {
      isLight: true,
      bg1: "#FFF0F5",
      bg2: "#FCE4EC",
      card: new Color("#FFF9FB", 0.92),
      cardAlt: new Color("#FBEAF0", 0.94),
      cardStrong: new Color("#FFFFFF", 0.97),
      pill: new Color("#F6D7E2"),
      border: new Color("#E9B8C9", 0.78),
      glassLine: new Color("#FFFFFF", 0.75),
      textPrimary: new Color("#3E1F2C"),
      textSecondary: new Color("#704858"),
      textMuted: new Color("#A17888"),
      trackBg: new Color("#F0CCD9"),
      successHex: "#42855C", warningHex: "#B26A2E", dangerHex: "#BD3458",
      nightHex: "#9B5B86", glowHex: "#F472B6"
    },
    matrix: {
      isLight: false,
      bg1: "#020805",
      bg2: "#06120A",
      card: new Color("#0A1710", 0.96),
      cardAlt: new Color("#06110B", 0.94),
      cardStrong: new Color("#102317", 0.98),
      pill: new Color("#183221"),
      border: new Color("#1C6335", 0.72),
      glassLine: new Color("#39FF14", 0.12),
      textPrimary: new Color("#E4FFE8"),
      textSecondary: new Color("#A3D9AF"),
      textMuted: new Color("#61956E"),
      trackBg: new Color("#173222"),
      successHex: "#39FF14", warningHex: "#D8FF3E", dangerHex: "#FF4D6D",
      nightHex: "#80FF9A", glowHex: "#39FF14"
    },
    rgb_gamer: {
      isLight: false,
      bg1: "#0A0B12",
      bg2: "#15111F",
      card: new Color("#171824", 0.94),
      cardAlt: new Color("#10121D", 0.92),
      cardStrong: new Color("#222136", 0.98),
      pill: new Color("#28223D"),
      border: new Color("#6B36A8", 0.58),
      glassLine: new Color("#00F0FF", 0.16),
      textPrimary: new Color("#F5F3FF"),
      textSecondary: new Color("#C7C4DB"),
      textMuted: new Color("#89869E"),
      trackBg: new Color("#302A43"),
      successHex: "#00F5A0", warningHex: "#FFE45E", dangerHex: "#FF3D81",
      nightHex: "#00E5FF", glowHex: "#FF36C7"
    },
    ocean: {
      isLight: false,
      bg1: "#071827",
      bg2: "#0B2B43",
      card: new Color("#10334A", 0.91),
      cardAlt: new Color("#0A2639", 0.90),
      cardStrong: new Color("#17445D", 0.96),
      pill: new Color("#1A4B64"),
      border: new Color("#286783", 0.62),
      glassLine: new Color("#8CEBFF", 0.12),
      textPrimary: new Color("#F0FCFF"),
      textSecondary: new Color("#B9DCE8"),
      textMuted: new Color("#7EA8B8"),
      trackBg: new Color("#1D4B63"),
      successHex: "#5EE0B5", warningHex: "#FFC857", dangerHex: "#FF718A",
      nightHex: "#7DD3FC", glowHex: "#22D3EE"
    },
    solaris: {
      isLight: true,
      bg1: "#FFF8E8",
      bg2: "#F9E8C5",
      card: new Color("#FFFCF4", 0.94),
      cardAlt: new Color("#F8EED8", 0.94),
      cardStrong: new Color("#FFFFFF", 0.98),
      pill: new Color("#F0DFB9"),
      border: new Color("#D8BE85", 0.76),
      glassLine: new Color("#FFFFFF", 0.8),
      textPrimary: new Color("#392A10"),
      textSecondary: new Color("#67522B"),
      textMuted: new Color("#998052"),
      trackBg: new Color("#E8D6AB"),
      successHex: "#4F8A5B", warningHex: "#B26A2E", dangerHex: "#B33939",
      nightHex: "#8061A8", glowHex: "#F0A72F"
    },
    graphite: {
      isLight: false,
      bg1: "#181B20",
      bg2: "#0E1014",
      card: new Color("#23272F", 0.90),
      cardAlt: new Color("#1B1E25", 0.88),
      cardStrong: new Color("#2B303A", 0.94),
      pill: new Color("#2E333D", 0.84),
      border: new Color("#424854", 0.60),
      glassLine: new Color("#FFFFFF", 0.08),
      textPrimary: new Color("#F5F7FA"),
      textSecondary: new Color("#D1D5DB", 0.92),
      textMuted: new Color("#9CA3AF"),
      trackBg: new Color("#374151"),
      successHex: "#34D399",
      warningHex: "#FBBF24",
      dangerHex: "#F87171",
      nightHex: "#818CF8",
      glowHex: "#60A5FA"
    }
  };

  const base = palettes[effective] || palettes.aurora;
  const isLight = Boolean(base.isLight);
  const accentHex = isLight ? accentDef.lightHex : accentDef.hex;
  return {
    ...base,
    effectiveKey: effective,
    isLight,
    isMinimal: Boolean(base.isMinimal),
    cardRadius: cardRadii[settings.cardRadius] || 14,
    accentHex,
    accent: new Color(accentHex),
    glow: new Color(base.glowHex),
    success: new Color(base.successHex),
    warning: new Color(base.warningHex),
    danger: new Color(base.dangerHex),
    night: new Color(base.nightHex),
    accentSoft: new Color(accentHex, isLight ? 0.12 : 0.18),
    accentLine: new Color(accentHex, isLight ? 0.45 : 0.65)
  };
}

function adaptSubjectColorHex(hex, isLightTheme) {
  if (!hex || typeof hex !== "string") return isLightTheme ? "#007AFF" : "#38BDF8";
  if (!isLightTheme) return hex;
  const mapLight = {
    "#38BDF8": "#0284C7",
    "#34D399": "#059669",
    "#A78BFA": "#7C3AED",
    "#FBBF24": "#D97706",
    "#FB7185": "#E11D48",
    "#F97316": "#EA580C",
    "#2DD4BF": "#0D9488",
    "#C084FC": "#9333EA",
    "#60A5FA": "#2563EB",
    "#A3E635": "#65A30D"
  };
  return mapLight[hex.toUpperCase()] || hex;
}

// ============================================================================
// 4. STORAGE MANAGER & 5. DATA MIGRATION ENGINE
// ============================================================================

const fm = FileManager.local();
const LIB_DIR = fm.libraryDirectory();
const STATE_PATH = fm.joinPath(LIB_DIR, STATE_FILENAME);
const BACKUP_PATH = fm.joinPath(LIB_DIR, BACKUP_FILENAME);
const LEGACY_BACKUP_PATH = fm.joinPath(LIB_DIR, LEGACY_BACKUP_FILENAME);
const BG_IMAGE_PATH = fm.joinPath(LIB_DIR, BG_IMAGE_FILENAME);

function toISODate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseISODate(iso) {
  if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate(), 0, 0, 0, 0);
  }
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

function parseHHMM(str, fallbackH = 0, fallbackM = 0) {
  if (typeof str !== "string" || !str.includes(":")) return { h: fallbackH, m: fallbackM };
  const [hs, ms] = str.split(":");
  const h = parseInt(hs, 10);
  const m = parseInt(ms, 10);
  return {
    h: Number.isInteger(h) && h >= 0 && h <= 23 ? h : fallbackH,
    m: Number.isInteger(m) && m >= 0 && m <= 59 ? m : fallbackM
  };
}

function isValidHHMM(str) {
  return typeof str === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(str.trim());
}

function normalizeHHMM(str) {
  const { h, m } = parseHHMM(str.trim(), 8, 0);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function lessonCapFor(layout, family, autoCap) {
  const familyCap = { small: 1, medium: 2, large: 10 }[family] || autoCap;
  const setting = Number.isInteger(layout && layout.lessonsPerDay) ? layout.lessonsPerDay : -1;
  if (setting === 0) return familyCap;
  if (setting > 0) return Math.min(setting, familyCap);
  const profileCaps = { "2x2": 1, "4x2": 2, "4x4": 10, "4x6": 10 };
  const profileCap = profileCaps[layout && layout.widgetSize] || autoCap;
  return Math.min(profileCap, familyCap);
}

function createEmptyStore(todayISO, lang = "uk") {
  return {
    schemaVersion: SCHEMA_VERSION,
    isConfigured: false,
    profile: {
      institution: "",
      course: "",
      group: "",
      name: "",
      birthday: "",
      defaultRoom: ""
    },
    schedule: {
      activeDays: [1, 2, 3, 4, 5],
      slots: [
        { slot: 1, start: "08:30", end: "09:15" },
        { slot: 2, start: "09:25", end: "10:10" },
        { slot: 3, start: "10:20", end: "11:05" },
        { slot: 4, start: "11:25", end: "12:10" },
        { slot: 5, start: "12:20", end: "13:05" }
      ],
      breaks: [
        { id: "brk_default_1", afterSlot: 3, start: "11:05", end: "11:25", label: "" }
      ],
      subjects: [],
      timetable: { "1": [], "2": [], "3": [], "4": [], "5": [] },
      timetableB: {},
      alternatingWeeks: false,
      weekAnchor: "",
      vacations: [],
      overrides: {}
    },
    tasks: [],
    exams: [],
    attendance: {},
    calendar: {
      anchorDate: todayISO,
      offset: 0
    },
    settings: {
      language: lang,
      theme: "aurora",
      styleTweaks: sanitizeStyleTweaks(null),
      styleSync: null,
      accent: "blue",
      bgStyle: "glow",
      cardRadius: "rounded",
      gradeScale: 10,
      reminders: { lessons: 0, tasks: false, exams: false },
      gpaTarget: 0,
      attendanceLimit: 3,
      debugState: "",
      layout: defaultWidgetLayout(),
      lockScreen: defaultLockScreenSettings(),
      celebration: defaultCelebrationSettings(),
      use12Hour: false,
      showBattery: true,
      nightModeTrigger: "after_classes",
      nightStartHour: 21,
      morningEndHour: 7,
      useBgImage: false,
      previewFamily: "large",
      weekendStats: "auto",
      weeklyTaskGoal: 10,
      weeklyStudyGoalHours: 30
    }
  };
}

function migrateLegacyDate(ddmm, now) {
  if (!ddmm || typeof ddmm !== "string" || !ddmm.includes(".")) return toISODate(now);
  const [dd, mm] = ddmm.split(".").map(Number);
  const y = (mm && mm < now.getMonth() + 1) ? now.getFullYear() + 1 : now.getFullYear();
  return toISODate(new Date(y, (mm || 1) - 1, dd || 1));
}

function migrateFromLegacyV1(raw, todayISO, now) {
  try {
    if (!fm.fileExists(LEGACY_BACKUP_PATH)) {
      fm.writeString(LEGACY_BACKUP_PATH, JSON.stringify(raw, null, 2));
    }
  } catch (e) {}

  // v1 files only stored tasks, exams, overrides and settings — the schedule
  // itself lived in the old script. Start from a clean, generic store and
  // preserve only the user's own data below.
  const store = validateAndSanitizeStore(raw, todayISO);

  if (raw.overrides && typeof raw.overrides === "object") {
    for (const [isoKey, dayObj] of Object.entries(raw.overrides)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(isoKey) && dayObj && typeof dayObj === "object") {
        store.schedule.overrides[isoKey] = {
          isDayOff: Boolean(dayObj.isDayOff),
          slots: dayObj.slots ? { ...dayObj.slots } : { ...dayObj }
        };
      }
    }
  }

  if (Array.isArray(raw.tasks)) {
    store.tasks = raw.tasks.map((tk, idx) => {
      const parsedTime = parseHHMM(tk.dueTime || "23:59", 23, 59);
      const dueTime = `${String(parsedTime.h).padStart(2, "0")}:${String(parsedTime.m).padStart(2, "0")}`;
      return {
        id: tk.id || `task_mig_${idx}_${Date.now()}`,
        title: String(tk.title || "").trim(),
        subject: String(tk.subject || "").trim(),
        dateISO: tk.dateISO || migrateLegacyDate(tk.dueDate, now),
        dueTime,
        done: Boolean(tk.done),
        doneAt: null
      };
    }).filter(x => x.title.length > 0);
  }

  if (Array.isArray(raw.exams)) {
    store.exams = raw.exams.map((ex, idx) => ({
      id: ex.id || `exam_mig_${idx}_${Date.now()}`,
      subject: String(ex.subject || "").trim(),
      dateISO: ex.dateISO || migrateLegacyDate(ex.date, now),
      topic: String(ex.topic || "").trim(),
      grade: ex.grade !== undefined && ex.grade !== null ? String(ex.grade).trim() : ""
    })).filter(x => x.subject.length > 0);
  }

  const styleMap = { oled: "oled", graphite: "graphite", carbon: "dark" };
  if (raw.style && styleMap[raw.style]) {
    store.settings.theme = styleMap[raw.style];
  }
  store.calendar.anchorDate = raw.date || todayISO;
  store.calendar.offset = Number.isInteger(raw.offset) ? raw.offset : 0;

  return store;
}

// One damaged entry must not cost the whole saved timetable.
const isRecord = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const STYLE_TOKEN = /^[A-Za-z0-9_-]{22,64}$/;

// { token, appliedAt, localAt, checkedAt }: times in ms; null without a token.
function sanitizeStyleSync(raw) {
  if (!isRecord(raw) || !STYLE_TOKEN.test(String(raw.token || ""))) return null;
  const time = value => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.trunc(Number(value)) : 0);
  return { token: raw.token, appliedAt: time(raw.appliedAt), localAt: time(raw.localAt), checkedAt: time(raw.checkedAt) };
}
const records = list => (Array.isArray(list) ? list.filter(isRecord) : []);

// The same colors the bot writes: #RRGGBB, also from #RGB or RRGGBB.
function normalizeHexColor(value, fallback) {
  const raw = String(value || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toUpperCase()}`;
  return fallback;
}

function validateAndSanitizeStore(raw, todayISO) {
  const rawLang = raw?.settings?.language;
  const base = createEmptyStore(todayISO, ["uk", "ru", "en", "es"].includes(rawLang) ? rawLang : "uk");
  if (!raw || typeof raw !== "object") return base;

  base.schemaVersion = SCHEMA_VERSION;
  base.isConfigured = Boolean(raw.isConfigured);

  if (raw.profile && typeof raw.profile === "object") {
    base.profile.institution = String(raw.profile.institution || "");
    base.profile.course = String(raw.profile.course || "");
    base.profile.group = String(raw.profile.group || "");
    base.profile.name = String(raw.profile.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
    base.profile.birthday = normalizeBirthdayInput(raw.profile.birthday);
    base.profile.defaultRoom = String(raw.profile.defaultRoom || "");
  }

  if (raw.schedule && typeof raw.schedule === "object") {
    if (Array.isArray(raw.schedule.activeDays)) {
      const validDays = raw.schedule.activeDays.filter(d => Number.isInteger(d) && d >= 0 && d <= 6);
      base.schedule.activeDays = validDays.length > 0 ? [...new Set(validDays)].sort() : [1, 2, 3, 4, 5];
    }
    if (records(raw.schedule.slots).length > 0) {
      base.schedule.slots = records(raw.schedule.slots).map((s, idx) => ({
        slot: idx + 1,
        start: isValidHHMM(s.start) ? normalizeHHMM(s.start) : "08:30",
        end: isValidHHMM(s.end) ? normalizeHHMM(s.end) : "09:15"
      }));
    }
    if (Array.isArray(raw.schedule.breaks)) {
      base.schedule.breaks = records(raw.schedule.breaks).map((b, idx) => ({
        id: b.id || `brk_${idx}_${Date.now()}`,
        afterSlot: Number.isInteger(b.afterSlot) ? b.afterSlot : 1,
        start: isValidHHMM(b.start) ? normalizeHHMM(b.start) : "11:00",
        end: isValidHHMM(b.end) ? normalizeHHMM(b.end) : "11:15",
        label: String(b.label || "")
      }));
    }
    if (Array.isArray(raw.schedule.subjects)) {
      base.schedule.subjects = records(raw.schedule.subjects).map((sb, idx) => ({
        id: sb.id || `subj_${idx}_${Date.now()}`,
        name: String(sb.name || "Subject"),
        teacher: String(sb.teacher || ""),
        color: normalizeHexColor(sb.color, "#38BDF8"),
        room: String(sb.room || sb.note || ""),
        note: String(sb.note || ""),
        url: String(sb.url || "")
      }));
    }
    if (raw.schedule.timetable && typeof raw.schedule.timetable === "object") {
      base.schedule.timetable = {};
      for (let d = 0; d <= 6; d++) {
        const arr = raw.schedule.timetable[String(d)];
        base.schedule.timetable[String(d)] = Array.isArray(arr) ? arr.map(x => (x ? String(x) : null)) : [];
      }
    }
    if (raw.schedule.timetableB && typeof raw.schedule.timetableB === "object") {
      base.schedule.timetableB = {};
      for (let d = 0; d <= 6; d++) {
        const arr = raw.schedule.timetableB[String(d)];
        base.schedule.timetableB[String(d)] = Array.isArray(arr) ? arr.map(x => (x ? String(x) : null)) : [];
      }
    }
    base.schedule.alternatingWeeks = Boolean(raw.schedule.alternatingWeeks);
    base.schedule.weekAnchor = normalizeWeekAnchorISO(raw.schedule.weekAnchor);
    base.schedule.vacations = sanitizeVacations(raw.schedule.vacations);
    if (raw.schedule.overrides && typeof raw.schedule.overrides === "object") {
      base.schedule.overrides = {};
      for (const [iso, ov] of Object.entries(raw.schedule.overrides)) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(iso) && ov && typeof ov === "object") {
          base.schedule.overrides[iso] = {
            isDayOff: Boolean(ov.isDayOff),
            slots: ov.slots && typeof ov.slots === "object" ? { ...ov.slots } : {}
          };
        }
      }
    }
  }

  if (Array.isArray(raw.tasks)) {
    base.tasks = records(raw.tasks).map((tk, idx) => {
      const pt = parseHHMM(tk.dueTime || "23:59", 23, 59);
      const doneAt = typeof tk.doneAt === "string" && /^\d{4}-\d{2}-\d{2}/.test(tk.doneAt) ? tk.doneAt : null;
      return {
        id: tk.id || `task_${idx}_${Date.now()}`,
        title: String(tk.title || ""),
        subject: String(tk.subject || ""),
        dateISO: /^\d{4}-\d{2}-\d{2}$/.test(tk.dateISO) ? tk.dateISO : todayISO,
        dueTime: `${String(pt.h).padStart(2, "0")}:${String(pt.m).padStart(2, "0")}`,
        done: Boolean(tk.done),
        doneAt: tk.done ? doneAt : null
      };
    }).filter(x => x.title.trim().length > 0);
  }

  if (Array.isArray(raw.exams)) {
    base.exams = records(raw.exams).map((ex, idx) => ({
      id: ex.id || `exam_${idx}_${Date.now()}`,
      subject: String(ex.subject || ""),
      dateISO: /^\d{4}-\d{2}-\d{2}$/.test(ex.dateISO) ? ex.dateISO : todayISO,
      topic: String(ex.topic || ""),
      grade: ex.grade !== undefined && ex.grade !== null ? String(ex.grade) : ""
    })).filter(x => x.subject.trim().length > 0);
  }

  if (raw.attendance && typeof raw.attendance === "object") {
    base.attendance = {};
    for (const [subjectId, entry] of Object.entries(raw.attendance)) {
      if (!entry || typeof entry !== "object") continue;
      base.attendance[String(subjectId)] = {
        present: Number.isInteger(entry.present) ? Math.max(0, entry.present) : 0,
        absent: Number.isInteger(entry.absent) ? Math.max(0, entry.absent) : 0
      };
    }
  }

  if (raw.calendar && typeof raw.calendar === "object") {
    base.calendar.anchorDate = /^\d{4}-\d{2}-\d{2}$/.test(raw.calendar.anchorDate) ? raw.calendar.anchorDate : todayISO;
    base.calendar.offset = Number.isInteger(raw.calendar.offset) ? raw.calendar.offset : 0;
  }

  if (raw.settings && typeof raw.settings === "object") {
    const s = raw.settings;
    base.settings.language = ["uk", "ru", "en", "es"].includes(s.language) ? s.language : "uk";
    const allowedThemes = [
      "system", "minimal_light", "minimal_dark", "oled", "swiss_grid", "paper",
      "latte", "sakura", "mint", "cyber", "matrix", "rgb_gamer", "nord",
      "aurora", "sunset", "ocean", "solaris", "light", "dark", "graphite",
      ...catalogThemeIds(CATALOG)
    ];
    base.settings.theme = allowedThemes.includes(s.theme) ? s.theme : "aurora";
    // Tweaks on top of a catalog style; kept when the style or the timetable changes.
    base.settings.styleTweaks = sanitizeStyleTweaks(s.styleTweaks, CATALOG);
    // The link to the style the person picks in the bot; never part of the timetable.
    base.settings.styleSync = sanitizeStyleSync(s.styleSync);
    base.settings.accent = ACCENTS[s.accent] ? s.accent : "blue";
    base.settings.bgStyle = s.bgStyle === "clean" ? "clean" : "glow";
    base.settings.cardRadius = ["sharp", "rounded", "pill"].includes(s.cardRadius) ? s.cardRadius : "rounded";
    base.settings.gradeScale = gradeScaleOf(s);
    base.settings.reminders = sanitizeReminderSettings(s.reminders);
    base.settings.gpaTarget = Number.isFinite(Number(s.gpaTarget)) ? Math.max(0, Math.min(base.settings.gradeScale, Number(s.gpaTarget))) : 0;
    base.settings.attendanceLimit = Number.isInteger(s.attendanceLimit) ? Math.max(0, Math.min(100, s.attendanceLimit)) : 3;
    base.settings.debugState = ["in_lesson", "big_break", "weekend_recap", "exam_tomorrow"].includes(s.debugState) ? s.debugState : "";
    base.settings.layout = sanitizeWidgetLayout(s.layout);
    base.settings.lockScreen = sanitizeLockScreenSettings(s.lockScreen);
    base.settings.celebration = sanitizeCelebrationSettings(s.celebration);
    base.settings.use12Hour = Boolean(s.use12Hour);
    base.settings.showBattery = s.showBattery !== false;
    base.settings.nightModeTrigger = s.nightModeTrigger === "fixed_hour" ? "fixed_hour" : "after_classes";
    base.settings.nightStartHour = Number.isInteger(s.nightStartHour) && s.nightStartHour >= 17 && s.nightStartHour <= 23 ? s.nightStartHour : 21;
    base.settings.morningEndHour = Number.isInteger(s.morningEndHour) && s.morningEndHour >= 4 && s.morningEndHour <= 10 ? s.morningEndHour : 7;
    base.settings.useBgImage = Boolean(s.useBgImage);
    base.settings.previewFamily = ["small", "medium", "large"].includes(s.previewFamily) ? s.previewFamily : "large";
    base.settings.weekendStats = ["auto", "always", "off"].includes(s.weekendStats) ? s.weekendStats : "auto";
    base.settings.weeklyTaskGoal = Number.isFinite(Number(s.weeklyTaskGoal)) && Number(s.weeklyTaskGoal) >= 1 && Number(s.weeklyTaskGoal) <= 100
      ? Math.round(Number(s.weeklyTaskGoal)) : 10;
    base.settings.weeklyStudyGoalHours = Number.isFinite(Number(s.weeklyStudyGoalHours)) && Number(s.weeklyStudyGoalHours) >= 1 && Number(s.weeklyStudyGoalHours) <= 80
      ? Math.round(Number(s.weeklyStudyGoalHours)) : 30;
  }

  if (base.calendar.anchorDate !== todayISO) {
    base.calendar.anchorDate = todayISO;
    base.calendar.offset = 0;
  }

  return base;
}

// Every "✏️ Change" in the bot makes a script with a new state file. The newest
// earlier state of the same class keeps its tasks, exams, absences and date
// changes; a script for another class (a second child) starts clean.
const STATE_FILE_PATTERN = /^student-planner-(\d{6,20})\.json$/;

function previousStateOf(store, todayISO) {
  const own = STATE_FILENAME.match(STATE_FILE_PATTERN);
  if (!own) return null;
  let names = [];
  try {
    names = fm.listContents(LIB_DIR);
  } catch (e) {
    return null;
  }
  const candidates = names
    .map(name => String(name).match(STATE_FILE_PATTERN))
    .filter(match => match && match[1] !== own[1])
    // Newest first: the ids are times, compared as digit strings.
    .sort((a, b) => b[1].length - a[1].length || (b[1] > a[1] ? 1 : b[1] < a[1] ? -1 : 0));
  const group = value => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
  for (const match of candidates) {
    try {
      const previous = validateAndSanitizeStore(JSON.parse(fm.readString(fm.joinPath(LIB_DIR, match[0]))), todayISO);
      if (!group(store.profile.group)) return null;
      if (group(previous.profile.group) !== group(store.profile.group)) continue;
      const name = store.profile.name.trim();
      const previousName = previous.profile.name.trim();
      if (name && previousName && name !== previousName) continue;
      return previous;
    } catch (e) {
      // An unreadable file is skipped, the next older one may be fine.
    }
  }
  return null;
}

function carryPersonalData(store, previous) {
  if (!previous) return store;
  if (store.tasks.length === 0) store.tasks = previous.tasks;
  // "grade_N" items come from the builder's grade field: the new script has the current list.
  const fromBuilder = exam => /^grade_\d+$/.test(String(exam.id));
  const newIds = new Set(store.exams.map(exam => exam.id));
  store.exams = [...previous.exams.filter(exam => !fromBuilder(exam) && !newIds.has(exam.id)), ...store.exams];
  if (Object.keys(store.attendance).length === 0) store.attendance = previous.attendance;
  if (Object.keys(store.schedule.overrides).length === 0) store.schedule.overrides = previous.schedule.overrides;
  if (!store.settings.styleSync && previous.settings && previous.settings.styleSync) {
    store.settings.styleSync = previous.settings.styleSync;
  }
  return store;
}

function loadStore(now) {
  const todayISO = toISODate(now);
  if (!fm.fileExists(STATE_PATH)) {
    if (EMBEDDED_PRESET && typeof EMBEDDED_PRESET === "object") {
      const presetStore = validateAndSanitizeStore(EMBEDDED_PRESET, todayISO);
      presetStore.isConfigured = true;
      carryPersonalData(presetStore, previousStateOf(presetStore, todayISO));
      saveStore(presetStore);
      return presetStore;
    }
    return createEmptyStore(todayISO, "uk");
  }
  try {
    const rawStr = fm.readString(STATE_PATH);
    const parsed = JSON.parse(rawStr);
    if (parsed && typeof parsed === "object") {
      const schema = Number(parsed.schemaVersion) || 0;
      if (schema < 2) {
        const migrated = migrateFromLegacyV1(parsed, todayISO, now);
        saveStore(migrated);
        return migrated;
      }
      if (schema < SCHEMA_VERSION) {
        const upgraded = validateAndSanitizeStore(parsed, todayISO);
        saveStore(upgraded);
        return upgraded;
      }
      return validateAndSanitizeStore(parsed, todayISO);
    }
  } catch (e) {
    try {
      if (fm.fileExists(BACKUP_PATH)) {
        const bak = JSON.parse(fm.readString(BACKUP_PATH));
        return validateAndSanitizeStore(bak, todayISO);
      }
    } catch (e2) {}
  }
  return createEmptyStore(todayISO, "uk");
}

// Replaces the data with a saved copy (a file, the clipboard or the backup).
// Throws when the text is not saved planner data, and then changes nothing.
function applyImportedStore(store, text, now) {
  const parsed = JSON.parse(String(text == null ? "" : text));
  // Saved data always has a timetable part; anything else would wipe it.
  if (!isRecord(parsed) || !isRecord(parsed.schedule)) throw new Error("Not planner data");
  const imported = validateAndSanitizeStore(parsed, toISODate(now));
  imported.isConfigured = true;
  Object.assign(store, imported);
  saveStore(store);
}

// The file picker rejects when the person closes it.
async function readPickedFile() {
  const path = await DocumentPicker.openFile();
  const files = FileManager.local();
  if (typeof files.isFileStoredIniCloud === "function" && files.isFileStoredIniCloud(path)) {
    await files.downloadFileFromiCloud(path);
  }
  return files.readString(path);
}

function saveStore(store) {
  store.schemaVersion = SCHEMA_VERSION;
  fm.writeString(STATE_PATH, JSON.stringify(store));
}

function createManualBackup(store) {
  fm.writeString(BACKUP_PATH, JSON.stringify(store, null, 2));
}

function loadCustomBgImage(settings) {
  // A car style shows its car (cached on the phone); the person's own photo is for the other styles.
  const res = resolveCatalogTheme(CATALOG, settings.theme, settings.styleTweaks);
  if (res && res.bgPreset) return readCachedBgPreset(res.bgPreset);
  if (!settings.useBgImage) return null;
  try {
    if (fm.fileExists(BG_IMAGE_PATH)) {
      return fm.readImage(BG_IMAGE_PATH);
    }
  } catch (e) {}
  return null;
}

// ============================================================================
// 6. SCHEDULE ENGINE & 7. SMART TIME ENGINE & 8. CALENDAR ENGINE
// ============================================================================

function formatTimeDisplay(hhmm, use12h) {
  const { h, m } = parseHHMM(hhmm, 0, 0);
  const mm = String(m).padStart(2, "0");
  if (!use12h) {
    return `${String(h).padStart(2, "0")}:${mm}`;
  }
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm} ${period}`;
}

function dateAtHHMM(baseDate, hhmm) {
  const { h, m } = parseHHMM(hhmm, 0, 0);
  return new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), h, m, 0, 0);
}

function formatShortDate(d, lang) {
  const dict = I18N[lang] || I18N.uk;
  return `${dict.weekdaysShort[d.getDay()]}, ${d.getDate()} ${dict.monthsShort[d.getMonth()]}`;
}

function formatDayMonth(iso, lang) {
  const d = parseISODate(iso);
  if (lang === "es") {
    return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`;
  }
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatFullDate(iso, lang) {
  const d = parseISODate(iso);
  const dict = I18N[lang] || I18N.uk;
  return `${dict.weekdaysFull[d.getDay()]}, ${d.getDate()} ${dict.monthsShort[d.getMonth()]} ${d.getFullYear()}`;
}

function diffDaysLabel(iso, now, lang) {
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetMid = parseISODate(iso);
  const diff = Math.round((targetMid - todayMid) / 86400000);
  if (diff === 0) return t(lang, "today");
  if (diff === 1) return t(lang, "tomorrow");
  if (diff === -1) return t(lang, "yesterday");
  if (diff > 1) return t(lang, "inDays", diff);
  return t(lang, "daysAgo", Math.abs(diff));
}

function getSubjectById(store, subjId) {
  if (!subjId) return null;
  return store.schedule.subjects.find(s => s.id === subjId) || null;
}

// Days since 1970-01-01 for a valid YYYY-MM-DD between 2000 and 2100, else null.
function isoDayNumber(iso) {
  if (typeof iso !== "string") return null;
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 2000 || y > 2100) return null;
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return Math.round(ms / 86400000);
}

function isoFromDayNumber(n) {
  return new Date(n * 86400000).toISOString().slice(0, 10);
}

// 1970-01-01 was a Thursday, so (n + 3) % 7 is 0 on Mondays.
function mondayDayNumber(n) {
  return n - (((n + 3) % 7) + 7) % 7;
}

function normalizeWeekAnchorISO(value) {
  const n = isoDayNumber(value);
  return n === null ? "" : isoFromDayNumber(mondayDayNumber(n));
}

function sanitizeVacations(list) {
  if (!Array.isArray(list)) return [];
  const result = [];
  for (const item of list) {
    if (result.length >= MAX_VACATIONS) break;
    if (!item || typeof item !== "object") continue;
    const from = isoDayNumber(item.from);
    const to = isoDayNumber(item.to);
    if (from === null || to === null || to < from || to - from + 1 > MAX_VACATION_DAYS) continue;
    const name = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim().slice(0, MAX_VACATION_NAME) : "";
    result.push({ from: item.from, to: item.to, name });
  }
  return result.sort((a, b) => a.from.localeCompare(b.from));
}

// The holiday that contains the date (a Date or YYYY-MM-DD), or null.
function vacationOn(store, date) {
  const iso = typeof date === "string" ? date : toISODate(date);
  for (const vac of store.schedule.vacations || []) {
    if (vac.from <= iso && iso <= vac.to) return vac;
  }
  return null;
}

function hasOverrideLessons(ov) {
  return Boolean(ov && ov.slots && Object.values(ov.slots).some(s => s && !s.cancelled && (s.subject || s.subjectId)));
}

// 0 in Week 1, 1 in Week 2.
function weekParity(store, date) {
  const anchor = isoDayNumber(store.schedule.weekAnchor) ?? isoDayNumber(DEFAULT_WEEK_ANCHOR);
  const day = isoDayNumber(toISODate(date));
  if (day === null || anchor === null) return 0;
  const index = Math.floor((day - mondayDayNumber(anchor)) / 7);
  return ((index % 2) + 2) % 2;
}

function setCurrentWeek(store, now, weekNumber) {
  const today = isoDayNumber(toISODate(now));
  if (today === null) return;
  const monday = mondayDayNumber(today);
  store.schedule.weekAnchor = isoFromDayNumber(weekNumber === 2 ? monday - 7 : monday);
}

function isDateSchoolDay(store, dateObj) {
  const iso = toISODate(dateObj);
  const ov = store.schedule.overrides[iso];
  if (ov && ov.isDayOff) return false;
  // A lesson added for one date still happens during the holidays.
  if (vacationOn(store, iso)) return hasOverrideLessons(ov);
  const dow = dateObj.getDay();
  const isBaseActive = store.schedule.activeDays.includes(dow);
  if (!isBaseActive && ov && ov.slots && Object.keys(ov.slots).length > 0) {
    return true;
  }
  return isBaseActive;
}

function getResolvedDaySchedule(store, targetDate) {
  const iso = toISODate(targetDate);
  const dow = targetDate.getDay();
  const ov = store.schedule.overrides[iso];

  const vacation = vacationOn(store, iso);
  if (!isDateSchoolDay(store, targetDate)) {
    return { isFreeDay: true, lessons: [], breaks: [], vacation };
  }

  const useWeekB = Boolean(
    store.schedule.alternatingWeeks &&
    store.schedule.timetableB &&
    weekParity(store, targetDate) === 1
  );
  const activeTimetable = useWeekB ? store.schedule.timetableB : store.schedule.timetable;
  const dayPlan = vacation ? [] : (activeTimetable[String(dow)] || []);
  const defaultRoom = store.profile.defaultRoom || "";
  const lessons = [];

  for (let i = 0; i < store.schedule.slots.length; i++) {
    const slotDef = store.schedule.slots[i];
    const slotNum = slotDef.slot;
    const subjId = dayPlan[i] || null;
    const subj = getSubjectById(store, subjId);
    const slotOv = ov && ov.slots ? ov.slots[String(slotNum)] : null;

    if (slotOv && slotOv.cancelled) continue;

    if (slotOv && (slotOv.subject || slotOv.subjectId)) {
      const ovSubj = slotOv.subjectId ? getSubjectById(store, slotOv.subjectId) : null;
      lessons.push({
        slot: slotNum,
        start: slotOv.start || slotDef.start,
        end: slotOv.end || slotDef.end,
        subject: slotOv.subject || ovSubj?.name || subj?.name || "—",
        teacher: slotOv.teacher || ovSubj?.teacher || subj?.teacher || "",
        color: "#FF375F",
        room: slotOv.room || defaultRoom,
        isOverride: true
      });
    } else if (subj) {
      lessons.push({
        slot: slotNum,
        start: slotDef.start,
        end: slotDef.end,
        subject: subj.name,
        teacher: subj.teacher || "",
        color: subj.color || "#38BDF8",
        room: subj.room || defaultRoom,
        isOverride: false
      });
    }
  }

  const breaks = (store.schedule.breaks || []).map(b => ({ ...b }));
  return {
    isFreeDay: lessons.length === 0,
    lessons,
    breaks,
    vacation
  };
}

function findNextSchoolDate(store, startDate, includeStartDate = false) {
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  if (!includeStartDate) cursor.setDate(cursor.getDate() + 1);
  // Holiday days do not use up the 30 ordinary days looked at.
  for (let guard = 0, ordinary = 0; guard < 400 && ordinary < 30; guard++) {
    const resolved = getResolvedDaySchedule(store, cursor);
    if (!resolved.isFreeDay && resolved.lessons.length > 0) {
      return { date: cursor, resolved };
    }
    if (!resolved.vacation) ordinary++;
    cursor.setDate(cursor.getDate() + 1);
  }
  return { date: cursor, resolved: { isFreeDay: true, lessons: [], breaks: [] } };
}

function getDateByNavigationOffset(store, now, offset) {
  const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (offset === 0) return base;
  const dir = offset > 0 ? 1 : -1;
  let rem = Math.abs(offset);
  const cursor = new Date(base);
  for (let guard = 0; guard < 365 && rem > 0; guard++) {
    cursor.setDate(cursor.getDate() + dir);
    if (isDateSchoolDay(store, cursor)) rem--;
  }
  return cursor;
}

function evaluateScheduleState(store, now, targetDate, isViewingToday) {
  const resolved = getResolvedDaySchedule(store, targetDate);
  const { lessons, breaks, isFreeDay } = resolved;
  const vacation = resolved.vacation || null;

  if (!isViewingToday) {
    if (isFreeDay || lessons.length === 0) {
      return {
        mode: "day_off",
        vacation,
        lesson: null,
        nextLesson: null,
        activeBreak: null,
        targetTime: null,
        progress: 0,
        lessons,
        breaks
      };
    }
    return {
      mode: "preview",
      lesson: lessons[0],
      nextLesson: lessons[1] || null,
      activeBreak: null,
      targetTime: null,
      progress: 0,
      lessons,
      breaks
    };
  }

  if (isFreeDay || lessons.length === 0) {
    return {
      mode: "day_off",
      vacation,
      lesson: null,
      nextLesson: null,
      activeBreak: null,
      targetTime: null,
      progress: 0,
      lessons: [],
      breaks: []
    };
  }

  for (let i = 0; i < lessons.length; i++) {
    const les = lessons[i];
    const a = dateAtHHMM(now, les.start);
    const b = dateAtHHMM(now, les.end);
    if (now >= a && now < b) {
      return {
        mode: "in_lesson",
        lesson: les,
        nextLesson: lessons[i + 1] || null,
        activeBreak: null,
        targetTime: b,
        progress: Math.max(0, Math.min(1, (now - a) / (b - a))),
        lessons,
        breaks
      };
    }
  }

  for (const brk of breaks) {
    const bStart = dateAtHHMM(now, brk.start);
    const bEnd = dateAtHHMM(now, brk.end);
    if (now >= bStart && now < bEnd) {
      const nextLes = lessons.find(l => dateAtHHMM(now, l.start) >= bEnd) || null;
      return {
        mode: "break",
        lesson: nextLes,
        nextLesson: nextLes,
        activeBreak: brk,
        targetTime: bEnd,
        progress: Math.max(0, Math.min(1, (now - bStart) / (bEnd - bStart))),
        lessons,
        breaks
      };
    }
  }

  for (let i = 0; i < lessons.length; i++) {
    const les = lessons[i];
    const a = dateAtHHMM(now, les.start);
    if (now < a) {
      return {
        mode: "before_first",
        lesson: les,
        nextLesson: lessons[i + 1] || null,
        activeBreak: null,
        targetTime: a,
        progress: 0,
        lessons,
        breaks
      };
    }
  }

  return {
    mode: "after_lessons",
    lesson: null,
    nextLesson: null,
    activeBreak: null,
    targetTime: null,
    progress: 1,
    lessons,
    breaks
  };
}

function shouldUseNightMode(store, now, state, isViewingToday) {
  if (!isViewingToday) return false;
  const hr = now.getHours();
  const morningEnd = store.settings.morningEndHour ?? 7;

  if (state.vacation) {
    // Holidays: only the last evening previews the first school day.
    if (hr < morningEnd) return false;
    const evening = store.settings.nightModeTrigger === "fixed_hour"
      ? hr >= (store.settings.nightStartHour ?? 21)
      : hr >= 20;
    if (!evening) return false;
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return toISODate(findNextSchoolDate(store, now, false).date) === toISODate(tomorrow);
  }

  if (hr < morningEnd) return true;

  if (store.settings.nightModeTrigger === "fixed_hour") {
    return hr >= (store.settings.nightStartHour ?? 21);
  }
  if (state.mode === "after_lessons") return true;
  if (state.mode === "day_off" && hr >= 20) return true;
  return false;
}

function computeNextRefreshDate(store, now, state, isNight) {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 1, 0, 0);
  const birthday = birthdayInfo(store.profile && store.profile.birthday, now);
  // A birthday greeting must disappear right after midnight even when the
  // normal cadence is a lesson timer or the morning wake-up.
  const clampToMidnight = value => (birthday.active && midnight < value ? midnight : value);
  if (isNight) {
    const morningEnd = store.settings.morningEndHour ?? 7;
    const wake = new Date(now.getFullYear(), now.getMonth(), now.getDate(), morningEnd, 0, 0, 0);
    if (now >= wake) wake.setDate(wake.getDate() + 1);
    return clampToMidnight(wake);
  }
  if (state.targetTime && state.targetTime > now) {
    return clampToMidnight(state.targetTime);
  }
  const in15 = new Date(now.getTime() + 15 * 60 * 1000);
  return clampToMidnight(in15 < midnight ? in15 : midnight);
}

// ============================================================================
// 9. TASK MANAGER & 10. EXAM MANAGER
// ============================================================================

function getActiveTasks(store) {
  return (store.tasks || [])
    .filter(tk => !tk.done)
    .map(tk => {
      const d = parseISODate(tk.dateISO);
      const { h, m } = parseHHMM(tk.dueTime, 23, 59);
      d.setHours(h, m, 0, 0);
      return { ...tk, dueTimestamp: d.getTime() };
    })
    .sort((a, b) => a.dueTimestamp - b.dueTimestamp);
}

function getExamSummary(store, now) {
  const todayISO = toISODate(now);
  const all = [...(store.exams || [])].sort((a, b) => a.dateISO.localeCompare(b.dateISO));
  const graded = all.filter(e => e.grade !== "" && e.grade !== null && !isNaN(Number(e.grade)));
  const avg = graded.length > 0
    ? (graded.reduce((sum, e) => sum + Number(e.grade), 0) / graded.length).toFixed(1)
    : null;
  const upcoming = all.filter(e => (e.grade === "" || e.grade === null) && e.dateISO >= todayISO);
  return {
    all,
    graded,
    avg,
    upcoming,
    nextExam: upcoming[0] || null,
    lastGraded: graded[graded.length - 1] || null
  };
}

// ============================================================================
// 10b. WEEKLY STATS ENGINE (weekend recap, load, streak, free windows)
// ============================================================================

function toMinutes(hhmm) {
  const p = parseHHMM(hhmm, 0, 0);
  return p.h * 60 + p.m;
}

function minutesToHHMM(mins) {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function getWeekRange(now, weekStartsOn = WEEK_STARTS_ON) {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = (day.getDay() - weekStartsOn + 7) % 7;
  const start = new Date(day);
  start.setDate(day.getDate() - diff);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return { start, end, startISO: toISODate(start), endISO: toISODate(end) };
}

function getWeekdayIndex(date, weekStartsOn = WEEK_STARTS_ON) {
  return (date.getDay() - weekStartsOn + 7) % 7;
}

function getWeekNumber(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
}

function formatWeekRangeLabel(range, lang) {
  const dict = I18N[lang] || I18N.uk;
  const a = range.start;
  const b = range.end;
  if (a.getMonth() === b.getMonth()) {
    return `${a.getDate()}–${b.getDate()} ${dict.monthsShort[a.getMonth()]}`;
  }
  return `${a.getDate()} ${dict.monthsShort[a.getMonth()]} – ${b.getDate()} ${dict.monthsShort[b.getMonth()]}`;
}

function getTaskDoneISO(task) {
  if (!task || !task.done) return null;
  if (typeof task.doneAt === "string" && /^\d{4}-\d{2}-\d{2}/.test(task.doneAt)) {
    return task.doneAt.slice(0, 10);
  }
  return task.dateISO || null;
}

function getStreak(store, now) {
  const doneByDay = {};
  for (const task of store.tasks || []) {
    const iso = getTaskDoneISO(task);
    if (iso) doneByDay[iso] = (doneByDay[iso] || 0) + 1;
  }
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!doneByDay[toISODate(cursor)]) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  for (let guard = 0; guard < 90; guard++) {
    if (doneByDay[toISODate(cursor)]) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

function computeFreeWindows(lessons, breaks, minMinutes = 15) {
  const busy = [];
  for (const lesson of lessons || []) {
    const start = toMinutes(lesson.start);
    const end = toMinutes(lesson.end);
    if (end > start) busy.push({ start, end });
  }
  for (const brk of breaks || []) {
    const start = toMinutes(brk.start);
    const end = toMinutes(brk.end);
    if (end > start) busy.push({ start, end });
  }
  busy.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const interval of busy) {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  const windows = [];
  for (let i = 0; i < merged.length - 1; i++) {
    const gapStart = merged[i].end;
    const gapEnd = merged[i + 1].start;
    if (gapEnd - gapStart >= minMinutes) {
      windows.push({
        start: minutesToHHMM(gapStart),
        end: minutesToHHMM(gapEnd),
        minutes: gapEnd - gapStart
      });
    }
  }
  return windows;
}

function getLoadLabel(percent, lang) {
  if (percent < 35) return t(lang, "statsLoadLight");
  if (percent < 65) return t(lang, "statsLoadBalanced");
  if (percent < 85) return t(lang, "statsLoadHeavy");
  return t(lang, "statsLoadIntense");
}

function getLoadColor(percent, C) {
  if (percent >= 85) return C.danger;
  if (percent >= 65) return C.warning;
  return C.success;
}

function getMomentumLabel(stats, lang) {
  if (stats.momentum > 0) return t(lang, "statsMomentumUp", stats.momentum);
  if (stats.momentum < 0) return t(lang, "statsMomentumDown", Math.abs(stats.momentum));
  return t(lang, "statsMomentumSame");
}

function getWeekMotivation(stats, lang) {
  if (stats.loadPercent >= 85 || stats.completionRate >= 0.85) return t(lang, "statsMotivationHigh");
  if (stats.loadPercent >= 45 || stats.completionRate >= 0.5) return t(lang, "statsMotivationMid");
  return t(lang, "statsMotivationLow");
}

function shouldShowWeekendRecap(store, now) {
  const mode = store.settings.weekendStats || "auto";
  if (mode === "off") return false;
  if (mode === "always") return true;
  const dow = now.getDay();
  return (dow === 0 || dow === 6) && !vacationOn(store, now);
}

function computeWeekStats(store, now) {
  const lang = store.settings.language;
  const range = getWeekRange(now);
  const todayISO = toISODate(now);
  const allTasks = store.tasks || [];
  const allExams = store.exams || [];

  const doneByDay = {};
  const dueByDay = {};
  for (const task of allTasks) {
    if (task.dateISO) dueByDay[task.dateISO] = (dueByDay[task.dateISO] || 0) + 1;
    const doneISO = getTaskDoneISO(task);
    if (doneISO) doneByDay[doneISO] = (doneByDay[doneISO] || 0) + 1;
  }

  const days = [];
  let lessonsTotal = 0;
  let minutesTotal = 0;
  let schoolDays = 0;
  let freeDays = 0;
  let busiestDay = null;
  const subjectCount = {};

  for (let i = 0; i < 7; i++) {
    const date = new Date(range.start);
    date.setDate(range.start.getDate() + i);
    const iso = toISODate(date);
    const resolved = getResolvedDaySchedule(store, date);
    const lessons = resolved.lessons || [];
    const minutes = lessons.reduce((sum, lesson) => {
      const start = toMinutes(lesson.start);
      const end = toMinutes(lesson.end);
      return sum + Math.max(0, end - start);
    }, 0);

    lessonsTotal += lessons.length;
    minutesTotal += minutes;
    if (lessons.length > 0) schoolDays++; else freeDays++;
    if (lessons.length > 0 && (!busiestDay || lessons.length > busiestDay.lessons.length)) {
      busiestDay = { date, iso, lessons };
    }
    for (const lesson of lessons) {
      subjectCount[lesson.subject] = (subjectCount[lesson.subject] || 0) + 1;
    }

    days.push({
      date,
      iso,
      dow: date.getDay(),
      label: I18N[lang].weekdaysShort[date.getDay()],
      lessons: lessons.length,
      minutes,
      tasksDone: doneByDay[iso] || 0,
      tasksDue: dueByDay[iso] || 0,
      isToday: iso === todayISO,
      isWeekend: date.getDay() === 0 || date.getDay() === 6
    });
  }

  const weekTasks = allTasks.filter(task => task.dateISO >= range.startISO && task.dateISO <= range.endISO);
  const doneThisWeek = allTasks.filter(task => {
    const doneISO = getTaskDoneISO(task);
    return doneISO && doneISO >= range.startISO && doneISO <= range.endISO;
  });
  const remainingWeek = weekTasks.filter(task => !task.done);
  const overdue = allTasks.filter(task => !task.done && task.dateISO < todayISO);
  const completedDue = weekTasks.filter(task => task.done).length;
  const completionRate = weekTasks.length > 0
    ? completedDue / weekTasks.length
    : (doneThisWeek.length > 0 ? 1 : 0);

  const taskGoal = store.settings.weeklyTaskGoal || 10;
  const goalRate = Math.min(1, doneThisWeek.length / Math.max(1, taskGoal));

  const lastWeekStart = new Date(range.start);
  lastWeekStart.setDate(lastWeekStart.getDate() - 7);
  const lastWeekEnd = new Date(range.start);
  lastWeekEnd.setDate(lastWeekEnd.getDate() - 1);
  const lastWeekDone = allTasks.filter(task => {
    const doneISO = getTaskDoneISO(task);
    return doneISO && doneISO >= toISODate(lastWeekStart) && doneISO <= toISODate(lastWeekEnd);
  }).length;
  const momentum = doneThisWeek.length - lastWeekDone;

  const weekExams = allExams.filter(exam => exam.dateISO >= range.startISO && exam.dateISO <= range.endISO);
  const gradedWeek = weekExams.filter(exam => exam.grade !== "" && exam.grade !== null && !isNaN(Number(exam.grade)));
  const weekAvg = gradedWeek.length > 0
    ? (gradedWeek.reduce((sum, exam) => sum + Number(exam.grade), 0) / gradedWeek.length).toFixed(1)
    : null;
  const upcomingExams = allExams
    .filter(exam => (exam.grade === "" || exam.grade === null) && exam.dateISO >= todayISO)
    .sort((a, b) => a.dateISO.localeCompare(b.dateISO));

  const targetHours = store.settings.weeklyStudyGoalHours || 30;
  const loadPercent = Math.min(100, Math.round((minutesTotal / Math.max(1, targetHours * 60)) * 100));

  let topSubject = null;
  let topSubjectCount = 0;
  for (const [name, count] of Object.entries(subjectCount)) {
    if (count > topSubjectCount) {
      topSubject = name;
      topSubjectCount = count;
    }
  }

  const nextStart = new Date(range.start);
  nextStart.setDate(nextStart.getDate() + 7);
  const nextEnd = new Date(nextStart);
  nextEnd.setDate(nextEnd.getDate() + 6);
  let nextLessons = 0;
  for (let i = 0; i < 7; i++) {
    const date = new Date(nextStart);
    date.setDate(nextStart.getDate() + i);
    nextLessons += getResolvedDaySchedule(store, date).lessons.length;
  }
  const nextExamsCount = allExams.filter(exam => exam.dateISO >= toISODate(nextStart) && exam.dateISO <= toISODate(nextEnd)).length;

  const todayResolved = getResolvedDaySchedule(store, now);
  const freeWindows = computeFreeWindows(todayResolved.lessons, todayResolved.breaks);
  const weekProgress = Math.max(0, Math.min(1, (now.getTime() - range.start.getTime()) / (range.end.getTime() - range.start.getTime())));

  return {
    range,
    days,
    lessonsTotal,
    minutesTotal,
    hours: minutesTotal / 60,
    schoolDays,
    freeDays,
    busiestDay,
    topSubject,
    topSubjectCount,
    weekTasks,
    doneThisWeek,
    remainingWeek,
    overdue,
    completedDue,
    completionRate,
    taskGoal,
    goalRate,
    lastWeekDone,
    momentum,
    weekExams,
    gradedWeek,
    weekAvg,
    upcomingExams,
    nextExam: upcomingExams[0] || null,
    loadPercent,
    loadLabel: getLoadLabel(loadPercent, lang),
    targetHours,
    nextLessons,
    nextExamsCount,
    freeWindows,
    streak: getStreak(store, now),
    weekProgress,
    weekNumber: getWeekNumber(now),
    motivation: null
  };
}

function getWeekHeat(store, now) {
  return computeWeekStats(store, now).days;
}

// ============================================================================
// 11. WIDGET COMPONENTS (Apple HIG Native Primitives)
// ============================================================================

function getSFSymbolImage(candidates, weight = "semibold") {
  const list = Array.isArray(candidates) ? candidates : [candidates];
  for (const name of list) {
    try {
      const sym = SFSymbol.named(name);
      if (sym) {
        if (weight === "bold" && typeof sym.applyBoldWeight === "function") sym.applyBoldWeight();
        else if (weight === "medium" && typeof sym.applyMediumWeight === "function") sym.applyMediumWeight();
        else if (typeof sym.applySemiboldWeight === "function") sym.applySemiboldWeight();
        return sym.image;
      }
    } catch (e) {}
  }
  return null;
}

function addSymbol(parent, candidates, size, color, weight = "semibold") {
  const imgData = getSFSymbolImage(candidates, weight);
  if (!imgData) return null;
  const img = parent.addImage(imgData);
  img.imageSize = new Size(size, size);
  img.tintColor = color;
  return img;
}

function ctxFillEllipse(ctx, rect, color) {
  ctx.setFillColor(color);
  if (typeof ctx.fillEllipse === "function") {
    ctx.fillEllipse(rect);
  } else {
    const path = new Path();
    path.addEllipse(rect);
    ctx.addPath(path);
    ctx.fillPath();
  }
}

function drawProgressBar(width, height, ratio, fgColor, bgColor) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const r = height / 2;
  const track = new Path();
  track.addRoundedRect(new Rect(0, 0, width, height), r, r);
  ctx.addPath(track);
  ctx.setFillColor(bgColor);
  ctx.fillPath();

  const clamped = Math.max(0, Math.min(1, ratio || 0));
  if (clamped > 0) {
    const fillW = Math.max(height, Math.round(width * clamped));
    const fill = new Path();
    fill.addRoundedRect(new Rect(0, 0, fillW, height), r, r);
    ctx.addPath(fill);
    ctx.setFillColor(fgColor);
    ctx.fillPath();
  }

  return ctx.getImage();
}

function drawRing(size, ratio, fgColor, trackColor, opts = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(size, size);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const thickness = opts.thickness || Math.max(2.4, size * 0.075);
  const dotCount = opts.dotCount || 46;
  const radius = size / 2 - thickness / 2 - 1;
  const cx = size / 2;
  const cy = size / 2;
  const clamped = Math.max(0, Math.min(1, ratio || 0));

  for (let i = 0; i < dotCount; i++) {
    const angle = (i / dotCount) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(angle) * radius - thickness / 2;
    const y = cy + Math.sin(angle) * radius - thickness / 2;
    const active = (i + 0.5) / dotCount <= clamped;
    ctxFillEllipse(ctx, new Rect(x, y, thickness, thickness), active ? fgColor : trackColor);
  }

  if (opts.label !== undefined && opts.label !== null && opts.label !== "") {
    const labelSize = opts.labelSize || Math.max(9, size * 0.26);
    ctx.setFont(opts.labelFont || Font.boldSystemFont(labelSize));
    ctx.setTextColor(opts.labelColor || fgColor);
    ctx.setTextAlignedCenter();
    const labelH = labelSize * 1.15;
    const offset = opts.sublabel ? labelH * 0.34 : 0;
    ctx.drawTextInRect(String(opts.label), new Rect(0, cy - labelH / 2 - offset, size, labelH));
    if (opts.sublabel) {
      const subSize = opts.subLabelSize || Math.max(7, size * 0.13);
      ctx.setFont(opts.subLabelFont || Font.mediumSystemFont(subSize));
      ctx.setTextColor(opts.subLabelColor || trackColor);
      ctx.setTextAlignedCenter();
      ctx.drawTextInRect(String(opts.sublabel), new Rect(0, cy + labelH * 0.22, size, labelH * 0.7));
    }
  }

  return ctx.getImage();
}

function drawSegmentedBar(width, height, ratio, C, segments = 12) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const gap = Math.max(1, width * 0.008);
  const segW = Math.max(1, (width - gap * (segments - 1)) / segments);
  const clamped = Math.max(0, Math.min(1, ratio || 0));
  const filled = Math.round(clamped * segments);

  for (let i = 0; i < segments; i++) {
    const path = new Path();
    path.addRoundedRect(new Rect(i * (segW + gap), 0, segW, height), height / 2, height / 2);
    ctx.addPath(path);
    let color = C.trackBg;
    if (i < filled) {
      if (i < segments * 0.55) color = C.success;
      else if (i < segments * 0.8) color = C.warning;
      else color = C.danger;
    }
    ctx.setFillColor(color);
    ctx.fillPath();
  }

  return ctx.getImage();
}

function drawHeatStrip(width, height, days, C, opts = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = false;
  ctx.respectScreenScale = true;

  const count = Math.max(1, days.length);
  const gap = Math.max(2, width * 0.018);
  const barW = Math.max(3, (width - gap * (count - 1)) / count);
  const maxLessons = Math.max(1, ...days.map(day => day.lessons));
  const labelH = opts.labels === false ? 0 : Math.max(9, height * 0.24);
  const barAreaH = Math.max(6, height - labelH - 3);

  days.forEach((day, index) => {
    const barH = Math.max(3, Math.round((day.lessons / maxLessons) * barAreaH));
    const x = index * (barW + gap);
    const y = barAreaH - barH;
    const path = new Path();
    path.addRoundedRect(new Rect(x, y, barW, barH), Math.min(barW / 2, 3), Math.min(barW / 2, 3));
    ctx.addPath(path);
    let color = day.lessons === 0 ? C.trackBg : C.accent;
    if (day.isWeekend && day.lessons > 0) color = new Color(C.nightHex, 0.72);
    if (day.isToday) color = C.accent;
    ctx.setFillColor(color);
    ctx.fillPath();

    if (day.tasksDone > 0) {
      ctxFillEllipse(ctx, new Rect(x + barW / 2 - 1.4, Math.max(0, y - 4.5), 2.8, 2.8), C.success);
    }

    if (labelH > 0) {
      ctx.setFont(Font.mediumSystemFont(Math.max(7, labelH * 0.62)));
      ctx.setTextColor(day.isToday ? C.accent : C.textMuted);
      ctx.setTextAlignedCenter();
      ctx.drawTextInRect(day.label || "", new Rect(x, height - labelH, barW, labelH));
    }
  });

  return ctx.getImage();
}

function drawAuroraBackground(width, height, C, settings = {}) {
  const ctx = new DrawContext();
  ctx.size = new Size(width, height);
  ctx.opaque = true;
  ctx.respectScreenScale = true;

  ctx.setFillColor(new Color(C.bg1));
  ctx.fillRect(new Rect(0, 0, width, height));

  const cleanBackground = Boolean(C.isMinimal) || settings.bgStyle === "clean";
  if (cleanBackground) {
    // Subtle, clean linear tint. No glowing orbs and no dot grid.
    const strips = 24;
    const stripH = height / strips;
    for (let i = 0; i < strips; i++) {
      const t = i / (strips - 1);
      const alpha = Math.sin(t * Math.PI) * (C.isLight ? 0.10 : 0.08);
      if (alpha <= 0.001) continue;
      ctx.setFillColor(new Color(C.bg2, alpha));
      ctx.fillRect(new Rect(0, i * stripH, width, stripH + 1));
    }
    return ctx.getImage();
  }

  const blobs = [
    { x: 0.14, y: 0.08, r: 0.58, hex: C.glowHex, alpha: C.isLight ? 0.20 : 0.26 },
    { x: 0.88, y: 0.18, r: 0.52, hex: C.accentHex, alpha: C.isLight ? 0.13 : 0.20 },
    { x: 0.52, y: 1.02, r: 0.66, hex: C.nightHex, alpha: C.isLight ? 0.10 : 0.18 }
  ];

  for (const blob of blobs) {
    for (let layer = 4; layer >= 1; layer--) {
      const radius = Math.min(width, height) * blob.r * (layer / 4);
      const x = width * blob.x - radius / 2;
      const y = height * blob.y - radius / 2;
      ctxFillEllipse(
        ctx,
        new Rect(x, y, radius, radius),
        new Color(blob.hex, blob.alpha * (0.24 + (4 - layer) * 0.15))
      );
    }
  }

  const dotColor = C.isLight ? new Color("#0F2A2A", 0.045) : new Color("#FFFFFF", 0.035);
  const step = Math.max(9, width / 16);
  for (let x = step / 2; x < width; x += step) {
    for (let y = step / 2; y < height; y += step) {
      ctxFillEllipse(ctx, new Rect(x, y, 1.15, 1.15), dotColor);
    }
  }

  return ctx.getImage();
}

function addTimerPill(parent, targetDate, font, textColor, width, height) {
  const box = parent.addStack();
  box.size = new Size(width, height);
  box.centerAlignContent();
  const dt = box.addDate(targetDate);
  dt.applyTimerStyle();
  dt.font = font;
  dt.textColor = textColor;
  dt.centerAlignText();
  dt.lineLimit = 1;
  return dt;
}

function bindAction(stack, label, actionId) {
  if (typeof stack.setAction === "function") {
    stack.setAction(label, { id: actionId });
  }
  try {
    const scriptUrl = URLScheme.forRunningScript();
    const separator = scriptUrl.includes("?") ? "&" : "?";
    stack.url = `${scriptUrl}${separator}action=${encodeURIComponent(actionId)}`;
  } catch (e) {}
}

function addNavButton(parent, C, symbolNames, label, actionId, w = 24, h = 22) {
  const btn = parent.addStack();
  btn.size = new Size(w, h);
  btn.cornerRadius = Math.min(w, h) / 2;
  btn.backgroundColor = C.cardAlt;
  btn.borderWidth = 0.8;
  btn.borderColor = C.border;
  btn.centerAlignContent();
  btn.addSpacer();
  addSymbol(btn, symbolNames, Math.max(8, Math.min(11, w * 0.42)), C.textSecondary, "bold");
  btn.addSpacer();
  bindAction(btn, label, actionId);
}

function getWidgetContentWidth(family) {
  let screenWidth = 393;
  try {
    if (typeof Device !== "undefined" && typeof Device.screenSize === "function") {
      screenWidth = Device.screenSize().width || 393;
    }
  } catch (e) {}
  if (family === "small") return Math.round(screenWidth * 0.402) - 20;
  if (family === "medium") return Math.round(screenWidth * 0.86) - 20;
  if (family === "accessoryRectangular") return 156;
  return Math.round(screenWidth * 0.86) - 26;
}

function getWidgetSize(family) {
  let screenWidth = 393;
  try {
    if (typeof Device !== "undefined" && typeof Device.screenSize === "function") {
      screenWidth = Device.screenSize().width || 393;
    }
  } catch (e) {}
  if (family === "small") {
    const side = Math.round(screenWidth * 0.402);
    return new Size(side, side);
  }
  if (family === "medium") {
    return new Size(Math.round(screenWidth * 0.86), Math.round(screenWidth * 0.40));
  }
  if (family === "accessoryRectangular") {
    return new Size(172, 76);
  }
  return new Size(Math.round(screenWidth * 0.86), Math.round(screenWidth * 0.86 * 1.04));
}

function applyWidgetSurface(w, C, bgImage, family = "large", settings = {}) {
  if (C.catalog) {
    try {
      w.backgroundImage = catalogSurfaceImage(C.catalog, family, bgImage);
      return;
    } catch (e) {}
  }
  if (bgImage) {
    w.backgroundImage = bgImage;
    return;
  }
  try {
    const size = getWidgetSize(family);
    w.backgroundImage = drawAuroraBackground(size.width, size.height, C, settings);
  } catch (e) {
    const grad = new LinearGradient();
    grad.colors = [new Color(C.bg1), new Color(C.bg2)];
    grad.locations = [0, 1];
    grad.startPoint = new Point(0, 0);
    grad.endPoint = new Point(1, 1);
    w.backgroundGradient = grad;
  }
}

function addGlassCard(parent, C, opts = {}) {
  const card = parent.addStack();
  card.layoutVertically();
  card.setPadding(
    opts.paddingTop ?? 9,
    opts.paddingRight ?? 9,
    opts.paddingBottom ?? 9,
    opts.paddingLeft ?? 9
  );
  card.cornerRadius = C.cardRadius || opts.radius || 14;
  card.backgroundColor = opts.backgroundColor || C.card;
  card.borderWidth = opts.borderWidth ?? 0.8;
  card.borderColor = opts.borderColor || C.border;
  return card;
}

function addPill(parent, C, text, color, hex, opts = {}) {
  const pill = parent.addStack();
  pill.centerAlignContent();
  pill.setPadding(opts.padV ?? 2, opts.padH ?? 6, opts.padV ?? 2, opts.padH ?? 6);
  pill.cornerRadius = opts.radius ?? 7;
  pill.backgroundColor = opts.backgroundColor || new Color(hex || C.accentHex, C.isLight ? 0.13 : 0.20);
  if (opts.dot) {
    const dot = pill.addStack();
    dot.size = new Size(4, 4);
    dot.cornerRadius = 2;
    dot.backgroundColor = color;
    pill.addSpacer(3);
  }
  const txt = pill.addText(text);
  txt.font = opts.font || Font.boldSystemFont(8.5);
  txt.textColor = color;
  txt.lineLimit = 1;
  txt.minimumScaleFactor = 0.7;
  return pill;
}

function addStatTile(parent, C, opts = {}) {
  const tile = parent.addStack();
  tile.layoutVertically();
  tile.setPadding(6, 7, 6, 7);
  tile.cornerRadius = C.cardRadius || opts.radius || 11;
  tile.backgroundColor = opts.backgroundColor || C.cardAlt;
  tile.borderWidth = opts.borderWidth ?? 0.6;
  tile.borderColor = opts.borderColor || C.border;
  if (opts.width) tile.size = new Size(opts.width, 0);

  const top = tile.addStack();
  top.centerAlignContent();
  if (opts.icon) {
    addSymbol(top, opts.icon, opts.iconSize || 8.5, opts.color || C.accent, "bold");
    top.addSpacer(3);
  }
  const label = top.addText(opts.label || "");
  label.font = Font.semiboldSystemFont(opts.labelSize || 8);
  label.textColor = C.textMuted;
  label.lineLimit = 1;
  label.minimumScaleFactor = 0.7;

  tile.addSpacer(3);
  const value = tile.addText(String(opts.value === undefined ? "—" : opts.value));
  value.font = Font.boldSystemFont(opts.valueSize || 15);
  value.textColor = opts.color || C.textPrimary;
  value.lineLimit = 1;
  value.minimumScaleFactor = 0.68;

  if (opts.sub) {
    tile.addSpacer(1);
    const sub = tile.addText(opts.sub);
    sub.font = Font.mediumSystemFont(opts.subSize || 7.5);
    sub.textColor = C.textMuted;
    sub.lineLimit = 1;
    sub.minimumScaleFactor = 0.7;
  }
  return tile;
}

function addMetricRow(parent, C, opts = {}) {
  const row = parent.addStack();
  row.centerAlignContent();
  if (opts.width) row.size = new Size(opts.width, 0);
  if (opts.icon) {
    addSymbol(row, opts.icon, opts.iconSize || 9, opts.color || C.accent, "bold");
    row.addSpacer(4);
  }
  const label = row.addText(opts.label || "");
  label.font = Font.mediumSystemFont(opts.labelSize || 8.5);
  label.textColor = C.textMuted;
  label.lineLimit = 1;
  label.minimumScaleFactor = 0.7;
  if (opts.width) row.addSpacer();
  else row.addSpacer(6);
  const value = row.addText(opts.value || "");
  value.font = Font.boldSystemFont(opts.valueSize || 10);
  value.textColor = opts.color || C.textPrimary;
  value.lineLimit = 1;
  value.minimumScaleFactor = 0.7;
  return row;
}

function addHeaderBlock(parent, C, lang, opts = {}) {
  const block = parent.addStack();
  block.layoutVertically();

  const row1 = block.addStack();
  row1.centerAlignContent();
  const titleBtn = row1.addStack();
  titleBtn.centerAlignContent();
  bindAction(titleBtn, t(lang, "returnToToday"), "today");
  if (opts.night) {
    addSymbol(titleBtn, ["moon.stars.fill", "moon.fill"], opts.titleSize ? 11 : 10, C.night, "bold");
    titleBtn.addSpacer(4);
  }
  const title = titleBtn.addText(opts.title || "");
  title.font = Font.boldSystemFont(opts.titleSize || 13);
  title.textColor = C.textPrimary;
  title.lineLimit = 1;
  title.minimumScaleFactor = 0.72;
  if (opts.subtitle) {
    const sub = titleBtn.addText(` · ${opts.subtitle}`);
    sub.font = Font.semiboldSystemFont((opts.titleSize || 13) - 2.5);
    sub.textColor = opts.subtitleColor || C.textMuted;
    sub.lineLimit = 1;
    sub.minimumScaleFactor = 0.68;
  }
  row1.addSpacer();
  const navSize = opts.navSize || 22;
  addNavButton(row1, C, "chevron.left", t(lang, "back"), "prev", navSize, navSize - 2);
  row1.addSpacer(3);
  addNavButton(row1, C, "chevron.right", t(lang, "next"), "next", navSize, navSize - 2);

  block.addSpacer(opts.gap ?? 3);
  const row2 = block.addStack();
  row2.centerAlignContent();
  const date = row2.addText(opts.date || "");
  date.font = Font.semiboldSystemFont(opts.dateSize || 9.5);
  date.textColor = C.textSecondary;
  date.lineLimit = 1;
  date.minimumScaleFactor = 0.72;

  if (opts.badge) {
    row2.addSpacer(5);
    addPill(row2, C, opts.badge.text, opts.badge.color, opts.badge.hex, {
      padV: 1.5,
      padH: 5,
      font: Font.boldSystemFont(8)
    });
  }

  if (opts.hasTimer && opts.targetTime) {
    row2.addSpacer(3);
    const timerPill = row2.addStack();
    timerPill.setPadding(1, 4, 1, 4);
    timerPill.cornerRadius = 5;
    timerPill.backgroundColor = new Color(opts.badge ? opts.badge.hex : C.accentHex, C.isLight ? 0.14 : 0.22);
    addTimerPill(timerPill, opts.targetTime, Font.boldSystemFont(8), opts.badge ? opts.badge.color : C.accent, 30, 11);
  }

  row2.addSpacer();

  if (opts.streak > 0) {
    addSymbol(row2, ["flame.fill"], 9, C.warning, "bold");
    row2.addSpacer(2);
    const streak = row2.addText(`${opts.streak}`);
    streak.font = Font.boldSystemFont(8.5);
    streak.textColor = C.warning;
    row2.addSpacer(5);
  }

  if (opts.showBattery) {
    addSymbol(row2, ["bolt.fill"], 8.5, C.success, "bold");
    row2.addSpacer(2);
    const battery = row2.addText(`${opts.battery}%`);
    battery.font = Font.boldSystemFont(8.5);
    battery.textColor = C.success;
  }

  return block;
}

function addFooterBar(parent, C, lang, opts = {}) {
  const row = parent.addStack();
  row.centerAlignContent();
  if (opts.icon) {
    addSymbol(row, opts.icon, opts.iconSize || 9, opts.color || C.textMuted, "bold");
    row.addSpacer(4);
  }
  const text = row.addText(opts.text || "");
  text.font = Font.mediumSystemFont(opts.size || 8.5);
  text.textColor = opts.color || C.textMuted;
  text.lineLimit = 1;
  text.minimumScaleFactor = 0.7;
  row.addSpacer();
  if (opts.right) {
    const right = row.addText(opts.right);
    right.font = Font.semiboldSystemFont(opts.size || 8.5);
    right.textColor = opts.rightColor || C.textSecondary;
    right.lineLimit = 1;
    right.minimumScaleFactor = 0.7;
  }
  bindAction(row, t(lang, "statsOpen"), "recap");
  return row;
}

function getStatusBadgeInfo(state, targetDate, isViewingToday, lang, use12h, C) {
  if (!isViewingToday) {
    return {
      hex: C.accentHex,
      color: C.accent,
      text: formatDayMonth(toISODate(targetDate), lang),
      hasTimer: false
    };
  }
  if (state.mode === "in_lesson" && state.lesson) {
    return {
      hex: C.successHex,
      color: C.success,
      text: t(lang, "badgeNow", formatTimeDisplay(state.lesson.end, use12h)),
      hasTimer: Boolean(state.targetTime)
    };
  }
  if (state.mode === "break" && state.activeBreak) {
    return {
      hex: C.warningHex,
      color: C.warning,
      text: t(lang, "badgeBreak", formatTimeDisplay(state.activeBreak.end, use12h)),
      hasTimer: Boolean(state.targetTime)
    };
  }
  if (state.mode === "before_first" && state.lesson) {
    return {
      hex: C.accentHex,
      color: C.accent,
      text: t(lang, "badgeBefore", formatTimeDisplay(state.lesson.start, use12h)),
      hasTimer: Boolean(state.targetTime)
    };
  }
  if (state.mode === "day_off") {
    return {
      hex: C.nightHex,
      color: C.night,
      text: t(lang, state.vacation ? "badgeVacation" : "badgeDayOff"),
      hasTimer: false
    };
  }
  return {
    hex: C.nightHex,
    color: C.night,
    text: t(lang, "badgeDone"),
    hasTimer: false
  };
}

// ============================================================================
// 12. WIDGET RENDERER (Aurora Glass, Weekend Recap, Lock Screen)
// ============================================================================

// Returns the active celebration (greeting + optional age) or null. The check
// runs on every render, so the widget switches back to its normal state the day
// after the birthday without any stored flag to clean up.
function getCelebration(store, now) {
  const profile = store.profile && typeof store.profile === "object" ? store.profile : {};
  const info = birthdayInfo(profile.birthday, now);
  const settings = sanitizeCelebrationSettings(store.settings && store.settings.celebration);
  if (!info.active || !settings.enabled) return null;
  const name = typeof profile.name === "string" ? profile.name.trim() : "";
  return { ...info, name, settings };
}

function getCelebrationText(lang, celebration) {
  if (!celebration) return "";
  const custom = formatCelebrationMessage(celebration.settings.message, celebration.name, celebration.age);
  if (custom) return custom;
  return celebration.name
    ? t(lang, "birthdayGreeting", celebration.name)
    : t(lang, "birthdayGreetingNoName");
}

function addBirthdayBanner(parent, C, lang, celebration, opts = {}) {
  if (!celebration) return null;
  const size = opts.size || 10.5;
  const padV = opts.padV == null ? 5 : opts.padV;
  const padH = opts.padH == null ? 8 : opts.padH;
  const text = getCelebrationText(lang, celebration);
  const showAge = celebration.settings.showAge && celebration.age != null;

  const card = parent.addStack();
  card.layoutHorizontally();
  card.centerAlignContent();
  card.setPadding(padV, padH, padV, padH);
  card.cornerRadius = opts.radius == null ? 10 : opts.radius;
  card.backgroundColor = new Color(C.accentHex, 0.16);
  card.borderWidth = 0.6;
  card.borderColor = new Color(C.accentHex, 0.34);

  addSymbol(card, ["party.popper.fill", "birthday.cake.fill", "gift.fill"], size + 1.5, C.accent, "bold");
  card.addSpacer(5);

  const label = card.addText(text);
  label.font = Font.semiboldSystemFont(size);
  label.textColor = C.textPrimary;
  label.lineLimit = 1;
  label.minimumScaleFactor = 0.66;

  if (showAge) {
    card.addSpacer();
    const pill = card.addText(t(lang, "birthdayAge", celebration.age));
    pill.font = Font.boldSystemFont(size - 1);
    pill.textColor = new Color(C.accentHex);
    pill.lineLimit = 1;
    pill.minimumScaleFactor = 0.8;
  }
  return card;
}

function getDisplayContext(store, now, targetDate, state, isNight) {
  const lang = store.settings.language;
  let date = targetDate;
  let lessons = state.lessons || [];
  let breaks = state.breaks || [];
  let isNextDay = false;

  if (isNight) {
    const isMorning = now.getHours() < (store.settings.morningEndHour ?? 7);
    const nextInfo = findNextSchoolDate(store, now, isMorning);
    date = nextInfo.date;
    lessons = nextInfo.resolved.lessons;
    breaks = nextInfo.resolved.breaks;
    isNextDay = true;
  }

  return {
    date,
    lessons,
    breaks,
    isNextDay,
    iso: toISODate(date),
    dayFull: I18N[lang].weekdaysFull[date.getDay()],
    dayShort: I18N[lang].weekdaysShort[date.getDay()]
  };
}

function vacationEmoji(vac) {
  const month = Number(String(vac.from).slice(5, 7));
  if (month === 12 || month <= 2) return "🎄";
  if (month <= 5) return "🌷";
  if (month <= 8) return "☀️";
  return "🍂";
}

function vacationTitle(vac, lang) {
  return `${vacationEmoji(vac)} ${vac.name || t(lang, "vacationDefault")}`;
}

function freeDayTitleFor(state, lang) {
  return state && state.vacation ? vacationTitle(state.vacation, lang) : t(lang, "freeDayTitle");
}

// Days of the holiday left (today included) and the part already behind.
function vacationProgress(vac, now) {
  const today = isoDayNumber(toISODate(now));
  const from = isoDayNumber(vac.from);
  const to = isoDayNumber(vac.to);
  const total = Math.max(1, to - from + 1);
  const left = Math.max(1, Math.min(total, to - today + 1));
  return { left, total, ratio: (total - left) / total };
}

function vacationCountdown(vac, now, lang) {
  const { left } = vacationProgress(vac, now);
  return left <= 1 ? t(lang, "vacationLastDay") : t(lang, "vacationDaysLeft", left);
}

function getLessonColor(lesson, C) {
  return new Color(adaptSubjectColorHex(lesson ? lesson.color : "#38BDF8", C.isLight));
}

function getMinutesUntil(target, now) {
  if (!target) return 0;
  return Math.max(0, Math.ceil((target.getTime() - now.getTime()) / 60000));
}

function getStatusForDisplay(store, now, targetDate, isViewingToday, state, isNight, C) {
  const lang = store.settings.language;
  if (isNight) {
    return { hex: C.nightHex, color: C.night, text: t(lang, "badgeNight"), hasTimer: false };
  }
  return getStatusBadgeInfo(state, targetDate, isViewingToday, lang, store.settings.use12Hour, C);
}

function getMinuteUnit(lang) {
  if (lang === "ru") return "мин";
  if (lang === "en" || lang === "es") return "min";
  return "хв";
}

function getNextDeadlineInfo(tasks, upcoming, lang) {
  if (tasks[0]) {
    return {
      icon: ["pin.fill", "checkmark.circle"],
      color: "warning",
      text: `${formatDayMonth(tasks[0].dateISO, lang)} · ${tasks[0].title}`
    };
  }
  if (upcoming[0]) {
    return {
      icon: ["graduationcap.fill", "book.fill"],
      color: "accent",
      text: `${formatDayMonth(upcoming[0].dateISO, lang)} · ${upcoming[0].subject}`
    };
  }
  return { icon: ["calendar"], color: "muted", text: t(lang, "statsNoData") };
}

function addTasksCard(parent, C, lang, tasks, use12h, opts = {}) {
  const card = addGlassCard(parent, C, {
    radius: opts.radius || 12,
    paddingTop: opts.padding || 7,
    paddingBottom: opts.padding || 7,
    paddingLeft: opts.padding || 7,
    paddingRight: opts.padding || 7
  });

  const head = card.addStack();
  head.centerAlignContent();
  addSymbol(head, ["checklist", "pin.fill"], opts.headSize || 9, C.warning, "bold");
  head.addSpacer(4);
  const title = head.addText(`${t(lang, "statsTasks")} (${tasks.length})`);
  title.font = Font.boldSystemFont(opts.headSize || 9);
  title.textColor = C.textPrimary;
  title.lineLimit = 1;
  head.addSpacer();
  if (tasks.length > 0) {
    const live = head.addText(`${tasks.length}`);
    live.font = Font.boldSystemFont(opts.headSize || 9);
    live.textColor = C.warning;
  }

  card.addSpacer(opts.gap || 4);

  if (!tasks.length) {
    const empty = card.addText(t(lang, "noActiveTasks"));
    empty.font = Font.mediumSystemFont(opts.emptySize || 8);
    empty.textColor = C.textMuted;
    empty.lineLimit = 1;
    return card;
  }

  const visible = tasks.slice(0, opts.max || 2);
  visible.forEach((task, index) => {
    const row = card.addStack();
    row.layoutHorizontally();
    row.centerAlignContent();
    row.setPadding(opts.rowPadV || 3, 5, opts.rowPadV || 3, 5);
    row.cornerRadius = 7;
    row.backgroundColor = index === 0 ? new Color(C.warningHex, C.isLight ? 0.10 : 0.14) : C.cardAlt;
    if (index === 0) {
      row.borderWidth = 0.6;
      row.borderColor = new Color(C.warningHex, 0.42);
    }

    const info = row.addStack();
    info.layoutVertically();
    const taskTitle = info.addText(task.title);
    taskTitle.font = Font.semiboldSystemFont(opts.titleSize || 9);
    taskTitle.textColor = C.textPrimary;
    taskTitle.lineLimit = 1;
    taskTitle.minimumScaleFactor = 0.68;
    info.addSpacer(1);
    const meta = info.addText(
      `${formatDayMonth(task.dateISO, lang)} · ${formatTimeDisplay(task.dueTime, use12h)}${task.subject ? ` · ${task.subject}` : ""}`
    );
    meta.font = Font.regularSystemFont(opts.subSize || 7);
    meta.textColor = index === 0 ? C.warning : C.textMuted;
    meta.lineLimit = 1;
    meta.minimumScaleFactor = 0.68;

    row.addSpacer();

    const check = row.addStack();
    const checkSize = opts.checkSize || 17;
    check.size = new Size(checkSize, checkSize);
    check.cornerRadius = checkSize / 2;
    check.backgroundColor = new Color(C.successHex, C.isLight ? 0.14 : 0.22);
    check.centerAlignContent();
    addSymbol(check, ["checkmark"], opts.checkIcon || 8, C.success, "bold");
    bindAction(check, t(lang, "statsQuickDone"), `done:${task.id}`);

    if (index < visible.length - 1) card.addSpacer(opts.rowGap || 3);
  });

  return card;
}

function addExamsCard(parent, C, lang, upcoming, avg, lastGraded, opts = {}) {
  const card = addGlassCard(parent, C, {
    radius: opts.radius || 12,
    paddingTop: opts.padding || 7,
    paddingBottom: opts.padding || 7,
    paddingLeft: opts.padding || 7,
    paddingRight: opts.padding || 7
  });

  const head = card.addStack();
  head.centerAlignContent();
  addSymbol(head, ["graduationcap.fill", "book.fill"], opts.headSize || 9, C.accent, "bold");
  head.addSpacer(4);
  const title = head.addText(`${t(lang, "statsExams")} (${upcoming.length})`);
  title.font = Font.boldSystemFont(opts.headSize || 9);
  title.textColor = C.textPrimary;
  title.lineLimit = 1;
  head.addSpacer();
  if (avg) {
    addPill(head, C, t(lang, "avgGradeShort", avg), C.success, C.successHex, {
      padV: 1,
      padH: 4,
      font: Font.boldSystemFont(7)
    });
  }

  card.addSpacer(opts.gap || 4);

  if (!upcoming.length) {
    const empty = card.addText(lastGraded ? t(lang, "lastGradeInfo", lastGraded.subject, lastGraded.grade) : t(lang, "noUpcomingExams"));
    empty.font = Font.mediumSystemFont(opts.emptySize || 8);
    empty.textColor = C.textMuted;
    empty.lineLimit = 1;
    empty.minimumScaleFactor = 0.7;
    return card;
  }

  const visible = upcoming.slice(0, opts.max || 1);
  visible.forEach((exam, index) => {
    const row = card.addStack();
    row.centerAlignContent();
    row.setPadding(opts.rowPadV || 3, 5, opts.rowPadV || 3, 5);
    row.cornerRadius = 7;
    row.backgroundColor = C.cardAlt;
    if (index === 0) {
      row.borderWidth = 0.5;
      row.borderColor = new Color(C.accentHex, 0.38);
    }
    const subject = row.addText(exam.subject);
    subject.font = Font.semiboldSystemFont(opts.titleSize || 8.5);
    subject.textColor = C.textPrimary;
    subject.lineLimit = 1;
    subject.minimumScaleFactor = 0.68;
    row.addSpacer(4);
    const date = row.addText(formatDayMonth(exam.dateISO, lang));
    date.font = Font.boldSystemFont(opts.dateSize || 8);
    date.textColor = index === 0 ? C.accent : C.textMuted;
    if (index < visible.length - 1) card.addSpacer(3);
  });

  return card;
}

function addTimelineCard(parent, C, lang, lessons, breaks, state, isNight, isViewingToday, use12h, opts = {}) {
  const family = opts.family || "large";
  const max = Math.max(1, opts.max || 10);
  const visible = lessons.slice(0, max);
  const breakLimit = visible.length >= 10 ? 1 : visible.length >= 8 ? 2 : 3;

  // Count the break rows that will actually be rendered so the density is
  // computed from the real number of rows, not only lessons.
  let plannedBreaks = 0;
  if (opts.showBreaks !== false) {
    for (const lesson of visible) {
      if (plannedBreaks >= breakLimit) break;
      if ((breaks || []).some(item => item && item.afterSlot === lesson.slot)) plannedBreaks++;
    }
  }

  const density = timelineRowDensity(visible.length + plannedBreaks, {
    comfortRows: family === "small" ? 1 : family === "medium" ? 2 : 5,
    rowSize: opts.rowSize,
    timeSize: opts.timeSize,
    metaSize: opts.metaSize,
    rowPadV: opts.rowPadV,
    rowGap: opts.rowGap
  });

  // Busy days lose two points of card padding; short days keep the airy look.
  const basePadding = opts.padding || 8;
  const cardPadding = visible.length >= 8 ? Math.max(4, basePadding - 2) : basePadding;
  const headSize = visible.length >= 8 ? Math.max(7.5, (opts.headSize || 9) - 0.5) : (opts.headSize || 9);

  const card = addGlassCard(parent, C, {
    radius: opts.radius || 13,
    paddingTop: cardPadding,
    paddingBottom: cardPadding,
    paddingLeft: cardPadding,
    paddingRight: cardPadding
  });

  const head = card.addStack();
  head.centerAlignContent();
  addSymbol(head, ["clock.fill", "calendar"], headSize, C.accent, "bold");
  head.addSpacer(4);
  const title = head.addText(t(lang, "statsLessons"));
  title.font = Font.boldSystemFont(headSize);
  title.textColor = C.textPrimary;
  title.lineLimit = 1;
  head.addSpacer();
  const count = head.addText(`${lessons.length}`);
  count.font = Font.boldSystemFont(headSize);
  count.textColor = C.accent;

  card.addSpacer(visible.length >= 8 ? 2 : (opts.gap || 4));

  if (!lessons.length) {
    const empty = card.addText(freeDayTitleFor(state, lang));
    empty.font = Font.semiboldSystemFont(opts.rowSize || 9);
    empty.textColor = C.textMuted;
    empty.lineLimit = 1;
    return card;
  }

  const dotSize = Math.max(3.5, Math.min(4.5, density.rowSize * 0.53));
  const gapX = density.rowSize >= 8 ? 4 : 3;
  const breakSize = Math.max(6.5, density.breakSize);
  let renderedBreaks = 0;

  visible.forEach((lesson, index) => {
    const sCol = getLessonColor(lesson, C);
    const isNow = !isNight && isViewingToday && state.mode === "in_lesson" && state.lesson && state.lesson.slot === lesson.slot;
    const row = card.addStack();
    row.centerAlignContent();
    row.setPadding(density.rowPadV, 5, density.rowPadV, 5);
    row.cornerRadius = 7;
    if (isNow) {
      row.backgroundColor = new Color(sCol.hex, C.isLight ? 0.16 : 0.24);
      row.borderWidth = 0.8;
      row.borderColor = new Color(sCol.hex, 0.75);
    }

    const dot = row.addStack();
    dot.size = new Size(dotSize, dotSize);
    dot.cornerRadius = dotSize / 2;
    dot.backgroundColor = sCol;
    row.addSpacer(gapX);

    const num = row.addText(`${lesson.slot}`);
    num.font = Font.boldSystemFont(density.rowSize);
    num.textColor = sCol;
    row.addSpacer(gapX);

    const time = row.addText(formatTimeDisplay(lesson.start, use12h));
    time.font = Font.mediumSystemFont(density.timeSize);
    time.textColor = C.textMuted;
    time.lineLimit = 1;
    row.addSpacer(gapX);

    const subject = row.addText(lesson.subject);
    subject.font = isNow ? Font.boldSystemFont(density.rowSize) : Font.semiboldSystemFont(density.rowSize);
    subject.textColor = C.textPrimary;
    subject.lineLimit = 1;
    subject.minimumScaleFactor = 0.62;

    if (opts.showRooms !== false && lesson.room) {
      row.addSpacer(gapX);
      const room = row.addText(t(lang, "roomShort", lesson.room));
      room.font = Font.mediumSystemFont(density.metaSize);
      room.textColor = C.textMuted;
      room.lineLimit = 1;
      room.minimumScaleFactor = 0.6;
    }

    if (opts.showTeachers === true && lesson.teacher) {
      row.addSpacer(Math.max(2, gapX - 1));
      const teacher = row.addText(lesson.teacher);
      teacher.font = Font.mediumSystemFont(density.metaSize);
      teacher.textColor = C.textSecondary;
      teacher.lineLimit = 1;
      teacher.minimumScaleFactor = 0.6;
    }

    row.addSpacer();

    if (isNow) {
      const live = row.addText("●");
      live.font = Font.boldSystemFont(Math.max(5, density.rowSize - 2.5));
      live.textColor = sCol;
    }

    if (index < visible.length - 1) card.addSpacer(density.rowGap);

    const brk = renderedBreaks < breakLimit && opts.showBreaks !== false
      ? (breaks || []).find(item => item && item.afterSlot === lesson.slot)
      : null;
    if (brk) {
      renderedBreaks++;
      card.addSpacer(density.breakGap);
      const breakRow = card.addStack();
      breakRow.centerAlignContent();
      breakRow.setPadding(density.breakPadV, 5, density.breakPadV, 5);
      breakRow.cornerRadius = 6;
      breakRow.backgroundColor = new Color(C.warningHex, C.isLight ? 0.10 : 0.14);
      addSymbol(breakRow, ["cup.and.saucer.fill", "pause.circle.fill"], breakSize, C.warning, "bold");
      breakRow.addSpacer(gapX);
      const label = breakRow.addText(brk.label || t(lang, "statsBreak"));
      label.font = Font.semiboldSystemFont(breakSize);
      label.textColor = C.warning;
      label.lineLimit = 1;
      label.minimumScaleFactor = 0.7;
      breakRow.addSpacer();
      const timeRange = breakRow.addText(`${formatTimeDisplay(brk.start, false)}–${formatTimeDisplay(brk.end, false)}`);
      timeRange.font = Font.mediumSystemFont(Math.max(6, breakSize - 0.5));
      timeRange.textColor = C.warning;
      timeRange.lineLimit = 1;
    }
  });

  if (opts.showMore !== false && lessons.length > max) {
    card.addSpacer(2);
    const more = card.addText(`+${lessons.length - max}`);
    more.font = Font.mediumSystemFont(7.5);
    more.textColor = C.textMuted;
  }

  return card;
}

function addNextDayCard(parent, C, lang, store, fromDate, use12h, opts = {}) {
  const info = findNextSchoolDate(store, fromDate, false);
  const lessons = info.resolved.lessons;
  const first = lessons[0] || null;

  const card = addGlassCard(parent, C, {
    radius: opts.radius || 12,
    paddingTop: opts.padding || 6,
    paddingBottom: opts.padding || 6,
    paddingLeft: opts.padding || 8,
    paddingRight: opts.padding || 8
  });

  const head = card.addStack();
  head.centerAlignContent();
  addSymbol(head, ["calendar"], opts.headSize || 8.5, C.night, "bold");
  head.addSpacer(3);
  // After holidays the next lessons can be weeks away: then the date is shown too.
  const daysAway = Math.round((new Date(info.date.getFullYear(), info.date.getMonth(), info.date.getDate()) -
    new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate())) / 86400000);
  const dayLabel = daysAway > 6
    ? `${I18N[lang].weekdaysShort[info.date.getDay()]} ${formatDayMonth(toISODate(info.date), lang)}`
    : I18N[lang].weekdaysShort[info.date.getDay()];
  const title = head.addText(`${dayLabel}${first ? ` · ${formatTimeDisplay(first.start, use12h)}` : ""}`);
  title.font = Font.boldSystemFont(opts.headSize || 8.5);
  title.textColor = C.night;
  title.lineLimit = 1;

  card.addSpacer(3);

  if (first) {
    const subject = card.addText(first.subject);
    subject.font = Font.boldSystemFont(opts.titleSize || 9.5);
    subject.textColor = C.textPrimary;
    subject.lineLimit = 1;
    subject.minimumScaleFactor = 0.7;
    card.addSpacer(1);
    const rest = lessons.slice(1, 3).map(lesson => lesson.subject).join(" · ") || t(lang, "statsNextLesson");
    const sub = card.addText(rest);
    sub.font = Font.mediumSystemFont(opts.subSize || 7);
    sub.textColor = C.textMuted;
    sub.lineLimit = 1;
  } else {
    const empty = card.addText(t(lang, "freeDaySubtitle"));
    empty.font = Font.mediumSystemFont(opts.subSize || 8);
    empty.textColor = C.textMuted;
    empty.lineLimit = 2;
  }

  return card;
}

function addFreeWindowsCard(parent, C, lang, freeWindows, use12h, opts = {}) {
  const card = addGlassCard(parent, C, {
    radius: opts.radius || 12,
    paddingTop: opts.padding || 7,
    paddingBottom: opts.padding || 7,
    paddingLeft: opts.padding || 8,
    paddingRight: opts.padding || 8
  });

  const head = card.addStack();
  head.centerAlignContent();
  addSymbol(head, ["clock.badge.checkmark", "clock"], opts.headSize || 9, C.night, "bold");
  head.addSpacer(4);
  const title = head.addText(`${t(lang, "statsFreeWindow")} (${freeWindows.length})`);
  title.font = Font.boldSystemFont(opts.headSize || 9);
  title.textColor = C.textPrimary;
  title.lineLimit = 1;
  head.addSpacer();
  if (freeWindows.length > 0) {
    const badge = head.addText(`${freeWindows[0].minutes} ${getMinuteUnit(lang)}`);
    badge.font = Font.boldSystemFont(opts.headSize || 9);
    badge.textColor = C.night;
  }

  card.addSpacer(opts.gap || 4);

  if (!freeWindows.length) {
    const empty = card.addText(t(lang, "statsNoData"));
    empty.font = Font.mediumSystemFont(opts.emptySize || 8);
    empty.textColor = C.textMuted;
    empty.lineLimit = 1;
    return card;
  }

  const visible = freeWindows.slice(0, opts.max || 2);
  visible.forEach((window, index) => {
    const row = card.addStack();
    row.centerAlignContent();
    row.setPadding(opts.rowPadV || 3, 5, opts.rowPadV || 3, 5);
    row.cornerRadius = 7;
    row.backgroundColor = C.cardAlt;
    if (index === 0) {
      row.borderWidth = 0.5;
      row.borderColor = new Color(C.nightHex, 0.38);
    }
    const range = row.addText(`${formatTimeDisplay(window.start, use12h)}–${formatTimeDisplay(window.end, use12h)}`);
    range.font = Font.semiboldSystemFont(opts.titleSize || 8.5);
    range.textColor = C.textPrimary;
    range.lineLimit = 1;
    row.addSpacer();
    const mins = row.addText(`${window.minutes} ${getMinuteUnit(lang)}`);
    mins.font = Font.mediumSystemFont(opts.subSize || 7.5);
    mins.textColor = C.night;
    if (index < visible.length - 1) card.addSpacer(3);
  });

  return card;
}

// ---------------------------------------------------------------------------
// Modular widget layout engine
// ---------------------------------------------------------------------------

function renderWidgetBlock(parent, blockId, ctx, opts = {}) {
  const { C, lang, store, display, state, isNight, isViewingToday, use12h, tasks, examSummary, stats } = ctx;
  const padding = opts.padding || 7;
  const headSize = opts.headSize || 9;
  const max = opts.max || 2;
  const showBreaks = opts.showBreaks !== false;
  const showRooms = opts.showRooms !== false;
  const showTeachers = opts.showTeachers === true;

  if (blockId === "timeline") {
    return addTimelineCard(parent, C, lang, display.lessons, display.breaks, state, isNight, isViewingToday, use12h, {
      radius: opts.radius,
      padding,
      headSize,
      rowSize: opts.rowSize || 8.5,
      timeSize: opts.timeSize || 8,
      metaSize: opts.metaSize || 7,
      rowPadV: opts.rowPadV || 2.5,
      rowGap: opts.rowGap || 2,
      gap: opts.gap || 4,
      family: opts.family || "large",
      max: opts.timelineMax || opts.max || 10,
      showBreaks,
      showRooms,
      showTeachers,
      showMore: opts.showMore !== false
    });
  }

  if (blockId === "tasks") {
    return addTasksCard(parent, C, lang, tasks, use12h, {
      radius: opts.radius,
      padding,
      headSize,
      titleSize: opts.titleSize || 9,
      subSize: opts.subSize || 7,
      checkSize: opts.checkSize || 17,
      checkIcon: opts.checkIcon || 8,
      max,
      gap: opts.gap || 3,
      rowGap: opts.rowGap || 2,
      rowPadV: opts.rowPadV || 2.5
    });
  }

  if (blockId === "exams") {
    return addExamsCard(parent, C, lang, examSummary.upcoming, examSummary.avg, examSummary.lastGraded, {
      radius: opts.radius,
      padding,
      headSize,
      titleSize: opts.titleSize || 8.5,
      dateSize: opts.dateSize || 8,
      max,
      gap: opts.gap || 3
    });
  }

  if (blockId === "next_day") {
    return addNextDayCard(parent, C, lang, store, display.date, use12h, {
      radius: opts.radius,
      padding,
      headSize,
      titleSize: opts.titleSize || 9.5,
      subSize: opts.subSize || 7
    });
  }

  if (blockId === "free_windows") {
    return addFreeWindowsCard(parent, C, lang, stats.freeWindows, use12h, {
      radius: opts.radius,
      padding,
      headSize,
      titleSize: opts.titleSize || 8.5,
      subSize: opts.subSize || 7.5,
      max,
      gap: opts.gap || 3
    });
  }

  return null;
}

function renderWidgetColumn(parent, blockIds, ctx, width, family, opts = {}) {
  const col = parent.addStack();
  col.layoutVertically();
  col.size = new Size(width, 0);
  let first = true;
  for (const blockId of blockIds) {
    if (!first) col.addSpacer(opts.gap || 5);
    first = false;
    const blockOpts = family === "medium"
      ? {
          padding: 6,
          headSize: 8,
          rowSize: 8,
          timeSize: 7,
          metaSize: 6.5,
          titleSize: 8,
          subSize: 6.5,
          dateSize: 7.5,
          checkSize: 15,
          checkIcon: 7,
          rowPadV: 1,
          rowGap: 1,
          gap: 2,
          max: 2
        }
      : {
          padding: 7,
          headSize: 9,
          rowSize: 8.5,
          timeSize: 8,
          metaSize: 7,
          titleSize: 9,
          subSize: 7,
          dateSize: 8,
          checkSize: 17,
          checkIcon: 8,
          rowPadV: 2.5,
          rowGap: 2,
          gap: 4,
          max: 2
        };
    renderWidgetBlock(col, blockId, ctx, { ...blockOpts, ...opts.blockOpts, family });
  }
  return col;
}

// ---------------------------------------------------------------------------
// Weekend recap renderers
// ---------------------------------------------------------------------------

function renderWeekendRecapSmall(store, now, C, bgImage) {
  const w = new ListWidget();
  w.setPadding(10, 10, 10, 10);
  w.url = URLScheme.forRunningScript();
  applyWidgetSurface(w, C, bgImage, "small", store.settings);

  const lang = store.settings.language;
  const stats = computeWeekStats(store, now);
  const contentW = getWidgetContentWidth("small");

  const header = w.addStack();
  header.centerAlignContent();
  addSymbol(header, ["chart.bar.fill", "chart.bar.xaxis"], 9, C.accent, "bold");
  header.addSpacer(3);
  const title = header.addText(t(lang, "statsWeekNumber", stats.weekNumber));
  title.font = Font.boldSystemFont(9.5);
  title.textColor = C.textPrimary;
  title.lineLimit = 1;
  header.addSpacer();
  addPill(header, C, t(lang, "statsWeekendBadge"), C.night, C.nightHex, {
    padV: 1,
    padH: 4,
    font: Font.boldSystemFont(6)
  });

  w.addSpacer(4);

  const hero = w.addStack();
  hero.layoutHorizontally();
  hero.centerAlignContent();

  const ring = hero.addImage(drawRing(48, stats.goalRate, C.accent, C.trackBg, {
    label: `${stats.doneThisWeek.length}`,
    sublabel: `/${stats.taskGoal}`,
    labelColor: C.textPrimary,
    subLabelColor: C.textMuted,
    thickness: 3.8,
    labelSize: 15,
    subLabelSize: 7
  }));
  ring.imageSize = new Size(48, 48);
  hero.addSpacer(7);

  const info = hero.addStack();
  info.layoutVertically();
  const cap = info.addText(t(lang, "statsTasksDone"));
  cap.font = Font.semiboldSystemFont(7);
  cap.textColor = C.textMuted;
  cap.lineLimit = 1;
  info.addSpacer(1);
  const big = info.addText(`${stats.doneThisWeek.length}/${stats.taskGoal}`);
  big.font = Font.boldSystemFont(15);
  big.textColor = C.textPrimary;
  big.lineLimit = 1;
  info.addSpacer(1);
  const streakText = info.addText(stats.streak > 0 ? `🔥 ${stats.streak}` : stats.loadLabel);
  streakText.font = Font.mediumSystemFont(7);
  streakText.textColor = stats.streak > 0 ? C.warning : C.textMuted;
  streakText.lineLimit = 1;

  w.addSpacer(4);

  const row = w.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const half = Math.floor((contentW - 4) / 2);
  addStatTile(row, C, {
    width: half,
    icon: ["graduationcap.fill"],
    label: t(lang, "statsExams"),
    value: `${stats.weekExams.length}`,
    sub: stats.weekAvg ? `${t(lang, "statsAvg")} ${stats.weekAvg}` : t(lang, "statsNoGrades"),
    color: C.accent,
    valueSize: 10.5,
    labelSize: 6,
    subSize: 5.5
  });
  row.addSpacer(4);
  addStatTile(row, C, {
    width: half,
    icon: ["clock.fill"],
    label: t(lang, "statsLessons"),
    value: `${stats.lessonsTotal}`,
    sub: `${stats.hours.toFixed(1)} ${lang === "es" || lang === "en" ? "h" : "год"}`,
    color: C.night,
    valueSize: 10.5,
    labelSize: 6,
    subSize: 5.5
  });

  w.addSpacer();

  const loadRow = w.addStack();
  loadRow.centerAlignContent();
  const loadText = loadRow.addText(`${t(lang, "statsLoad")} ${stats.loadPercent}%`);
  loadText.font = Font.boldSystemFont(7);
  loadText.textColor = getLoadColor(stats.loadPercent, C);
  loadText.lineLimit = 1;
  loadRow.addSpacer();
  const loadLabel = loadRow.addText(stats.loadLabel);
  loadLabel.font = Font.mediumSystemFont(7);
  loadLabel.textColor = C.textMuted;

  w.addSpacer(2);
  const bar = w.addImage(drawSegmentedBar(contentW, 3.5, stats.loadPercent / 100, C, 10));
  bar.imageSize = new Size(contentW, 3.5);
  bindAction(w, t(lang, "statsOpen"), "recap");

  return w;
}

function renderWeekendRecapMedium(store, now, C, bgImage) {
  const w = new ListWidget();
  w.setPadding(9, 10, 9, 10);
  w.url = URLScheme.forRunningScript();
  applyWidgetSurface(w, C, bgImage, "medium", store.settings);

  const lang = store.settings.language;
  const stats = computeWeekStats(store, now);
  const contentW = getWidgetContentWidth("medium");

  const header = w.addStack();
  header.centerAlignContent();
  addSymbol(header, ["chart.bar.fill", "chart.bar.xaxis"], 10, C.accent, "bold");
  header.addSpacer(4);
  const title = header.addText(`${t(lang, "statsWeekRecap")} · ${t(lang, "statsWeekNumber", stats.weekNumber)}`);
  title.font = Font.boldSystemFont(10.5);
  title.textColor = C.textPrimary;
  title.lineLimit = 1;
  header.addSpacer();
  addPill(header, C, t(lang, "statsWeekendBadge"), C.night, C.nightHex, {
    padV: 1,
    padH: 4,
    font: Font.boldSystemFont(7)
  });
  header.addSpacer(4);
  addNavButton(header, C, "chevron.left", t(lang, "back"), "prev", 19, 17);
  header.addSpacer(2);
  addNavButton(header, C, "chevron.right", t(lang, "next"), "next", 19, 17);

  w.addSpacer(4);

  const body = w.addStack();
  body.layoutHorizontally();
  body.centerAlignContent();

  const ring = body.addImage(drawRing(52, stats.goalRate, C.accent, C.trackBg, {
    label: `${stats.doneThisWeek.length}`,
    sublabel: `/${stats.taskGoal}`,
    labelColor: C.textPrimary,
    subLabelColor: C.textMuted,
    thickness: 4,
    labelSize: 15,
    subLabelSize: 7.5
  }));
  ring.imageSize = new Size(52, 52);
  body.addSpacer(8);

  const info = body.addStack();
  info.layoutVertically();
  info.size = new Size(150, 0);
  addMetricRow(info, C, {
    icon: ["checkmark.circle.fill"],
    label: t(lang, "statsTasksDone"),
    value: `${stats.doneThisWeek.length}`,
    color: C.success,
    labelSize: 8,
    valueSize: 9.5,
    width: 150
  });
  info.addSpacer(2);
  addMetricRow(info, C, {
    icon: ["graduationcap.fill"],
    label: t(lang, "statsExams"),
    value: `${stats.weekExams.length}${stats.weekAvg ? ` · ${stats.weekAvg}` : ""}`,
    color: C.accent,
    labelSize: 8,
    valueSize: 9.5,
    width: 150
  });
  info.addSpacer(2);
  addMetricRow(info, C, {
    icon: ["clock.fill"],
    label: t(lang, "statsLessons"),
    value: `${stats.lessonsTotal} · ${stats.hours.toFixed(1)} ${lang === "es" || lang === "en" ? "h" : "год"}`,
    color: C.night,
    labelSize: 8,
    valueSize: 9.5,
    width: 150
  });

  body.addSpacer(8);

  const loadBox = body.addStack();
  loadBox.layoutVertically();
  const percent = loadBox.addText(`${stats.loadPercent}%`);
  percent.font = Font.boldSystemFont(16);
  percent.textColor = getLoadColor(stats.loadPercent, C);
  percent.lineLimit = 1;
  const loadLabel = loadBox.addText(stats.loadLabel);
  loadLabel.font = Font.mediumSystemFont(7);
  loadLabel.textColor = C.textMuted;
  loadLabel.lineLimit = 1;
  loadBox.addSpacer(2);
  const loadBar = loadBox.addImage(drawSegmentedBar(52, 4, stats.loadPercent / 100, C, 8));
  loadBar.imageSize = new Size(52, 4);

  w.addSpacer(4);

  const heat = w.addImage(drawHeatStrip(contentW, 26, stats.days, C));
  heat.imageSize = new Size(contentW, 26);

  w.addSpacer();

  addFooterBar(w, C, lang, {
    icon: ["calendar"],
    text: t(lang, "statsNextWeekValue", stats.nextLessons, stats.nextExamsCount),
    color: C.night,
    size: 8,
    right: t(lang, "statsRecapHint")
  });

  return w;
}

function renderWeekendRecapLarge(store, now, C, bgImage) {
  const w = new ListWidget();
  w.setPadding(12, 12, 12, 12);
  w.url = URLScheme.forRunningScript();
  applyWidgetSurface(w, C, bgImage, "large", store.settings);

  const lang = store.settings.language;
  const stats = computeWeekStats(store, now);
  const contentW = getWidgetContentWidth("large");
  const groupName = store.profile.group || t(lang, "defaultPlannerTitle");
  const bat = Device.batteryLevel() >= 0 ? Math.round(Device.batteryLevel() * 100) : 100;
  const loadColor = getLoadColor(stats.loadPercent, C);

  const header = w.addStack();
  header.layoutVertically();
  const row1 = header.addStack();
  row1.centerAlignContent();
  const titleBtn = row1.addStack();
  titleBtn.centerAlignContent();
  bindAction(titleBtn, t(lang, "statsOpen"), "recap");
  addSymbol(titleBtn, ["chart.bar.fill", "chart.bar.xaxis"], 11, C.accent, "bold");
  titleBtn.addSpacer(4);
  const title = titleBtn.addText(t(lang, "statsWeekRecap"));
  title.font = Font.boldSystemFont(13);
  title.textColor = C.textPrimary;
  title.lineLimit = 1;
  const week = titleBtn.addText(` · ${t(lang, "statsWeekNumber", stats.weekNumber)}`);
  week.font = Font.semiboldSystemFont(9.5);
  week.textColor = C.accent;
  week.lineLimit = 1;
  row1.addSpacer();
  addNavButton(row1, C, "chevron.left", t(lang, "back"), "prev", 22, 20);
  row1.addSpacer(3);
  addNavButton(row1, C, "chevron.right", t(lang, "next"), "next", 22, 20);

  header.addSpacer(2);
  const row2 = header.addStack();
  row2.centerAlignContent();
  const date = row2.addText(`${formatWeekRangeLabel(stats.range, lang)} · ${groupName}`);
  date.font = Font.semiboldSystemFont(9);
  date.textColor = C.textMuted;
  date.lineLimit = 1;
  row2.addSpacer(5);
  addPill(row2, C, t(lang, "statsWeekendBadge"), C.night, C.nightHex, {
    padV: 1.5,
    padH: 5,
    font: Font.boldSystemFont(7.5)
  });
  row2.addSpacer();
  if (store.settings.showBattery) {
    addSymbol(row2, ["bolt.fill"], 8.5, C.success, "bold");
    row2.addSpacer(2);
    const battery = row2.addText(`${bat}%`);
    battery.font = Font.boldSystemFont(8.5);
    battery.textColor = C.success;
  }

  w.addSpacer(6);

  const hero = addGlassCard(w, C, {
    radius: 16,
    paddingTop: 7,
    paddingBottom: 7,
    paddingLeft: 10,
    paddingRight: 10
  });
  hero.layoutHorizontally();
  hero.centerAlignContent();

  const ring = hero.addImage(drawRing(66, stats.goalRate, C.accent, C.trackBg, {
    label: `${stats.doneThisWeek.length}`,
    sublabel: `/${stats.taskGoal}`,
    labelColor: C.textPrimary,
    subLabelColor: C.textMuted,
    thickness: 4.6,
    labelSize: 18,
    subLabelSize: 8.5
  }));
  ring.imageSize = new Size(66, 66);
  hero.addSpacer(10);

  const heroInfo = hero.addStack();
  heroInfo.layoutVertically();
  const heroInfoW = Math.max(120, contentW - 20 - 66 - 10);
  heroInfo.size = new Size(heroInfoW, 0);
  addMetricRow(heroInfo, C, {
    icon: ["checkmark.circle.fill"],
    label: t(lang, "statsTasksDone"),
    value: `${stats.doneThisWeek.length}`,
    color: C.success,
    width: heroInfoW
  });
  heroInfo.addSpacer(4);
  addMetricRow(heroInfo, C, {
    icon: ["graduationcap.fill"],
    label: t(lang, "statsExamsWeek"),
    value: `${stats.weekExams.length}${stats.weekAvg ? ` · ${stats.weekAvg}` : ""}`,
    color: C.accent,
    width: heroInfoW
  });
  heroInfo.addSpacer(4);
  addMetricRow(heroInfo, C, {
    icon: ["clock.fill"],
    label: t(lang, "statsLessons"),
    value: `${stats.lessonsTotal} · ${stats.hours.toFixed(1)} ${lang === "es" || lang === "en" ? "h" : "год"}`,
    color: C.night,
    width: heroInfoW
  });
  heroInfo.addSpacer(4);
  const momentum = heroInfo.addText(getMomentumLabel(stats, lang));
  momentum.font = Font.mediumSystemFont(7.5);
  momentum.textColor = stats.momentum >= 0 ? C.success : C.warning;
  momentum.lineLimit = 1;

  w.addSpacer(5);

  const loadCard = addGlassCard(w, C, {
    radius: 13,
    paddingTop: 6,
    paddingBottom: 6,
    paddingLeft: 9,
    paddingRight: 9
  });
  const loadHead = loadCard.addStack();
  loadHead.centerAlignContent();
  addSymbol(loadHead, ["bolt.fill"], 9, loadColor, "bold");
  loadHead.addSpacer(4);
  const loadTitle = loadHead.addText(t(lang, "statsWeekLoad"));
  loadTitle.font = Font.boldSystemFont(9);
  loadTitle.textColor = C.textPrimary;
  loadTitle.lineLimit = 1;
  loadHead.addSpacer();
  const loadPct = loadHead.addText(`${stats.loadPercent}%`);
  loadPct.font = Font.boldSystemFont(10);
  loadPct.textColor = loadColor;
  loadHead.addSpacer(4);
  const loadLabel = loadHead.addText(stats.loadLabel);
  loadLabel.font = Font.mediumSystemFont(8);
  loadLabel.textColor = C.textMuted;

  loadCard.addSpacer(4);
  const bar = loadCard.addImage(drawSegmentedBar(contentW - 18, 6, stats.loadPercent / 100, C));
  bar.imageSize = new Size(contentW - 18, 6);
  loadCard.addSpacer(3);

  const loadSub = loadCard.addStack();
  loadSub.centerAlignContent();
  const busiest = stats.busiestDay
    ? `${t(lang, "statsBusiest")}: ${I18N[lang].weekdaysShort[stats.busiestDay.date.getDay()]} (${stats.busiestDay.lessons.length})`
    : t(lang, "statsEmptyWeek");
  const busiestText = loadSub.addText(busiest);
  busiestText.font = Font.mediumSystemFont(7.5);
  busiestText.textColor = C.textMuted;
  busiestText.lineLimit = 1;
  loadSub.addSpacer();
  const streakText = loadSub.addText(`${t(lang, "statsStreak")}: ${stats.streak}`);
  streakText.font = Font.boldSystemFont(7.5);
  streakText.textColor = C.warning;

  w.addSpacer(5);

  const heatCard = addGlassCard(w, C, {
    radius: 13,
    paddingTop: 6,
    paddingBottom: 6,
    paddingLeft: 9,
    paddingRight: 9
  });
  const heatHead = heatCard.addStack();
  heatHead.centerAlignContent();
  addSymbol(heatHead, ["chart.bar.xaxis", "chart.bar.fill"], 8.5, C.accent, "bold");
  heatHead.addSpacer(4);
  const heatTitle = heatHead.addText(t(lang, "statsHeat"));
  heatTitle.font = Font.boldSystemFont(8.5);
  heatTitle.textColor = C.textPrimary;
  heatTitle.lineLimit = 1;
  heatHead.addSpacer();
  const heatSub = heatHead.addText(`${stats.schoolDays} ${t(lang, "statsDays")} · ${stats.freeDays} ${t(lang, "statsFreeDays").toLowerCase()}`);
  heatSub.font = Font.mediumSystemFont(7.5);
  heatSub.textColor = C.textMuted;
  heatCard.addSpacer(3);
  const heat = heatCard.addImage(drawHeatStrip(contentW - 18, 28, stats.days, C));
  heat.imageSize = new Size(contentW - 18, 28);

  w.addSpacer(5);

  const bottom = w.addStack();
  bottom.layoutHorizontally();
  const halfW = Math.floor((contentW - 6) / 2);
  const left = bottom.addStack();
  left.layoutVertically();
  left.size = new Size(halfW, 0);
  const right = bottom.addStack();
  right.layoutVertically();
  right.size = new Size(halfW, 0);

  const nextCard = addGlassCard(left, C, {
    radius: 12,
    paddingTop: 5,
    paddingBottom: 5,
    paddingLeft: 8,
    paddingRight: 8
  });
  const nextHead = nextCard.addStack();
  nextHead.centerAlignContent();
  addSymbol(nextHead, ["calendar"], 8.5, C.night, "bold");
  nextHead.addSpacer(3);
  const nextTitle = nextHead.addText(t(lang, "statsNextWeek"));
  nextTitle.font = Font.boldSystemFont(8.5);
  nextTitle.textColor = C.night;
  nextTitle.lineLimit = 1;
  nextCard.addSpacer(3);
  const nextValue = nextCard.addText(t(lang, "statsNextWeekValue", stats.nextLessons, stats.nextExamsCount));
  nextValue.font = Font.boldSystemFont(11);
  nextValue.textColor = C.textPrimary;
  nextValue.lineLimit = 1;
  nextCard.addSpacer(2);
  const nextSchool = findNextSchoolDate(store, stats.range.end, false);
  const nextFirst = nextSchool.resolved.lessons[0] || null;
  const nextSub = nextCard.addText(nextFirst ? `${I18N[lang].weekdaysShort[nextSchool.date.getDay()]} · ${nextFirst.subject}` : t(lang, "statsNoSchedule"));
  nextSub.font = Font.mediumSystemFont(7.5);
  nextSub.textColor = C.textMuted;
  nextSub.lineLimit = 1;

  const focusCard = addGlassCard(right, C, {
    radius: 12,
    paddingTop: 5,
    paddingBottom: 5,
    paddingLeft: 8,
    paddingRight: 8
  });
  const focusHead = focusCard.addStack();
  focusHead.centerAlignContent();
  addSymbol(focusHead, ["target", "scope"], 8.5, C.warning, "bold");
  focusHead.addSpacer(3);
  const focusTitle = focusHead.addText(t(lang, "statsFocus"));
  focusTitle.font = Font.boldSystemFont(8.5);
  focusTitle.textColor = C.warning;
  focusTitle.lineLimit = 1;
  focusCard.addSpacer(3);
  const focusValue = focusCard.addText(stats.topSubject || t(lang, "statsNoData"));
  focusValue.font = Font.boldSystemFont(10);
  focusValue.textColor = C.textPrimary;
  focusValue.lineLimit = 1;
  focusValue.minimumScaleFactor = 0.7;
  focusCard.addSpacer(2);
  const focusText = focusCard.addText(getWeekMotivation(stats, lang));
  focusText.font = Font.mediumSystemFont(7);
  focusText.textColor = C.textMuted;
  focusText.lineLimit = 2;

  w.addSpacer();
  addFooterBar(w, C, lang, {
    icon: ["chart.bar.fill"],
    text: t(lang, "statsRecapHint"),
    color: C.accent,
    size: 8.5,
    right: stats.momentum !== 0 ? getMomentumLabel(stats, lang) : "",
    rightColor: stats.momentum >= 0 ? C.success : C.warning
  });

  return w;
}

// ---------------------------------------------------------------------------
// Lock screen widgets
// ---------------------------------------------------------------------------

function buildLockScreenData(store, now, state, isNight, settings, lang, use12h) {
  const ls = sanitizeLockScreenSettings(settings && settings.lockScreen);
  const isMorning = now.getHours() < (store.settings.morningEndHour ?? 7);
  const nextInfo = findNextSchoolDate(store, now, isNight && isMorning);
  const nextFirst = nextInfo.resolved.lessons[0] || null;
  const nextDayShort = I18N[lang].weekdaysShort[nextInfo.date.getDay()];
  const todayLesson = isNight ? null : (state.lesson || null);
  const lesson = todayLesson || nextFirst;
  const active = !isNight && (state.mode === "in_lesson" || state.mode === "break") && Boolean(state.targetTime);

  let nextLesson = "";
  if (lesson) {
    const timeText = !todayLesson
      ? `${nextDayShort} · ${formatTimeDisplay(lesson.start, use12h)}`
      : (state.mode === "in_lesson"
        ? t(lang, "statsUntil", formatTimeDisplay(lesson.end, use12h))
        : (state.mode === "break"
          ? `${t(lang, "statsBreak")} · ${formatTimeDisplay(lesson.start, use12h)}`
          : `${formatTimeDisplay(lesson.start, use12h)}–${formatTimeDisplay(lesson.end, use12h)}`));
    nextLesson = `${lesson.subject} · ${timeText}`;
  } else {
    nextLesson = state.mode === "day_off" ? freeDayTitleFor(state, lang) : t(lang, "classesFinished");
  }

  let timer = "";
  if (active) {
    timer = t(lang, "statsIn", `${getMinutesUntil(state.targetTime, now)} ${getMinuteUnit(lang)}`);
  }

  const dayLessons = isNight ? nextInfo.resolved.lessons : (state.lessons || []);
  let daySchedule = "";
  if (dayLessons.length) {
    daySchedule = dayLessons
      .slice(0, 2)
      .map(item => `${formatTimeDisplay(item.start, use12h)} ${item.subject}`)
      .join(" · ");
    if (dayLessons.length > 2) daySchedule += ` +${dayLessons.length - 2}`;
  }

  const displayDate = isNight ? nextInfo.date : now;
  const dateText = `${I18N[lang].weekdaysShort[displayDate.getDay()]} · ${formatDayMonth(toISODate(displayDate), lang)}`;

  return {
    settings: ls,
    entries: composeLockScreenEntries(ls, {
      next_lesson: nextLesson,
      timer,
      day_schedule: daySchedule,
      date: dateText
    }),
    lesson,
    todayLesson,
    nextFirst,
    nextDayShort,
    active,
    dayLessons,
    timer,
    dateText,
    date: displayDate
  };
}

function addLockScreenRecap(card, C, lang, stats) {
  const head = card.addStack();
  head.centerAlignContent();
  addSymbol(head, ["chart.bar.fill"], 10, new Color(C.accentHex), "bold");
  head.addSpacer(4);
  const title = head.addText(t(lang, "statsWeekNumber", stats.weekNumber));
  title.font = Font.boldSystemFont(13);
  title.textColor = Color.white();
  title.lineLimit = 1;
  head.addSpacer();
  const badge = head.addText(t(lang, "statsWeekendBadge"));
  badge.font = Font.boldSystemFont(7);
  badge.textColor = new Color(C.accentHex);

  card.addSpacer(3);

  const main = card.addStack();
  main.centerAlignContent();
  const done = main.addText(`${stats.doneThisWeek.length}/${stats.taskGoal}`);
  done.font = Font.boldSystemFont(17);
  done.textColor = Color.white();
  main.addSpacer(5);
  const doneLabel = main.addText(t(lang, "statsTasksDone"));
  doneLabel.font = Font.mediumSystemFont(8);
  doneLabel.textColor = new Color("#FFFFFF", 0.82);
  main.addSpacer();
  const load = main.addText(`${stats.loadPercent}%`);
  load.font = Font.boldSystemFont(12);
  load.textColor = new Color(C.accentHex);

  card.addSpacer(3);
  const sub = card.addText(
    `${t(lang, "statsExamsShort", stats.weekExams.length)} · ${t(lang, "statsLessonsShort", stats.lessonsTotal)} · ${stats.loadLabel}`
  );
  sub.font = Font.mediumSystemFont(8);
  sub.textColor = new Color("#FFFFFF", 0.82);
  sub.lineLimit = 1;

  card.addSpacer(3);
  const bar = card.addImage(drawSegmentedBar(140, 3.5, stats.loadPercent / 100, C, 10));
  bar.imageSize = new Size(140, 3.5);
}

function renderLockScreenWidget(store, now, state, isNight, family, C) {
  const w = new ListWidget();
  const lang = store.settings.language;
  const use12h = store.settings.use12Hour;
  const celebration = getCelebration(store, now);
  const data = buildLockScreenData(store, now, state, isNight, store.settings, lang, use12h);
  const entries = data.entries;

  if (family === "accessoryInline") {
    let line;
    if (celebration) {
      line = getCelebrationText(lang, celebration);
      if (celebration.settings.showAge && celebration.age != null) {
        line += ` · ${t(lang, "birthdayAge", celebration.age)}`;
      }
    } else {
      line = entries.slice(0, 2).map(item => item.text).join(" · ");
      if (!line) line = store.profile.group || t(lang, "defaultPlannerTitle");
    }
    const text = w.addText(line.slice(0, 96));
    text.font = Font.semiboldSystemFont(12);
    text.lineLimit = 1;
    text.minimumScaleFactor = 0.6;
    return w;
  }

  if (family === "accessoryCircular") {
    w.addAccessoryWidgetBackground = true;
    const stack = w.addStack();
    stack.layoutVertically();
    stack.centerAlignContent();

    const white = Color.white();
    const track = new Color("#FFFFFF", 0.24);

    if (celebration) {
      const ring = stack.addImage(drawRing(52, 1, white, track, {
        label: celebration.settings.showAge && celebration.age != null ? `${celebration.age}` : "🎂",
        sublabel: "🎉",
        labelColor: white,
        subLabelColor: new Color("#FFFFFF", 0.72),
        thickness: 4,
        labelSize: 15,
        subLabelSize: 9
      }));
      ring.imageSize = new Size(52, 52);
      return w;
    }

    const blocks = data.settings.blocks;
    let ratio = 1;
    let label = "—";
    let sublabel = data.nextDayShort;

    if (blocks.includes("timer") && data.active) {
      ratio = state.progress;
      label = `${getMinutesUntil(state.targetTime, now)}`;
      sublabel = getMinuteUnit(lang);
    } else if (blocks.includes("next_lesson") && data.lesson) {
      ratio = data.active ? state.progress : (state.mode === "before_first" ? 0 : 1);
      label = formatTimeDisplay(data.lesson.start, false);
      sublabel = state.mode === "in_lesson" && data.todayLesson
        ? formatTimeDisplay(data.todayLesson.end, false)
        : data.nextDayShort;
    } else if (blocks.includes("date")) {
      label = `${data.date.getDate()}`;
      sublabel = I18N[lang].monthsShort[data.date.getMonth()];
    } else if (blocks.includes("day_schedule")) {
      label = `${data.dayLessons.length}`;
      sublabel = t(lang, "statsDays");
    }

    const ring = stack.addImage(drawRing(52, ratio, white, track, {
      label,
      sublabel,
      labelColor: white,
      subLabelColor: new Color("#FFFFFF", 0.72),
      thickness: 4,
      labelSize: 15,
      subLabelSize: 7
    }));
    ring.imageSize = new Size(52, 52);
    return w;
  }

  // accessoryRectangular
  w.addAccessoryWidgetBackground = true;
  w.setPadding(2, 2, 2, 2);

  const card = w.addStack();
  card.layoutVertically();
  card.setPadding(7, 9, 7, 9);
  card.cornerRadius = 16;
  card.backgroundColor = new Color("#000000", 0.58);
  card.borderWidth = 0.6;
  card.borderColor = new Color("#FFFFFF", 0.18);

  const white = Color.white();
  const subWhite = new Color("#FFFFFF", 0.82);

  if (celebration) {
    const head = card.addStack();
    head.centerAlignContent();
    addSymbol(head, ["party.popper.fill", "birthday.cake.fill", "gift.fill"], 12, new Color(C.accentHex), "bold");
    head.addSpacer(4);
    const title = head.addText(getCelebrationText(lang, celebration));
    title.font = Font.boldSystemFont(13.5);
    title.textColor = white;
    title.lineLimit = 1;
    title.minimumScaleFactor = 0.6;
    if (celebration.settings.showAge && celebration.age != null) {
      head.addSpacer(3);
      const badge = head.addText(t(lang, "birthdayAge", celebration.age));
      badge.font = Font.boldSystemFont(9);
      badge.textColor = new Color(C.accentHex);
      badge.lineLimit = 1;
    }

    for (const entry of entries.slice(0, 2)) {
      card.addSpacer(3);
      const line = card.addText(entry.text);
      line.font = Font.semiboldSystemFont(10.5);
      line.textColor = subWhite;
      line.lineLimit = 1;
      line.minimumScaleFactor = 0.68;
    }
    return w;
  }

  if (entries.length) {
    entries.slice(0, 3).forEach((entry, index) => {
      if (index > 0) card.addSpacer(3);
      const primary = index === 0;
      const line = card.addText(entry.text);
      line.font = primary ? Font.boldSystemFont(13.5) : Font.semiboldSystemFont(10.5);
      line.textColor = primary ? white : subWhite;
      line.lineLimit = 1;
      line.minimumScaleFactor = 0.66;
      line.leftAlignText();
    });
    return w;
  }

  const stats = computeWeekStats(store, now);
  if (shouldShowWeekendRecap(store, now)) {
    addLockScreenRecap(card, C, lang, stats);
    return w;
  }

  const title = card.addText(state.mode === "day_off" ? freeDayTitleFor(state, lang) : t(lang, "classesFinished"));
  title.font = Font.boldSystemFont(14);
  title.textColor = white;
  title.lineLimit = 1;

  card.addSpacer(3);
  const sub = card.addText(`${t(lang, "statsTasksShort", stats.doneThisWeek.length, stats.taskGoal)} · ${t(lang, "statsExamsShort", stats.weekExams.length)}`);
  sub.font = Font.mediumSystemFont(9);
  sub.textColor = subWhite;
  sub.lineLimit = 1;
  return w;
}

// ---------------------------------------------------------------------------
// Home screen widgets
// ---------------------------------------------------------------------------

function addHeroBlock(parent, family, C, ctx) {
  const { lang, use12h, stats, display, state, isNight, now, contentW, tasks, store } = ctx;
  const layout = store.settings.layout || defaultWidgetLayout();
  const mode = layout.heroMode || "ring";
  if (mode === "hidden") return null;

  const activeLesson = isNight ? display.lessons[0] : state.lesson;
  const showRooms = layout.showRooms !== false;
  const showTeachers = layout.showTeachers === true;

  const sizes = {
    small: { subject: 11.5, meta: 7.5, sub: 8, title: 11.5, ring: 38, ringThickness: 3.2, ringLabel: 11, ringSub: 6, progressW: 62, padV: 6, padH: 8, gap: 2, heroGap: 5 },
    medium: { subject: 12, meta: 8, sub: 8, title: 11, ring: 36, ringThickness: 3.2, ringLabel: 11, ringSub: 5.5, progressW: 96, padV: 4, padH: 9, gap: 2, heroGap: 6 },
    large: { subject: 15, meta: 9, sub: 8.5, title: 10, ring: 56, ringThickness: 4, ringLabel: 17, ringSub: 8, progressW: Math.max(90, contentW * 0.52), padV: 9, padH: 11, gap: 3, heroGap: 8 }
  };
  const cfg = sizes[family] || sizes.large;
  // Long days need a smaller hero so all lesson rows still fit on screen.
  const lessonCount = Array.isArray(display.lessons) ? display.lessons.length : 0;
  const denseHero = family === "large" && lessonCount >= 7;
  const hcfg = denseHero
    ? {
        ...cfg,
        subject: lessonCount >= 10 ? 13 : 14,
        ring: lessonCount >= 10 ? 38 : 46,
        ringThickness: 3.2,
        ringLabel: lessonCount >= 10 ? 11 : 13,
        ringSub: 6.5,
        progressW: Math.max(90, contentW * 0.46),
        padV: lessonCount >= 10 ? 4 : 6,
        padH: 9,
        gap: 2,
        heroGap: 6
      }
    : cfg;

  const metaText = activeLesson
    ? (isNight
      ? t(lang, "startsAt", formatTimeDisplay(activeLesson.start, use12h))
      : (state.mode === "break"
        ? t(lang, "breakNext", activeLesson.slot)
        : `#${activeLesson.slot} · ${formatTimeDisplay(activeLesson.start, use12h)}${family === "small" ? "" : `–${formatTimeDisplay(activeLesson.end, use12h)}`}`))
    : "";

  const subParts = [];
  if (activeLesson) {
    if (state.mode === "in_lesson") subParts.push(t(lang, "statsUntil", formatTimeDisplay(activeLesson.end, use12h)));
    else if (state.mode === "break") subParts.push(t(lang, "statsBreak"));
    if (showRooms && activeLesson.room) subParts.push(t(lang, "roomShort", activeLesson.room));
    if (showTeachers && activeLesson.teacher) subParts.push(activeLesson.teacher);
    if (!subParts.length) subParts.push(formatShortDate(display.date, lang));
  } else {
    const next = display.lessons[0] || null;
    subParts.push(next ? `${display.dayShort} · ${next.subject}` : (state.vacation ? vacationCountdown(state.vacation, now, lang) : (tasks[0] ? tasks[0].title : t(lang, "freeDaySubtitle"))));
  }
  const subText = subParts.join(" · ");
  const subjectText = activeLesson
    ? activeLesson.subject
    : (state.mode === "day_off" ? freeDayTitleFor(state, lang) : t(lang, "classesFinished"));

  if (mode === "minimal_text") {
    const box = parent.addStack();
    box.layoutVertically();
    box.setPadding(1, 1, 1, 1);
    if (activeLesson) {
      const meta = box.addText(metaText);
      meta.font = Font.boldSystemFont(cfg.meta + 1);
      meta.textColor = getLessonColor(activeLesson, C);
      meta.lineLimit = 1;
      box.addSpacer(1);
    }
    const title = box.addText(subjectText);
    title.font = Font.boldSystemFont(family === "large" ? 22 : family === "medium" ? 17 : 15);
    title.textColor = C.textPrimary;
    title.lineLimit = 1;
    title.minimumScaleFactor = 0.7;
    box.addSpacer(1);
    const sub = box.addText(subText);
    sub.font = Font.mediumSystemFont(cfg.sub);
    sub.textColor = C.textMuted;
    sub.lineLimit = 1;
    return box;
  }

  if (mode === "compact") {
    const card = addGlassCard(parent, C, {
      paddingTop: 5,
      paddingBottom: 5,
      paddingLeft: cfg.padH,
      paddingRight: cfg.padH
    });
    card.layoutHorizontally();
    card.centerAlignContent();
    if (activeLesson) {
      const sCol = getLessonColor(activeLesson, C);
      const dot = card.addStack();
      dot.size = new Size(5, 5);
      dot.cornerRadius = 2.5;
      dot.backgroundColor = sCol;
      card.addSpacer(5);
      const subject = card.addText(activeLesson.subject);
      subject.font = Font.boldSystemFont(cfg.subject);
      subject.textColor = C.textPrimary;
      subject.lineLimit = 1;
      subject.minimumScaleFactor = 0.7;
      card.addSpacer();
      const meta = card.addText(
        `${metaText}${showRooms && activeLesson.room ? ` · ${t(lang, "roomShort", activeLesson.room)}` : ""}${showTeachers && activeLesson.teacher ? ` · ${activeLesson.teacher}` : ""}`
      );
      meta.font = Font.semiboldSystemFont(cfg.meta);
      meta.textColor = sCol;
      meta.lineLimit = 1;
      meta.minimumScaleFactor = 0.65;
    } else {
      const title = card.addText(subjectText);
      title.font = Font.boldSystemFont(cfg.subject);
      title.textColor = C.night;
      title.lineLimit = 1;
      card.addSpacer();
      const sub = card.addText(subText);
      sub.font = Font.mediumSystemFont(cfg.meta);
      sub.textColor = C.textMuted;
      sub.lineLimit = 1;
    }
    return card;
  }

  const hero = addGlassCard(parent, C, {
    paddingTop: hcfg.padV,
    paddingBottom: hcfg.padV,
    paddingLeft: hcfg.padH,
    paddingRight: hcfg.padH
  });
  hero.layoutHorizontally();
  hero.centerAlignContent();

  const heroInfo = hero.addStack();
  heroInfo.layoutVertically();

  if (activeLesson) {
    const sCol = getLessonColor(activeLesson, C);
    const meta = heroInfo.addStack();
    meta.centerAlignContent();
    const dot = meta.addStack();
    dot.size = new Size(4.5, 4.5);
    dot.cornerRadius = 2.25;
    dot.backgroundColor = sCol;
    meta.addSpacer(4);
    const metaLabel = meta.addText(metaText);
    metaLabel.font = Font.boldSystemFont(hcfg.meta);
    metaLabel.textColor = sCol;
    metaLabel.lineLimit = 1;
    metaLabel.minimumScaleFactor = 0.7;
    if (family === "large" && showRooms && activeLesson.room) {
      meta.addSpacer();
      const room = meta.addText(t(lang, "roomShort", activeLesson.room));
      room.font = Font.semiboldSystemFont(8.5);
      room.textColor = C.textSecondary;
    }

    heroInfo.addSpacer(hcfg.gap);
    const subject = heroInfo.addText(activeLesson.subject);
    subject.font = Font.boldSystemFont(hcfg.subject);
    subject.textColor = C.textPrimary;
    subject.lineLimit = 1;
    subject.minimumScaleFactor = 0.7;

    heroInfo.addSpacer(1);
    const sub = heroInfo.addText(subText);
    sub.font = Font.regularSystemFont(hcfg.sub);
    sub.textColor = C.textMuted;
    sub.lineLimit = 1;

    if (!isNight && (state.mode === "in_lesson" || state.mode === "break")) {
      heroInfo.addSpacer(family === "large" ? 5 : 2);
      const barH = family === "large" ? 3.5 : 2.6;
      const bar = heroInfo.addImage(drawProgressBar(hcfg.progressW, barH, state.progress, sCol, C.trackBg));
      bar.imageSize = new Size(hcfg.progressW, barH);
    }

    hero.addSpacer(hcfg.heroGap);
    let ringLabel = `${stats.doneThisWeek.length}`;
    let ringSub = `/${stats.taskGoal}`;
    let ringRatio = stats.goalRate;
    if (!isNight && (state.mode === "in_lesson" || state.mode === "break") && state.targetTime) {
      ringLabel = `${getMinutesUntil(state.targetTime, now)}`;
      ringSub = getMinuteUnit(lang);
      ringRatio = state.progress;
    } else if (!isNight && state.mode === "before_first" && state.targetTime) {
      ringLabel = `${getMinutesUntil(state.targetTime, now)}`;
      ringSub = getMinuteUnit(lang);
      ringRatio = 0;
    }
    const ring = hero.addImage(drawRing(hcfg.ring, ringRatio, sCol, C.trackBg, {
      label: ringLabel,
      sublabel: ringSub,
      labelColor: C.textPrimary,
      subLabelColor: C.textMuted,
      thickness: hcfg.ringThickness,
      labelSize: hcfg.ringLabel,
      subLabelSize: hcfg.ringSub
    }));
    ring.imageSize = new Size(hcfg.ring, hcfg.ring);
    return hero;
  }

  const title = heroInfo.addText(state.mode === "day_off" ? freeDayTitleFor(state, lang) : t(lang, "classesFinished"));
  title.font = Font.boldSystemFont(hcfg.title);
  title.textColor = C.night;
  title.lineLimit = 1;
  heroInfo.addSpacer(hcfg.gap);

  const next = display.lessons[0] || null;
  const main = heroInfo.addText(next ? `${display.dayShort} · ${next.subject}` : (state.vacation ? vacationCountdown(state.vacation, now, lang) : (tasks[0] ? tasks[0].title : t(lang, "freeDaySubtitle"))));
  main.font = Font.boldSystemFont(hcfg.subject);
  main.textColor = C.textPrimary;
  main.lineLimit = family === "small" ? 2 : 1;
  main.minimumScaleFactor = 0.7;
  heroInfo.addSpacer(1);

  const hint = heroInfo.addText(`${t(lang, "statsTasksShort", stats.doneThisWeek.length, stats.taskGoal)} · ${t(lang, "statsLoadShort")} ${stats.loadPercent}%`);
  hint.font = Font.mediumSystemFont(Math.max(7, hcfg.sub - 0.5));
  hint.textColor = C.textMuted;
  hint.lineLimit = 1;

  hero.addSpacer(hcfg.heroGap);
  // On holidays the ring counts the days left.
  const vacRing = state.vacation ? vacationProgress(state.vacation, now) : null;
  const ring = hero.addImage(drawRing(hcfg.ring, vacRing ? vacRing.ratio : stats.goalRate, C.accent, C.trackBg, {
    label: vacRing ? `${vacRing.left}` : `${stats.doneThisWeek.length}`,
    sublabel: vacRing ? t(lang, "daysShort") : `/${stats.taskGoal}`,
    labelColor: C.textPrimary,
    subLabelColor: C.textMuted,
    thickness: hcfg.ringThickness,
    labelSize: hcfg.ringLabel,
    subLabelSize: hcfg.ringSub
  }));
  ring.imageSize = new Size(hcfg.ring, hcfg.ring);
  return hero;
}

function gradeScaleLabel(scale) {
  return scale === 12 || scale === 5 ? `1–${scale}` : `0–${scale}`;
}

function addStatTileFor(parent, C, lang, tileId, ctx, opts = {}) {
  const { stats, display, now, isViewingToday, isNight, store } = ctx;
  const base = { width: opts.width, valueSize: opts.valueSize || 14, labelSize: opts.labelSize || 7.5, subSize: opts.subSize || 7 };

  if (tileId === "gpa") {
    const scale = gradeScaleOf(store.settings);
    const grades = (store.exams || []).map(exam => Number(exam.grade))
      .filter(grade => Number.isFinite(grade) && grade >= 0 && grade <= scale);
    const average = grades.length ? grades.reduce((sum, grade) => sum + grade, 0) / grades.length : null;
    const target = Number(store.settings.gpaTarget) || 0;
    const needed = target > 0 && grades.length
      ? Math.max(0, (target * (grades.length + 1)) - grades.reduce((sum, grade) => sum + grade, 0))
      : target;
    const averageText = average === null ? "—" : average.toFixed(1);
    const requiredText = target > 0
      ? (needed > scale ? `>${scale}` : Math.min(scale, needed).toFixed(1))
      : "—";
    return addStatTile(parent, C, {
      ...base,
      icon: ["chart.bar.fill"],
      label: t(lang, "statsGpa"),
      value: averageText,
      sub: target > 0 ? t(lang, "statsRequiredGrade", requiredText) : `${grades.length}`,
      color: C.accent
    });
  }

  if (tileId === "attendance") {
    const entries = Object.values(store.attendance || {});
    const present = entries.reduce((sum, item) => sum + (Number(item.present) || 0), 0);
    const absent = entries.reduce((sum, item) => sum + (Number(item.absent) || 0), 0);
    const total = present + absent;
    const percent = total ? Math.round((present / total) * 100) : 0;
    const limit = Number.isInteger(store.settings.attendanceLimit) ? store.settings.attendanceLimit : 3;
    const color = absent >= limit ? C.danger : C.success;
    return addStatTile(parent, C, {
      ...base,
      icon: ["checkmark.seal.fill"],
      label: t(lang, "statsAttendance"),
      value: total ? `${percent}%` : "—",
      sub: t(lang, "statsAttendanceRate", present, total),
      color
    });
  }

  if (tileId === "exams") {
    return addStatTile(parent, C, {
      ...base,
      icon: ["graduationcap.fill"],
      label: t(lang, "statsExams"),
      value: `${stats.weekExams.length}`,
      sub: stats.weekAvg ? `${t(lang, "statsAvg")} ${stats.weekAvg}` : t(lang, "statsNoGrades"),
      color: C.accent
    });
  }

  if (tileId === "load") {
    return addStatTile(parent, C, {
      ...base,
      icon: ["bolt.fill"],
      label: t(lang, "statsLoad"),
      value: `${stats.loadPercent}%`,
      sub: stats.loadLabel,
      color: getLoadColor(stats.loadPercent, C)
    });
  }

  if (tileId === "streak") {
    return addStatTile(parent, C, {
      ...base,
      icon: ["flame.fill"],
      label: t(lang, "statsStreak"),
      value: `${stats.streak}`,
      sub: stats.momentum >= 0 ? `+${stats.momentum}` : `${stats.momentum}`,
      color: C.warning
    });
  }

  if (tileId === "lessons_left") {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const left = (isViewingToday && !isNight)
      ? display.lessons.filter(lesson => toMinutes(lesson.end) > nowMin).length
      : display.lessons.length;
    return addStatTile(parent, C, {
      ...base,
      icon: ["clock.fill"],
      label: t(lang, "statsLessons"),
      value: `${left}`,
      sub: t(lang, "statsLessonsLeft"),
      color: C.night
    });
  }

  return addStatTile(parent, C, {
    ...base,
    icon: ["checkmark.circle.fill"],
    label: t(lang, "statsTasks"),
    value: t(lang, "statsTasksShort", stats.doneThisWeek.length, stats.taskGoal),
    sub: t(lang, "statsDone"),
    color: C.success
  });
}

function addStatsRow(parent, C, lang, tileIds, ctx, contentW, opts = {}) {
  const ids = (tileIds || ["tasks", "exams", "load"]).slice(0, 3);
  if (!ids.length) return null;
  const row = parent.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const gap = opts.gap ?? 6;
  const tileW = Math.floor((contentW - gap * (ids.length - 1)) / ids.length);
  ids.forEach((id, index) => {
    if (index) row.addSpacer(gap);
    addStatTileFor(row, C, lang, id, ctx, {
      width: tileW,
      valueSize: opts.valueSize || 14,
      labelSize: opts.labelSize || 7.5,
      subSize: opts.subSize || 7
    });
  });
  return row;
}

function addWidgetFooter(parent, C, lang, tasks, stats, use12h) {
  const freeWindow = stats.freeWindows[0];
  const footerText = freeWindow
    ? `${t(lang, "statsFreeWindow")}: ${formatTimeDisplay(freeWindow.start, use12h)}–${formatTimeDisplay(freeWindow.end, use12h)}`
    : (stats.nextExam
      ? `${t(lang, "statsNextExam")}: ${formatDayMonth(stats.nextExam.dateISO, lang)} · ${stats.nextExam.subject}`
      : (tasks[0]
        ? `${formatDayMonth(tasks[0].dateISO, lang)} · ${tasks[0].title}`
        : t(lang, "statsRecapHint")));
  addFooterBar(parent, C, lang, {
    icon: freeWindow ? ["clock.badge.checkmark", "clock"] : ["graduationcap.fill", "calendar"],
    text: footerText,
    color: freeWindow ? C.night : C.accent,
    size: 8,
    right: stats.streak > 0 ? `🔥 ${stats.streak}` : `${stats.loadPercent}%`
  });
}

function renderSmallWidget(store, now, targetDate, isViewingToday, state, isNight, C, bgImage, celebration = null) {
  const w = new ListWidget();
  w.setPadding(10, 10, 10, 10);
  w.url = URLScheme.forRunningScript();
  applyWidgetSurface(w, C, bgImage, "small", store.settings);

  const lang = store.settings.language;
  const use12h = store.settings.use12Hour;
  const tasks = getActiveTasks(store);
  const examSummary = getExamSummary(store, now);
  const stats = computeWeekStats(store, now);
  const groupName = store.profile.group || t(lang, "defaultPlannerTitle");
  const display = getDisplayContext(store, now, targetDate, state, isNight);
  const badge = getStatusForDisplay(store, now, targetDate, isViewingToday, state, isNight, C);
  const contentW = getWidgetContentWidth("small");
  const layout = store.settings.layout || defaultWidgetLayout();
  const blockCtx = { C, lang, store, display, state, isNight, isViewingToday, use12h, tasks, examSummary, stats, now };

  const header = w.addStack();
  header.centerAlignContent();
  const titleBtn = header.addStack();
  titleBtn.centerAlignContent();
  bindAction(titleBtn, t(lang, "returnToToday"), "today");
  if (isNight) {
    addSymbol(titleBtn, ["moon.stars.fill", "moon.fill"], 9.5, C.night, "bold");
    titleBtn.addSpacer(3);
  }
  const group = titleBtn.addText(groupName);
  group.font = Font.boldSystemFont(10);
  group.textColor = C.textPrimary;
  group.lineLimit = 1;
  group.minimumScaleFactor = 0.7;
  header.addSpacer();
  const date = header.addText(`${display.dayShort} · ${formatDayMonth(display.iso, lang)}`);
  date.font = Font.semiboldSystemFont(8);
  date.textColor = C.textMuted;
  date.lineLimit = 1;

  if (celebration) {
    w.addSpacer(4);
    addBirthdayBanner(w, C, lang, celebration, { size: 8.5, padV: 4, padH: 6, radius: 8 });
  }

  w.addSpacer(4);

  addHeroBlock(w, "small", C, {
    store, lang, use12h, tasks, stats, display, state, isNight, now, contentW
  });

  w.addSpacer(4);

  if (layout.showStatsRow) {
    w.addSpacer(4);
    addStatsRow(w, C, lang, layout.statTiles, blockCtx, contentW, {
      gap: 3, valueSize: 11, labelSize: 6.5, subSize: 5.5
    });
  }

  const leftBlocks = layout.leftBlocks || [];
  const rightBlocks = layout.rightBlocks || [];
  if (leftBlocks.length || rightBlocks.length) {
    w.addSpacer(4);
    const content = w.addStack();
    content.layoutHorizontally();
    const gap = leftBlocks.length && rightBlocks.length ? 4 : 0;
    const colW = Math.floor((contentW - gap) / (leftBlocks.length && rightBlocks.length ? 2 : 1));
    if (leftBlocks.length) {
      renderWidgetColumn(content, leftBlocks, blockCtx, colW, "small", {
        gap: 3,
        blockOpts: {
          max: 1, padding: 4, headSize: 7, rowSize: 7, timeSize: 6.5, titleSize: 7.5, subSize: 6,
          showBreaks: layout.showBreaks, showRooms: layout.showRooms, showTeachers: layout.showTeachers
        }
      });
    }
    if (gap) content.addSpacer(gap);
    if (rightBlocks.length) {
      renderWidgetColumn(content, rightBlocks, blockCtx, colW, "small", {
        gap: 3,
        blockOpts: {
          max: 1, padding: 4, headSize: 7, rowSize: 7, timeSize: 6.5, titleSize: 7.5, subSize: 6,
          showBreaks: layout.showBreaks, showRooms: layout.showRooms, showTeachers: layout.showTeachers
        }
      });
    }
  }

  if (layout.showFooter) {
    w.addSpacer();
    const deadline = getNextDeadlineInfo(tasks, examSummary.upcoming, lang);
    const deadlineColor = deadline.color === "warning" ? C.warning : (deadline.color === "accent" ? C.accent : C.textMuted);
    addFooterBar(w, C, lang, {
      icon: deadline.icon,
      text: deadline.text,
      color: deadlineColor,
      size: 8,
      right: stats.streak > 0 ? `🔥 ${stats.streak}` : ""
    });
  }

  return w;
}

function renderMediumWidget(store, now, targetDate, isViewingToday, state, isNight, C, bgImage, celebration = null) {
  const w = new ListWidget();
  w.setPadding(9, 10, 9, 10);
  w.url = URLScheme.forRunningScript();
  applyWidgetSurface(w, C, bgImage, "medium", store.settings);

  const lang = store.settings.language;
  const use12h = store.settings.use12Hour;
  const tasks = getActiveTasks(store);
  const examSummary = getExamSummary(store, now);
  const stats = computeWeekStats(store, now);
  const groupName = store.profile.group || t(lang, "defaultPlannerTitle");
  const bat = Device.batteryLevel() >= 0 ? Math.round(Device.batteryLevel() * 100) : 100;
  const display = getDisplayContext(store, now, targetDate, state, isNight);
  const badge = getStatusForDisplay(store, now, targetDate, isViewingToday, state, isNight, C);
  const contentW = getWidgetContentWidth("medium");
  const layout = store.settings.layout || defaultWidgetLayout();
  const blockCtx = { C, lang, store, display, state, isNight, isViewingToday, use12h, tasks, examSummary, stats, now };

  addHeaderBlock(w, C, lang, {
    title: groupName,
    subtitle: display.dayFull,
    date: formatShortDate(display.date, lang),
    badge,
    hasTimer: badge.hasTimer,
    targetTime: state.targetTime,
    night: isNight,
    showBattery: store.settings.showBattery,
    battery: bat,
    streak: stats.streak,
    titleSize: 11,
    navSize: 17,
    dateSize: 8,
    gap: 1
  });

  if (celebration) {
    w.addSpacer(3);
    addBirthdayBanner(w, C, lang, celebration, { size: 10, padV: 4, padH: 7, radius: 9 });
  }

  addHeroBlock(w, "medium", C, {
    store, lang, use12h, tasks, stats, display, state, isNight, now, contentW
  });

  w.addSpacer(3);
  const leftBlocks = (layout.leftBlocks || []).slice(0, 1);
  const rightBlocks = (layout.rightBlocks || []).slice(0, 1);
  const content = w.addStack();
  content.layoutHorizontally();
  if (leftBlocks.length && rightBlocks.length) {
    const gap = 6;
    const columnWidth = Math.floor((contentW - gap) / 2);
    renderWidgetColumn(content, leftBlocks, blockCtx, columnWidth, "medium", {
      gap: 0,
      blockOpts: {
        timelineMax: lessonCapFor(layout, "medium", 2),
        showBreaks: layout.showBreaks,
        showRooms: layout.showRooms,
        showTeachers: layout.showTeachers
      }
    });
    content.addSpacer(gap);
    renderWidgetColumn(content, rightBlocks, blockCtx, columnWidth, "medium", {
      gap: 0,
      blockOpts: {
        timelineMax: lessonCapFor(layout, "medium", 2),
        showBreaks: layout.showBreaks,
        showRooms: layout.showRooms,
        showTeachers: layout.showTeachers
      }
    });
  } else {
    const blocks = leftBlocks.length ? leftBlocks : rightBlocks;
    if (blocks.length) {
      renderWidgetColumn(content, blocks, blockCtx, contentW, "medium", {
        gap: 0,
        blockOpts: {
          timelineMax: lessonCapFor(layout, "medium", 2),
          showBreaks: layout.showBreaks,
          showRooms: layout.showRooms,
          showTeachers: layout.showTeachers
        }
      });
    }
  }

  if (layout.showFooter) {
    w.addSpacer();
    addWidgetFooter(w, C, lang, tasks, stats, use12h);
  }

  return w;
}

function renderLargeWidget(store, now, targetDate, isViewingToday, state, isNight, C, bgImage, celebration = null) {
  const w = new ListWidget();
  w.setPadding(12, 12, 12, 12);
  w.url = URLScheme.forRunningScript();
  applyWidgetSurface(w, C, bgImage, "large", store.settings);

  const lang = store.settings.language;
  const use12h = store.settings.use12Hour;
  const tasks = getActiveTasks(store);
  const examSummary = getExamSummary(store, now);
  const stats = computeWeekStats(store, now);
  const groupName = store.profile.group || t(lang, "defaultPlannerTitle");
  const bat = Device.batteryLevel() >= 0 ? Math.round(Device.batteryLevel() * 100) : 100;
  const display = getDisplayContext(store, now, targetDate, state, isNight);
  const badge = getStatusForDisplay(store, now, targetDate, isViewingToday, state, isNight, C);
  const contentW = getWidgetContentWidth("large");
  const layout = store.settings.layout || defaultWidgetLayout();
  const blockCtx = { C, lang, store, display, state, isNight, isViewingToday, use12h, tasks, examSummary, stats, now };

  addHeaderBlock(w, C, lang, {
    title: groupName,
    subtitle: display.dayFull,
    date: formatShortDate(display.date, lang),
    badge,
    hasTimer: badge.hasTimer,
    targetTime: state.targetTime,
    night: isNight,
    showBattery: store.settings.showBattery,
    battery: bat,
    streak: stats.streak,
    titleSize: 13,
    navSize: 22,
    dateSize: 9.5,
    gap: 3
  });

  if (celebration) {
    w.addSpacer(4);
    addBirthdayBanner(w, C, lang, celebration, { size: 11.5, padV: 5, padH: 9, radius: 11 });
  }

  addHeroBlock(w, "large", C, {
    store, lang, use12h, tasks, stats, display, state, isNight, now, contentW
  });

  if (layout.showStatsRow) {
    w.addSpacer(5);
    addStatsRow(w, C, lang, layout.statTiles, blockCtx, contentW);
  }

  w.addSpacer(5);

  const content = w.addStack();
  content.layoutHorizontally();
  const maxPerColumn = Math.max(1, Math.min(4, Number(layout.maxBlocksPerColumn) || 3));
  const leftBlocks = (layout.leftBlocks || []).slice(0, maxPerColumn);
  const rightBlocks = (layout.rightBlocks || []).slice(0, maxPerColumn);
  if (leftBlocks.length && rightBlocks.length) {
    const gap = 8;
    const leftW = Math.floor((contentW - gap) / 2);
    const rightW = contentW - gap - leftW;
    renderWidgetColumn(content, leftBlocks, blockCtx, leftW, "large", {
      gap: 5,
      blockOpts: {
        timelineMax: lessonCapFor(layout, "large", 10),
        showBreaks: layout.showBreaks,
        showRooms: layout.showRooms,
        showTeachers: layout.showTeachers
      }
    });
    content.addSpacer(gap);
    renderWidgetColumn(content, rightBlocks, blockCtx, rightW, "large", {
      gap: 5,
      blockOpts: {
        timelineMax: lessonCapFor(layout, "large", 10),
        showBreaks: layout.showBreaks,
        showRooms: layout.showRooms,
        showTeachers: layout.showTeachers
      }
    });
  } else if (leftBlocks.length || rightBlocks.length) {
    renderWidgetColumn(content, leftBlocks.length ? leftBlocks : rightBlocks, blockCtx, contentW, "large", {
      gap: 5,
      blockOpts: {
        timelineMax: lessonCapFor(layout, "large", 10),
        showBreaks: layout.showBreaks,
        showRooms: layout.showRooms,
        showTeachers: layout.showTeachers
      }
    });
  }

  if (layout.showFooter) {
    w.addSpacer();
    addWidgetFooter(w, C, lang, tasks, stats, use12h);
  }

  return w;
}


// ============================================================================
// 12b. CATALOG STYLES (12 new themes from shared/widget-themes.json)
// ============================================================================
// The Android widget draws the same parts from the same pack (CatalogWidget.kt):
// the background, cards, icon tiles and dots come from the shared drawing
// commands, and the places of the parts from catalogGeometry().

function catalogColorOf(value) {
  return new Color(value.c, value.a);
}

// Scales a photo so it covers the area, like "aspect fill".
function catalogCoverRect(image, w, h) {
  const iw = image && image.size ? image.size.width : w;
  const ih = image && image.size ? image.size.height : h;
  const scale = Math.max(w / Math.max(1, iw), h / Math.max(1, ih));
  const dw = iw * scale;
  const dh = ih * scale;
  return new Rect((w - dw) / 2, (h - dh) / 2, dw, dh);
}

function catalogDrawOps(ctx, ops, w, h, photo) {
  for (const op of ops) {
    if (op.t === "rect") {
      ctx.setFillColor(new Color(op.c, op.a));
      ctx.fillRect(new Rect(op.x, op.y, op.w, op.h));
    } else if (op.t === "oval") {
      ctx.setFillColor(new Color(op.c, op.a));
      ctx.fillEllipse(new Rect(op.x, op.y, op.w, op.h));
    } else if (op.t === "rrect" || op.t === "rrstroke") {
      const path = new Path();
      path.addRoundedRect(new Rect(op.x, op.y, op.w, op.h), op.r, op.r);
      ctx.addPath(path);
      if (op.t === "rrect") {
        ctx.setFillColor(new Color(op.c, op.a));
        ctx.fillPath();
      } else {
        ctx.setStrokeColor(new Color(op.c, op.a));
        ctx.setLineWidth(op.lw);
        ctx.strokePath();
      }
    } else if (op.t === "poly") {
      const path = new Path();
      path.addLines(op.pts.map(([x, y]) => new Point(x, y)));
      path.closeSubpath();
      ctx.addPath(path);
      ctx.setFillColor(new Color(op.c, op.a));
      ctx.fillPath();
    } else if (op.t === "path") {
      const path = new Path();
      path.move(new Point(op.pts[0][0], op.pts[0][1]));
      for (let i = 1; i < op.pts.length; i++) path.addLine(new Point(op.pts[i][0], op.pts[i][1]));
      ctx.addPath(path);
      ctx.setStrokeColor(new Color(op.c, op.a));
      ctx.setLineWidth(op.lw);
      ctx.strokePath();
    } else if (op.t === "tile") {
      // One period of the pattern is drawn once, then repeated.
      const tileCtx = new DrawContext();
      tileCtx.size = new Size(op.tw, op.th);
      tileCtx.opaque = false;
      tileCtx.respectScreenScale = true;
      catalogDrawOps(tileCtx, op.ops, op.tw, op.th, null);
      const tile = tileCtx.getImage();
      for (let ty = op.y; ty < op.y + op.h; ty += op.th) {
        for (let tx = op.x; tx < op.x + op.w; tx += op.tw) ctx.drawImageInRect(tile, new Rect(tx, ty, op.tw, op.th));
      }
    } else if (op.t === "photo" && photo) {
      // A car picture comes with its own rect (cropped by the engine); the person's photo fills the widget.
      ctx.drawImageInRect(photo, op.w > 0 && op.h > 0 ? new Rect(op.x, op.y, op.w, op.h) : catalogCoverRect(photo, w, h));
    }
  }
}

function catalogImage(w, h, ops, photo = null) {
  const ctx = new DrawContext();
  ctx.size = new Size(Math.max(1, w), Math.max(1, h));
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  catalogDrawOps(ctx, ops, w, h, photo);
  return ctx.getImage();
}

function catalogSurfaceImage(res, family, bgImage) {
  const size = getWidgetSize(family);
  return catalogImage(size.width, size.height,
    catalogSurfaceOps(CATALOG, res, size.width, size.height, { photo: Boolean(bgImage), family }), bgImage);
}

// Same roles get the monospaced face on Android (CatalogWidget.typeface).
function catalogFont(res, role, size) {
  const mono = res.font === "mono" || res.font === "pixel";
  const pixel = res.font === "pixel";
  if (role === "time") return mono ? Font.heavyMonospacedSystemFont(size) : Font.boldSystemFont(size);
  if (role === "label") return mono ? Font.boldMonospacedSystemFont(size) : Font.semiboldSystemFont(size);
  if (role === "title" || role === "tile") return pixel ? Font.boldMonospacedSystemFont(size) : Font.boldSystemFont(size);
  if (role === "rowTitle") return pixel ? Font.semiboldMonospacedSystemFont(size) : Font.semiboldSystemFont(size);
  return pixel ? Font.regularMonospacedSystemFont(size) : Font.mediumSystemFont(size);
}

function catalogAddText(parent, text, font, color, opts = {}) {
  const item = parent.addText(String(text));
  item.font = font;
  item.textColor = catalogColorOf(color);
  item.lineLimit = opts.lines || 1;
  item.minimumScaleFactor = opts.scale || 0.7;
  return item;
}

function catalogTimeRange(lesson, use12h) {
  return `${formatTimeDisplay(lesson.start, use12h)} – ${formatTimeDisplay(lesson.end, use12h)}`;
}

function catalogDayLabel(date, now, lang) {
  const diff = isoDayNumber(toISODate(date)) - isoDayNumber(toISODate(now));
  if (diff === 0) return catalogText(CATALOG, lang, "todayWord");
  if (diff === 1) return catalogText(CATALOG, lang, "tomorrow");
  return catalogDayName(CATALOG, lang, date.getDay(), date.getDate(), date.getMonth() + 1);
}

function catalogLessonDetail(lesson, layout, lang, use12h) {
  const parts = [formatTimeDisplay(lesson.start, use12h)];
  if (layout.showRooms !== false && lesson.room) parts.push(catalogText(CATALOG, lang, "room", { r: lesson.room }));
  if (layout.showTeachers === true && lesson.teacher) parts.push(lesson.teacher);
  return parts.join(" · ");
}

function catalogDotStates(lessons, activeIndex, isToday, now, max) {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const states = lessons.map((lesson, index) => {
    if (index === activeIndex) return "active";
    if (isToday && toMinutes(lesson.end) <= nowMin) return "done";
    return "todo";
  });
  if (states.length <= max) return states;
  const start = Math.max(0, Math.min(states.length - max, activeIndex - Math.floor(max / 2)));
  return states.slice(start, start + max);
}

/**
 * What a catalog widget shows. The Android widget builds the same model
 * (CatalogWidget.model) from its own schedule engine.
 */
function buildCatalogModel(store, now, targetDate, isViewingToday, state, family, celebration) {
  const lang = store.settings.language;
  const use12h = store.settings.use12Hour;
  const layout = store.settings.layout || defaultWidgetLayout();
  const T = (key, vars) => catalogText(CATALOG, lang, key, vars);
  const sizes = catalogLayout(CATALOG, family, false);
  const model = {
    label: "", labelAccent: false, icon: "", subject: "", time: "", sub: "", timer: null,
    dots: [], cardHeader: T("later"), cardRows: [], cardEmpty: "", listHeader: "", list: [], listActive: -1,
    dayDate: targetDate, dayLessons: []
  };
  let lessons = state.lessons || [];
  let hero = null;
  let activeIndex = -1;
  let dayDate = targetDate;
  let dayIsToday = isViewingToday;

  if (isViewingToday && state.mode === "in_lesson" && state.lesson) {
    hero = state.lesson;
    model.label = T("now");
    model.labelAccent = true;
    model.timer = { target: state.targetTime, key: "leftTimer" };
  } else if (isViewingToday && state.mode === "break" && state.lesson) {
    hero = state.lesson;
    model.label = T("break");
    model.timer = { target: dateAtHHMM(now, hero.start), key: "inTimer" };
  } else if (isViewingToday && state.mode === "before_first" && state.lesson) {
    hero = state.lesson;
    model.label = T("next");
    model.timer = { target: state.targetTime, key: "inTimer" };
  } else if (!isViewingToday && state.mode === "preview" && lessons.length) {
    hero = lessons[0];
    model.label = catalogDayLabel(targetDate, now, lang).toLocaleUpperCase();
    model.sub = catalogDayLabel(targetDate, now, lang);
  } else if (state.vacation) {
    const vac = state.vacation;
    const progress = vacationProgress(vac, now);
    model.label = T("vacation");
    model.icon = vacationEmoji(vac);
    model.subject = vac.name || t(lang, "vacationDefault");
    model.time = `${formatDayMonth(vac.from, lang)} – ${formatDayMonth(vac.to, lang)}`;
    model.sub = T("daysLeft", { n: progress.left });
    const count = sizes.dots || 8;
    const filled = Math.min(count - 1, Math.round(progress.ratio * (count - 1)));
    model.dots = Array.from({ length: count }, (_, index) => (index < filled ? "done" : index === filled ? "active" : "todo"));
    const after = findNextSchoolDate(store, parseISODate(vac.to), false);
    lessons = after.resolved.lessons || [];
    dayDate = after.date;
    dayIsToday = false;
    activeIndex = -1;
    model.cardHeader = `${catalogDayLabel(dayDate, now, lang)}:`.toLocaleUpperCase();
    model.cardRows = lessons.slice(0, sizes.rows || 3);
  } else {
    // After the lessons, a day off or an empty day: the next school day leads.
    const from = isViewingToday ? now : targetDate;
    const nextInfo = findNextSchoolDate(store, from, false);
    if (nextInfo.resolved.lessons && nextInfo.resolved.lessons.length) {
      lessons = nextInfo.resolved.lessons;
      dayDate = nextInfo.date;
      dayIsToday = false;
      hero = lessons[0];
      model.label = T("next");
      model.sub = catalogDayLabel(dayDate, now, lang);
    } else {
      lessons = [];
      model.label = T("today");
      model.icon = "🌙";
      model.subject = state.mode === "after_lessons" ? T("endOfDay") : T("noLessons");
    }
  }

  if (hero) {
    activeIndex = Math.max(0, lessons.indexOf(hero));
    model.icon = subjectIcon(CATALOG, hero.subject);
    model.subject = hero.subject;
    model.time = catalogTimeRange(hero, use12h);
    model.heroColor = hero.color;
    model.dots = catalogDotStates(lessons, activeIndex, dayIsToday, now, sizes.dots || 8);
    model.cardRows = lessons.slice(activeIndex + 1, activeIndex + 1 + (sizes.rows || 3));
    if (!model.cardRows.length) model.cardEmpty = T("nothingLater");
  }
  if (celebration) {
    model.label = getCelebrationText(lang, celebration);
    model.labelAccent = true;
  }
  model.cardRows = model.cardRows.map(lesson => ({
    icon: subjectIcon(CATALOG, lesson.subject),
    title: lesson.subject,
    sub: catalogLessonDetail(lesson, layout, lang, use12h)
  }));
  model.dayDate = dayDate;
  model.dayLessons = lessons;
  model.listActive = activeIndex;
  model.listHeader = `${catalogDayLabel(dayDate, now, lang).toLocaleUpperCase()} · ${lessons.length}`;
  model.list = lessons.map((lesson, index) => {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    return {
      time: formatTimeDisplay(lesson.start, use12h),
      title: lesson.subject,
      detail: [
        layout.showRooms !== false && lesson.room ? catalogText(CATALOG, lang, "room", { r: lesson.room }) : "",
        layout.showTeachers === true && lesson.teacher ? lesson.teacher : ""
      ].filter(Boolean).join(" · "),
      color: lesson.color,
      state: index === activeIndex ? "active" : (dayIsToday && toMinutes(lesson.end) <= nowMin ? "done" : "todo")
    };
  });
  return model;
}

// The values of the stat tiles, worked out as on Android (tileValues in CatalogWidget.kt).
function catalogTileValues(store, now, model) {
  const lang = store.settings.language;
  const graded = (store.exams || []).filter(exam => String(exam.grade ?? "").trim() !== "" && Number.isFinite(Number(exam.grade)));
  const average = graded.length ? graded.reduce((sum, exam) => sum + Number(exam.grade), 0) / graded.length : null;
  const entries = Object.values(store.attendance || {});
  const present = entries.reduce((sum, item) => sum + (Number(item.present) || 0), 0);
  const absent = entries.reduce((sum, item) => sum + (Number(item.absent) || 0), 0);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const isToday = toISODate(model.dayDate) === toISODate(now);
  const lessonsLeft = isToday ? model.dayLessons.filter(lesson => toMinutes(lesson.end) > nowMin).length : model.dayLessons.length;
  return {
    tasks: String(getActiveTasks(store).length),
    exams: String(getExamSummary(store, now).upcoming.length),
    load: String(model.dayLessons.length),
    streak: String(getStreak(store, now)),
    lessons_left: String(lessonsLeft),
    gpa: average === null ? "—" : average.toFixed(1),
    attendance: present + absent ? `${Math.round((present / (present + absent)) * 100)}%` : "—",
    label: id => catalogText(CATALOG, lang, `tile_${id}`)
  };
}

function catalogBlockLines(store, now, model, debugState) {
  const lang = store.settings.language;
  const use12h = store.settings.use12Hour;
  const layout = store.settings.layout || defaultWidgetLayout();
  const T = (key, vars) => catalogText(CATALOG, lang, key, vars);
  const lines = [];
  const ids = [...(layout.leftBlocks || []), ...(layout.rightBlocks || [])].filter(id => id !== "timeline");
  for (const id of ids) {
    if (id === "tasks") {
      const tasks = getActiveTasks(store).slice(0, 2).map(task => task.title).filter(Boolean);
      if (tasks.length) lines.push(T("blockTasks", { v: tasks.join(", ") }));
    } else if (id === "exams") {
      const exam = getExamSummary(store, now).upcoming[0];
      if (exam) lines.push(T("blockExams", { v: `${formatDayMonth(exam.dateISO, lang)} ${exam.subject}` }));
    } else if (id === "next_day") {
      const next = findNextSchoolDate(store, model.dayDate, false);
      const first = next.resolved.lessons && next.resolved.lessons[0];
      if (first) {
        lines.push(T("blockNextDay", {
          v: `${I18N[lang].weekdaysShort[next.date.getDay()]} ${formatTimeDisplay(first.start, use12h)} · ${first.subject}`
        }));
      }
    } else if (id === "free_windows") {
      const resolved = getResolvedDaySchedule(store, model.dayDate);
      const free = computeFreeWindows(resolved.lessons, resolved.breaks)[0];
      if (free) lines.push(T("blockWindow", { v: `${formatTimeDisplay(free.start, use12h)}–${formatTimeDisplay(free.end, use12h)}` }));
    }
  }
  if (debugState === "weekend_recap" || (!debugState && shouldShowWeekendRecap(store, now))) {
    const stats = computeWeekStats(store, now);
    lines.unshift(T("blockWeek", {
      n: stats.weekNumber, l: stats.lessonsTotal, d: stats.doneThisWeek.length, g: stats.taskGoal
    }));
  }
  return [...new Set(lines)].slice(0, 2);
}

function catalogTimer(parent, res, timer, lang, size) {
  const template = catalogText(CATALOG, lang, timer.key, { t: "\u0000" });
  const [before, after] = template.split("\u0000");
  const row = parent.addStack();
  row.centerAlignContent();
  const color = res.palette.sub;
  if (before) catalogAddText(row, before, catalogFont(res, "sub", size), color);
  const date = row.addDate(timer.target);
  date.applyTimerStyle();
  date.font = catalogFont(res, "sub", size);
  date.textColor = catalogColorOf(color);
  date.lineLimit = 1;
  if (after) catalogAddText(row, after, catalogFont(res, "sub", size), color);
  return row;
}

function catalogIconTile(parent, res, emoji, size) {
  const tile = parent.addStack();
  tile.size = new Size(size, size);
  tile.backgroundImage = catalogImage(size, size, catalogCardOps(res, size, size, "icon"));
  tile.centerAlignContent();
  const glyph = tile.addText(emoji || "📘");
  glyph.font = Font.systemFont(size * 0.5);
  glyph.lineLimit = 1;
  return tile;
}

function catalogHero(parent, res, model, box, sizes, lang) {
  const p = res.palette;
  const hero = parent.addStack();
  hero.layoutVertically();
  hero.size = new Size(box.w, box.h);
  catalogAddText(hero, model.label, catalogFont(res, "label", sizes.label), model.labelAccent ? p.accent : p.label);
  hero.addSpacer(sizes.label * 0.6);
  const row = hero.addStack();
  row.centerAlignContent();
  catalogIconTile(row, res, model.icon, sizes.icon);
  row.addSpacer(7);
  catalogAddText(row, model.subject, catalogFont(res, "title", sizes.title), p.textPrimary, { lines: 2, scale: 0.65 });
  row.addSpacer();
  hero.addSpacer(sizes.label * 0.7);
  if (model.time) catalogAddText(hero, model.time, catalogFont(res, "time", sizes.time), p.time, { scale: 0.6 });
  if (model.timer && model.timer.target) catalogTimer(hero, res, model.timer, lang, sizes.sub);
  else if (model.sub) catalogAddText(hero, model.sub, catalogFont(res, "sub", sizes.sub), p.sub);
  hero.addSpacer();
  if (model.dots.length) {
    const ops = catalogDotsOps(res, model.dots, sizes.dot, sizes.dotGap);
    const dotsW = catalogDotsWidth(model.dots.length, sizes.dot, sizes.dotGap);
    const image = hero.addImage(catalogImage(dotsW, sizes.dot, ops));
    image.imageSize = new Size(dotsW, sizes.dot);
  }
  return hero;
}

function catalogCard(parent, res, model, box, sizes) {
  const p = res.palette;
  const card = parent.addStack();
  card.layoutVertically();
  card.size = new Size(box.w, box.h);
  card.backgroundImage = catalogImage(box.w, box.h, catalogCardOps(res, box.w, box.h, "inner"));
  const pad = sizes.innerPadding + (res.innerFrame.style === "pixel" ? res.innerFrame.width : 0);
  card.setPadding(pad, pad, pad, pad);
  catalogAddText(card, model.cardHeader, catalogFont(res, "label", sizes.label), p.cardLabel);
  if (!model.cardRows.length) {
    card.addSpacer(4);
    catalogAddText(card, model.cardEmpty || "—", catalogFont(res, "sub", sizes.rowSub), p.textSecondary, { lines: 2 });
  }
  model.cardRows.slice(0, catalogCardCapacity(sizes, box)).forEach(row => {
    card.addSpacer(4);
    const line = card.addStack();
    line.centerAlignContent();
    catalogAddText(line, `${row.icon} `, Font.systemFont(sizes.rowTitle), p.textPrimary);
    catalogAddText(line, row.title, catalogFont(res, "rowTitle", sizes.rowTitle), p.textPrimary);
    line.addSpacer();
    catalogAddText(card, row.sub, catalogFont(res, "sub", sizes.rowSub), p.textSecondary);
  });
  card.addSpacer();
  return card;
}

function catalogList(parent, res, model, box, sizes, capacity) {
  const p = res.palette;
  const card = parent.addStack();
  card.layoutVertically();
  card.size = new Size(box.w, box.h);
  card.backgroundImage = catalogImage(box.w, box.h, catalogCardOps(res, box.w, box.h, "inner"));
  const pad = sizes.innerPadding + (res.innerFrame.style === "pixel" ? res.innerFrame.width : 0);
  card.setPadding(pad, pad, pad, pad);
  catalogAddText(card, model.listHeader, catalogFont(res, "label", sizes.label), p.cardLabel);
  const rows = model.list;
  const start = Math.max(0, Math.min(rows.length - capacity, model.listActive - 1));
  rows.slice(start, start + capacity).forEach(row => {
    card.addSpacer(sizes.listRow * 0.45);
    const line = card.addStack();
    line.centerAlignContent();
    const active = row.state === "active";
    const color = row.state === "done" ? { c: p.textMuted.c, a: 0.8 } : p.textPrimary;
    catalogAddText(line, row.time, catalogFont(res, active ? "rowTitle" : "sub", sizes.listRow), active ? p.accent : p.textSecondary);
    line.addSpacer(6);
    const dot = line.addStack();
    dot.size = new Size(5, 5);
    dot.cornerRadius = 2.5;
    dot.backgroundColor = getLessonColor({ color: row.color }, { isLight: res.isLight });
    line.addSpacer(6);
    catalogAddText(line, row.title, catalogFont(res, active ? "rowTitle" : "sub", sizes.listRow), active ? p.textPrimary : color);
    line.addSpacer();
    if (row.detail) catalogAddText(line, row.detail, catalogFont(res, "sub", sizes.rowSub), p.textMuted);
  });
  card.addSpacer();
  return card;
}

function catalogTiles(parent, res, boxes, values, ids, sizes) {
  const p = res.palette;
  const row = parent.addStack();
  row.layoutHorizontally();
  boxes.forEach((box, index) => {
    if (index) row.addSpacer(boxes[index].x - (boxes[index - 1].x + boxes[index - 1].w));
    const id = ids[index];
    const tile = row.addStack();
    tile.layoutVertically();
    tile.size = new Size(box.w, box.h);
    tile.backgroundImage = catalogImage(box.w, box.h, catalogCardOps(res, box.w, box.h, "tile"));
    tile.centerAlignContent();
    const top = tile.addStack();
    top.addSpacer();
    catalogAddText(top, values[id] || "—", catalogFont(res, "tile", sizes.tileValue), p.textPrimary);
    top.addSpacer();
    const bottom = tile.addStack();
    bottom.addSpacer();
    catalogAddText(bottom, values.label(id), catalogFont(res, "sub", sizes.tileLabel), p.textMuted);
    bottom.addSpacer();
  });
  return row;
}

function renderCatalogWidget(family, store, now, targetDate, isViewingToday, state, C, bgImage, celebration, debugState) {
  const res = C.catalog;
  const lang = store.settings.language;
  const layout = store.settings.layout || defaultWidgetLayout();
  const sizes = catalogLayout(CATALOG, family, res.tweaks.compact);
  const size = getWidgetSize(family);
  const model = buildCatalogModel(store, now, targetDate, isViewingToday, state, family, celebration);
  const blockLines = family === "large" ? catalogBlockLines(store, now, model, debugState) : [];
  const tileIds = (layout.statTiles || ["tasks", "exams", "load"]).slice(0, 3);
  const parts = {
    header: family === "large",
    tiles: family === "large" && layout.showStatsRow !== false && tileIds.length === 3,
    blocks: family === "large" && blockLines.length > 0,
    footer: family === "large" && layout.showFooter !== false
  };
  const geo = catalogGeometry(sizes, family, size.width, size.height, parts);

  const w = new ListWidget();
  w.setPadding(0, 0, 0, 0);
  w.url = URLScheme.forRunningScript();
  w.backgroundImage = catalogSurfaceImage(res, family, bgImage);
  const p = res.palette;

  const root = w.addStack();
  root.layoutVertically();
  root.size = new Size(size.width, size.height);
  root.setPadding(sizes.padding, sizes.padding, sizes.padding, sizes.padding);

  if (geo.header) {
    const header = root.addStack();
    header.size = new Size(geo.header.w, geo.header.h);
    header.centerAlignContent();
    const title = header.addStack();
    bindAction(title, t(lang, "returnToToday"), "today");
    catalogAddText(title, store.profile.group || t(lang, "defaultPlannerTitle"), catalogFont(res, "title", sizes.header), p.textPrimary);
    header.addSpacer();
    catalogAddText(header, catalogDayLabel(targetDate, now, lang), catalogFont(res, "sub", sizes.rowSub), p.textSecondary);
    header.addSpacer(6);
    addNavButton(header, { cardAlt: catalogColorOf(p.iconTile), border: catalogColorOf(p.border), textSecondary: catalogColorOf(p.textSecondary) },
      "chevron.left", t(lang, "back"), "prev", 22, 20);
    header.addSpacer(3);
    addNavButton(header, { cardAlt: catalogColorOf(p.iconTile), border: catalogColorOf(p.border), textSecondary: catalogColorOf(isViewingToday ? p.textSecondary : p.accent) },
      ["circle.fill", "smallcircle.filled.circle"], t(lang, "returnToToday"), "today", 22, 20);
    header.addSpacer(3);
    addNavButton(header, { cardAlt: catalogColorOf(p.iconTile), border: catalogColorOf(p.border), textSecondary: catalogColorOf(p.textSecondary) },
      "chevron.right", t(lang, "next"), "next", 22, 20);
    root.addSpacer(geo.hero.y - (geo.header.y + geo.header.h));
  }

  const top = root.addStack();
  top.layoutHorizontally();
  catalogHero(top, res, model, geo.hero, sizes, lang);
  if (geo.card) {
    top.addSpacer(geo.card.x - (geo.hero.x + geo.hero.w));
    catalogCard(top, res, model, geo.card, sizes);
  }

  if (family === "large") {
    if (geo.list) {
      root.addSpacer(geo.list.y - (geo.hero.y + geo.hero.h));
      catalogList(root, res, model, geo.list, sizes, catalogListCapacity(sizes, geo.list));
    }
    let lastBottom = geo.list ? geo.list.y + geo.list.h : geo.hero.y + geo.hero.h;
    if (geo.blocks) {
      root.addSpacer(Math.max(0, geo.blocks.y - lastBottom));
      const card = root.addStack();
      card.layoutVertically();
      card.size = new Size(geo.blocks.w, geo.blocks.h);
      card.backgroundImage = catalogImage(geo.blocks.w, geo.blocks.h, catalogCardOps(res, geo.blocks.w, geo.blocks.h, "inner"));
      card.setPadding(sizes.innerPadding, sizes.innerPadding, sizes.innerPadding, sizes.innerPadding);
      blockLines.forEach(line => catalogAddText(card, line, catalogFont(res, "sub", sizes.rowSub), p.textSecondary));
      card.addSpacer();
      lastBottom = geo.blocks.y + geo.blocks.h;
    }
    if (geo.tiles.length) {
      root.addSpacer(Math.max(0, geo.tiles[0].y - lastBottom));
      catalogTiles(root, res, geo.tiles, catalogTileValues(store, now, model), tileIds, sizes);
      lastBottom = geo.tiles[0].y + geo.tiles[0].h;
    }
    if (geo.footer) {
      root.addSpacer(Math.max(0, geo.footer.y - lastBottom));
      const footer = root.addStack();
      footer.size = new Size(geo.footer.w, geo.footer.h);
      footer.addSpacer();
      const parts = [catalogText(CATALOG, lang, "footer", { date: formatDayMonth(toISODate(model.dayDate), lang), n: model.dayLessons.length })];
      if (store.settings.showBattery !== false && Device.batteryLevel() >= 0) {
        parts.push(catalogText(CATALOG, lang, "battery", { n: Math.round(Device.batteryLevel() * 100) }));
      }
      const tasks = getActiveTasks(store).length;
      if (tasks) parts.push(`✓ ${tasks}`);
      catalogAddText(footer, parts.join("  ·  "), catalogFont(res, "sub", sizes.footer), p.textMuted);
    }
  }
  root.addSpacer();
  return w;
}


// The menu line of the current look: a car style names the car.
function styleLabel(lang, settings) {
  const res = resolveCatalogTheme(CATALOG, settings.theme, settings.styleTweaks);
  if (res && res.bgPreset) return `🏎 ${res.bgPreset.name}`;
  return themeLabel(lang, settings.theme);
}

function themeLabel(lang, id) {
  if (isCatalogTheme(CATALOG, id)) {
    const theme = CATALOG.themes.find(item => item.id === id);
    return `${theme.emoji || ""} ${catalogThemeName(CATALOG, id, lang)}`.trim();
  }
  return t(lang, "themes")[id] || id;
}

function styleTweaksSummary(lang, raw, themeId = "") {
  const tw = sanitizeStyleTweaks(raw, CATALOG);
  const T = key => catalogText(CATALOG, lang, key);
  const res = resolveCatalogTheme(CATALOG, themeId, tw);
  const car = Boolean(res && res.bgPreset);
  return [
    car ? `${T("tw_dim")}: ${T(`dim_${tw.bgDim}`)}` : "",
    tw.accent === "theme" ? T(car ? "tw_accent_car" : "tw_accent_theme") : T(`accent_${tw.accent}`),
    T(`layout_${tw.layout}`),
    T(`glass_${tw.glass}`),
    T(`frame_${tw.frame}`),
    tw.compact ? T("tw_compact") : ""
  ].filter(Boolean).join(" · ");
}

// The tweaks on top of a catalog style. One sheet per choice, saved at once.
async function editStyleTweaks(store, lang) {
  const T = key => catalogText(CATALOG, lang, key);
  const tw = sanitizeStyleTweaks(store.settings.styleTweaks, CATALOG);
  const res = resolveCatalogTheme(CATALOG, store.settings.theme, tw);
  const car = Boolean(res && res.bgPreset);
  const accentTheme = car ? "tw_accent_car" : "tw_accent_theme";
  const menu = new Alert();
  menu.title = T("tweaks");
  // The car lines come first and are numbered after the usual five.
  const extra = car ? ["car", "dim"] : [];
  extra.forEach(id => menu.addAction(id === "car"
    ? `${T("tw_car")}: ${res.bgPreset.name}`
    : `${T("tw_dim")}: ${T(`dim_${tw.bgDim}`)}`));
  menu.addAction(`${T("tw_accent")}: ${tw.accent === "theme" ? T(accentTheme) : T(`accent_${tw.accent}`)}`);
  menu.addAction(`${T("tw_glass")}: ${T(`glass_${tw.glass}`)}`);
  menu.addAction(`${T("tw_frame")}: ${T(`frame_${tw.frame}`)}`);
  menu.addAction(`${T("tw_compact")}: ${T(tw.compact ? "on" : "off")}`);
  menu.addAction(`${T("tw_texture")}: ${T(tw.texture ? "on" : "off")}`);
  menu.addAction(`${T("tw_layout")}: ${T(`layout_${tw.layout}`)}`);
  menu.addCancelAction(t(lang, "cancel"));
  const picked = await menu.presentSheet();
  if (picked < 0) return;
  const choice = picked - extra.length;
  const pick = async (title, values, label) => {
    const sheet = new Alert();
    sheet.title = title;
    values.forEach(value => sheet.addAction(label(value)));
    sheet.addCancelAction(t(lang, "cancel"));
    const index = await sheet.presentSheet();
    return index >= 0 ? values[index] : null;
  };
  if (choice < 0 && extra[picked] === "car") {
    const presets = catalogBgPresets(CATALOG);
    const value = await pick(T("tw_car"), presets.map(preset => preset.id),
      id => { const preset = presets.find(item => item.id === id); return `${preset.emoji} ${preset.name}`.trim(); });
    if (value) tw.bgPreset = value;
  } else if (choice < 0) {
    const value = await pick(T("tw_dim"), ["low", "medium", "high"], id => T(`dim_${id}`));
    if (value) tw.bgDim = value;
  } else if (choice === 0) {
    const value = await pick(T("tw_accent"), ["theme", ...Object.keys(CATALOG.tweaks.accents)],
      id => (id === "theme" ? T(accentTheme) : T(`accent_${id}`)));
    if (value) tw.accent = value;
  } else if (choice === 1) {
    const value = await pick(T("tw_glass"), ["soft", "normal", "strong"], id => T(`glass_${id}`));
    if (value) tw.glass = value;
  } else if (choice === 2) {
    const value = await pick(T("tw_frame"), ["theme", "hairline", "none"], id => T(`frame_${id}`));
    if (value) tw.frame = value;
  } else if (choice === 3) {
    tw.compact = !tw.compact;
  } else if (choice === 4) {
    tw.texture = !tw.texture;
  } else {
    const value = await pick(T("tw_layout"), ["card", "full"], id => T(`layout_${id}`));
    if (value) tw.layout = value;
  }
  store.settings.styleTweaks = tw;
  markLocalStyleEdit(store);
  saveStore(store);
  // A new car is downloaded now, while the app is open, so the widget has it offline.
  await ensureBgPreset(store.settings);
}

function renderWidget(store, now, familyOverride = null) {
  const family = familyOverride || (config.runsInWidget ? config.widgetFamily : store.settings.previewFamily) || "large";
  const debugState = store.settings.debugState || "";
  let renderStore = store;
  if (debugState === "exam_tomorrow") {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    renderStore = {
      ...store,
      exams: [...(store.exams || []), {
        id: "debug_exam_tomorrow",
        subject: "Test exam",
        dateISO: toISODate(tomorrow),
        topic: "Admin simulation",
        grade: ""
      }]
    };
  }
  let renderNow = now;
  let targetDate = getDateByNavigationOffset(store, now, store.calendar.offset);
  if (["in_lesson", "big_break", "exam_tomorrow"].includes(debugState)) {
    const toHHMM = minutes => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    const activeDay = (store.schedule.activeDays || []).find(day => day >= 1 && day <= 5) || 1;
    const offset = (activeDay - now.getDay() + 7) % 7;
    const simulatedDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const slots = store.schedule.slots || [];
    const breakSlot = (store.schedule.breaks || []).find(item => item.start && item.end);
    let simulatedTime = "08:45";
    if (debugState === "in_lesson" && slots[0]) {
      const start = toMinutes(slots[0].start);
      const end = toMinutes(slots[0].end);
      simulatedTime = toHHMM(Math.floor((start + end) / 2));
    } else if (debugState === "big_break") {
      if (breakSlot) simulatedTime = toHHMM(Math.floor((toMinutes(breakSlot.start) + toMinutes(breakSlot.end)) / 2));
      else if (slots[0] && slots[1]) simulatedTime = toHHMM(Math.floor((toMinutes(slots[0].end) + toMinutes(slots[1].start)) / 2));
    }
    const [hour, minute] = simulatedTime.split(":").map(Number);
    renderNow = new Date(simulatedDate.getFullYear(), simulatedDate.getMonth(), simulatedDate.getDate(), hour, minute);
    targetDate = getDateByNavigationOffset(store, renderNow, store.calendar.offset);
  }
  const isViewingToday = toISODate(targetDate) === toISODate(renderNow) && store.calendar.offset === 0;
  const state = evaluateScheduleState(store, renderNow, targetDate, isViewingToday);
  const isNight = shouldUseNightMode(store, renderNow, state, isViewingToday);
  const C = getTheme(store.settings);
  const bgImage = loadCustomBgImage(store.settings);
  const celebration = getCelebration(renderStore, renderNow);

  let widget;
  if (String(family).startsWith("accessory")) {
    widget = renderLockScreenWidget(renderStore, renderNow, state, isNight, family, C);
  } else if (C.catalog && C.catalog.tweaks.layout !== "full" && ["small", "medium", "large", "extraLarge"].includes(family)) {
    // Catalog styles keep their own layout; the week recap is a line of the large size.
    widget = renderCatalogWidget(family === "extraLarge" ? "large" : family, renderStore, renderNow, targetDate,
      isViewingToday, state, C, bgImage, celebration, debugState);
  } else if (!celebration && (debugState === "weekend_recap" || (!debugState && shouldShowWeekendRecap(store, renderNow)))) {
    if (family === "small") {
      widget = renderWeekendRecapSmall(store, renderNow, C, bgImage);
    } else if (family === "medium") {
      widget = renderWeekendRecapMedium(store, renderNow, C, bgImage);
    } else {
      widget = renderWeekendRecapLarge(store, renderNow, C, bgImage);
    }
  } else if (family === "small") {
    widget = renderSmallWidget(renderStore, renderNow, targetDate, isViewingToday, state, isNight, C, bgImage, celebration);
  } else if (family === "medium") {
    widget = renderMediumWidget(renderStore, renderNow, targetDate, isViewingToday, state, isNight, C, bgImage, celebration);
  } else {
    widget = renderLargeWidget(renderStore, renderNow, targetDate, isViewingToday, state, isNight, C, bgImage, celebration);
  }

  widget.refreshAfterDate = computeNextRefreshDate(store, renderNow, state, isNight);
  return widget;
}

// ============================================================================
// 13. SETUP WIZARD (7-Stage Interactive Onboarding)
// ============================================================================

async function promptTextInput(title, message, placeholder, initialValue, lang) {
  const al = new Alert();
  al.title = title;
  if (message) al.message = message;
  al.addTextField(placeholder || "", initialValue || "");
  al.addAction(t(lang, "save"));
  al.addCancelAction(t(lang, "cancel"));
  const res = await al.presentAlert();
  if (res === 0) return al.textFieldValue(0).trim();
  return null;
}

async function editSubjectModal(store, existingSubj, lang) {
  const draft = existingSubj
    ? { ...existingSubj }
    : { id: "subj_" + Date.now(), name: "", teacher: "", color: SUBJECT_COLOR_PRESETS[store.schedule.subjects.length % SUBJECT_COLOR_PRESETS.length].hex, note: "", url: "" };

  const table = new UITable();
  table.showSeparators = true;
  let saved = false;

  function render() {
    table.removeAllRows();
    const hdr = new UITableRow();
    hdr.isHeader = true;
    hdr.height = 46;
    hdr.addText(existingSubj ? t(lang, "edit") : t(lang, "wizAddSubject"));
    table.addRow(hdr);

    const rows = [
      {
        title: t(lang, "wizSubjName"),
        sub: draft.name || "—",
        onTap: async () => {
          const val = await promptTextInput(t(lang, "wizSubjName"), "", "", draft.name, lang);
          if (val !== null) { draft.name = val; render(); table.reload(); }
        }
      },
      {
        title: t(lang, "wizSubjTeacher"),
        sub: draft.teacher || "—",
        onTap: async () => {
          const val = await promptTextInput(t(lang, "wizSubjTeacher"), "", "", draft.teacher, lang);
          if (val !== null) { draft.teacher = val; render(); table.reload(); }
        }
      },
      {
        title: t(lang, "wizSubjNote"),
        sub: draft.note || "—",
        onTap: async () => {
          const val = await promptTextInput(t(lang, "wizSubjNote"), "", "", draft.note, lang);
          if (val !== null) { draft.note = val; render(); table.reload(); }
        }
      },
      {
        title: t(lang, "wizSubjUrl"),
        sub: draft.url || "—",
        onTap: async () => {
          const val = await promptTextInput(t(lang, "wizSubjUrl"), "", "https://...", draft.url, lang);
          if (val !== null) { draft.url = val.trim(); render(); table.reload(); }
        }
      },
      {
        title: t(lang, "wizSubjColor"),
        sub: draft.color,
        onTap: async () => {
          const al = new Alert();
          al.title = t(lang, "wizSubjColor");
          SUBJECT_COLOR_PRESETS.forEach(p => al.addAction(`${t(lang, "colors")[p.key]} (${p.hex})`));
          al.addCancelAction(t(lang, "cancel"));
          const idx = await al.presentSheet();
          if (idx >= 0) {
            draft.color = SUBJECT_COLOR_PRESETS[idx].hex;
            render();
            table.reload();
          }
        }
      }
    ];

    for (const rDef of rows) {
      const r = new UITableRow();
      r.height = 48;
      r.dismissOnSelect = false;
      const cell = r.addText(rDef.title, rDef.sub);
      cell.titleFont = Font.semiboldSystemFont(14);
      cell.subtitleFont = Font.regularSystemFont(12);
      cell.subtitleColor = Color.gray();
      r.onSelect = rDef.onTap;
      table.addRow(r);
    }

    const saveRow = new UITableRow();
    saveRow.height = 48;
    saveRow.dismissOnSelect = true;
    const sc = saveRow.addText(t(lang, "save"));
    sc.titleFont = Font.boldSystemFont(15);
    sc.titleColor = new Color("#30D158");
    saveRow.onSelect = () => { saved = true; };
    table.addRow(saveRow);
  }

  render();
  await table.present(false);

  if (saved) {
    if (!draft.name.trim()) {
      const err = new Alert();
      err.title = t(lang, "wizSubjRequired");
      err.addAction(t(lang, "ok"));
      await err.presentAlert();
      return false;
    }
    if (existingSubj) {
      Object.assign(existingSubj, draft);
    } else {
      store.schedule.subjects.push(draft);
    }
    saveStore(store);
    return true;
  }
  return false;
}

async function editDayTimetableModal(store, dow, lang) {
  const dayKey = String(dow);
  if (!Array.isArray(store.schedule.timetable[dayKey])) {
    store.schedule.timetable[dayKey] = [];
  }
  const table = new UITable();
  table.showSeparators = true;

  function render() {
    table.removeAllRows();
    const hdr = new UITableRow();
    hdr.isHeader = true;
    hdr.height = 46;
    hdr.addText(I18N[lang].weekdaysFull[dow], t(lang, "wizTimetableSub"));
    table.addRow(hdr);

    store.schedule.slots.forEach((slotDef, idx) => {
      const assignedId = store.schedule.timetable[dayKey][idx] || null;
      const subj = getSubjectById(store, assignedId);
      const r = new UITableRow();
      r.height = 48;
      r.dismissOnSelect = false;
      const c = r.addText(
        `#${slotDef.slot} (${slotDef.start}–${slotDef.end})`,
        subj ? `${subj.name}${subj.teacher ? ` · ${subj.teacher}` : ""}` : t(lang, "wizEmptySlot")
      );
      c.titleFont = Font.semiboldSystemFont(13.5);
      c.subtitleFont = Font.regularSystemFont(12);
      c.subtitleColor = subj ? new Color("#0A84FF") : Color.gray();

      r.onSelect = async () => {
        const al = new Alert();
        al.title = `#${slotDef.slot} · ${I18N[lang].weekdaysFull[dow]}`;
        al.addAction(t(lang, "wizEmptySlot"));
        store.schedule.subjects.forEach(s => al.addAction(s.name));
        al.addCancelAction(t(lang, "cancel"));
        const choice = await al.presentSheet();
        if (choice === 0) {
          store.schedule.timetable[dayKey][idx] = null;
          saveStore(store);
          render();
          table.reload();
        } else if (choice > 0) {
          store.schedule.timetable[dayKey][idx] = store.schedule.subjects[choice - 1].id;
          saveStore(store);
          render();
          table.reload();
        }
      };
      table.addRow(r);
    });

    const activeSorted = [...store.schedule.activeDays].sort((a, b) => a - b);
    const pos = activeSorted.indexOf(dow);
    if (pos > 0) {
      const prevDow = activeSorted[pos - 1];
      const copyRow = new UITableRow();
      copyRow.height = 44;
      copyRow.dismissOnSelect = false;
      const copyCell = copyRow.addText(`${t(lang, "wizCopyPrevDay")} (${I18N[lang].weekdaysFull[prevDow]})`);
      copyCell.titleFont = Font.semiboldSystemFont(13.5);
      copyCell.titleColor = new Color("#0A84FF");
      copyRow.onSelect = () => {
        store.schedule.timetable[dayKey] = [...(store.schedule.timetable[String(prevDow)] || [])];
        saveStore(store);
        render();
        table.reload();
      };
      table.addRow(copyRow);
    }

    const clearRow = new UITableRow();
    clearRow.height = 42;
    clearRow.dismissOnSelect = false;
    const clc = clearRow.addText(t(lang, "wizClearDay"));
    clc.titleFont = Font.regularSystemFont(13.5);
    clc.titleColor = new Color("#FF453A");
    clearRow.onSelect = () => {
      store.schedule.timetable[dayKey] = [];
      saveStore(store);
      render();
      table.reload();
    };
    table.addRow(clearRow);

    const doneRow = new UITableRow();
    doneRow.height = 48;
    doneRow.dismissOnSelect = true;
    const dc = doneRow.addText(t(lang, "done"));
    dc.titleFont = Font.boldSystemFont(15);
    dc.titleColor = new Color("#30D158");
    table.addRow(doneRow);
  }

  render();
  await table.present(false);
}

async function runSetupWizard(store) {
  let step = 1;
  const TOTAL_STEPS = 7;
  let completed = false;

  const table = new UITable();
  table.showSeparators = true;

  function addNavFooter(canGoBack, nextLabel, allowSkip = false) {
    const nextRow = new UITableRow();
    nextRow.height = 50;
    nextRow.dismissOnSelect = step === TOTAL_STEPS;
    const nc = nextRow.addText(nextLabel);
    nc.titleFont = Font.boldSystemFont(15.5);
    nc.titleColor = new Color("#30D158");
    nextRow.onSelect = async () => {
      if (step === 3 && store.schedule.activeDays.length === 0) {
        const err = new Alert();
        err.title = t(store.settings.language, "wizDaysError");
        err.addAction(t(store.settings.language, "ok"));
        await err.presentAlert();
        return;
      }
      if (step < TOTAL_STEPS) {
        step++;
        saveStore(store);
        renderStep();
        table.reload();
      } else {
        store.isConfigured = true;
        saveStore(store);
        completed = true;
      }
    };
    table.addRow(nextRow);

    if (allowSkip && step < TOTAL_STEPS) {
      const skipRow = new UITableRow();
      skipRow.height = 40;
      skipRow.dismissOnSelect = false;
      const sc = skipRow.addText(t(store.settings.language, "skip"));
      sc.titleFont = Font.regularSystemFont(13.5);
      sc.titleColor = Color.gray();
      skipRow.onSelect = () => {
        step++;
        renderStep();
        table.reload();
      };
      table.addRow(skipRow);
    }

    if (canGoBack) {
      const backRow = new UITableRow();
      backRow.height = 42;
      backRow.dismissOnSelect = false;
      const bc = backRow.addText(`← ${t(store.settings.language, "back")}`);
      bc.titleFont = Font.mediumSystemFont(14);
      bc.titleColor = new Color("#0A84FF");
      backRow.onSelect = () => {
        step--;
        renderStep();
        table.reload();
      };
      table.addRow(backRow);
    }
  }

  function renderStep() {
    table.removeAllRows();
    const lang = store.settings.language;

    if (step === 1) {
      const h = new UITableRow();
      h.isHeader = true;
      h.height = 68;
      h.addText(t(lang, "wizWelcomeTitle"), t(lang, "wizWelcomeDesc"));
      table.addRow(h);

      const subH = new UITableRow();
      subH.height = 34;
      subH.backgroundColor = new Color("#1C1C1E");
      const shc = subH.addText(`  ${t(lang, "wizChooseLang").toUpperCase()}`);
      shc.titleFont = Font.boldSystemFont(11);
      shc.titleColor = Color.gray();
      table.addRow(subH);

      for (const code of ["uk", "ru", "en", "es"]) {
        const r = new UITableRow();
        r.height = 48;
        r.dismissOnSelect = false;
        const selected = lang === code;
        const c = r.addText(`${selected ? "● " : "○ "}${I18N[code].langName}`);
        c.titleFont = selected ? Font.boldSystemFont(15) : Font.regularSystemFont(15);
        c.titleColor = selected ? new Color("#0A84FF") : Color.white();
        r.onSelect = () => {
          store.settings.language = code;
          saveStore(store);
          renderStep();
          table.reload();
        };
        table.addRow(r);
      }

      addNavFooter(false, t(lang, "wizStartBtn"), false);
      return;
    }

    if (step === 2) {
      const h = new UITableRow();
      h.isHeader = true;
      h.height = 54;
      h.addText(`${t(lang, "wizStepOf", 2, TOTAL_STEPS)} · ${t(lang, "wizStudyTitle")}`, t(lang, "wizStudySub"));
      table.addRow(h);

      const fields = [
        {
          label: t(lang, "wizInstitution"),
          val: store.profile.institution || "—",
          tap: async () => {
            const v = await promptTextInput(t(lang, "wizInstitution"), "", t(lang, "wizInstitutionPh"), store.profile.institution, lang);
            if (v !== null) { store.profile.institution = v; renderStep(); table.reload(); }
          }
        },
        {
          label: t(lang, "wizCourse"),
          val: store.profile.course || "—",
          tap: async () => {
            const v = await promptTextInput(t(lang, "wizCourse"), "", t(lang, "wizCoursePh"), store.profile.course, lang);
            if (v !== null) { store.profile.course = v; renderStep(); table.reload(); }
          }
        },
        {
          label: t(lang, "wizGroup"),
          val: store.profile.group || "—",
          tap: async () => {
            const v = await promptTextInput(t(lang, "wizGroup"), "", t(lang, "wizGroupPh"), store.profile.group, lang);
            if (v !== null) { store.profile.group = v; renderStep(); table.reload(); }
          }
        },
        {
          label: t(lang, "wizDefaultRoom"),
          val: store.profile.defaultRoom || "—",
          tap: async () => {
            const v = await promptTextInput(t(lang, "wizDefaultRoom"), "", t(lang, "wizDefaultRoomPh"), store.profile.defaultRoom, lang);
            if (v !== null) { store.profile.defaultRoom = v; renderStep(); table.reload(); }
          }
        },
        {
          label: t(lang, "profileName"),
          val: store.profile.name || "—",
          tap: async () => {
            const v = await promptTextInput(t(lang, "profileName"), "", t(lang, "profileNamePh"), store.profile.name || "", lang);
            if (v !== null) { store.profile.name = v.replace(/\s+/g, " ").trim().slice(0, 80); renderStep(); table.reload(); }
          }
        },
        {
          label: t(lang, "birthdayTitle"),
          val: store.profile.birthday || "—",
          tap: async () => {
            const v = await promptTextInput(t(lang, "birthdayTitle"), t(lang, "birthdayHint"), t(lang, "birthdayPh"), store.profile.birthday || "", lang);
            if (v !== null) { store.profile.birthday = normalizeBirthdayInput(v); renderStep(); table.reload(); }
          }
        },
        {
          label: t(lang, "wizSlotsCount"),
          val: `${store.schedule.slots.length}`,
          tap: async () => {
            const al = new Alert();
            al.title = t(lang, "wizSlotsCount");
            for (let n = 1; n <= 10; n++) al.addAction(`${n}`);
            al.addCancelAction(t(lang, "cancel"));
            const idx = await al.presentSheet();
            if (idx >= 0) {
              const count = idx + 1;
              while (store.schedule.slots.length < count) {
                const prev = store.schedule.slots[store.schedule.slots.length - 1];
                store.schedule.slots.push({
                  slot: store.schedule.slots.length + 1,
                  start: prev ? prev.end : "08:30",
                  end: prev ? prev.end : "09:15"
                });
              }
              if (store.schedule.slots.length > count) {
                store.schedule.slots = store.schedule.slots.slice(0, count);
              }
              renderStep();
              table.reload();
            }
          }
        }
      ];

      for (const f of fields) {
        const r = new UITableRow();
        r.height = 48;
        r.dismissOnSelect = false;
        const c = r.addText(f.label, f.val);
        c.titleFont = Font.semiboldSystemFont(14);
        c.subtitleFont = Font.regularSystemFont(12);
        c.subtitleColor = new Color("#0A84FF");
        r.onSelect = f.tap;
        table.addRow(r);
      }

      addNavFooter(true, t(lang, "next"), true);
      return;
    }

    if (step === 3) {
      const h = new UITableRow();
      h.isHeader = true;
      h.height = 54;
      h.addText(`${t(lang, "wizStepOf", 3, TOTAL_STEPS)} · ${t(lang, "wizDaysTitle")}`, t(lang, "wizDaysSub"));
      table.addRow(h);

      const dayOrder = [1, 2, 3, 4, 5, 6, 0];
      for (const dow of dayOrder) {
        const isActive = store.schedule.activeDays.includes(dow);
        const r = new UITableRow();
        r.height = 46;
        r.dismissOnSelect = false;
        const c = r.addText(`${isActive ? "✓ " : "○ "}${I18N[lang].weekdaysFull[dow]}`);
        c.titleFont = isActive ? Font.boldSystemFont(14.5) : Font.regularSystemFont(14.5);
        c.titleColor = isActive ? new Color("#30D158") : Color.gray();
        r.onSelect = () => {
          if (isActive) {
            store.schedule.activeDays = store.schedule.activeDays.filter(d => d !== dow);
          } else {
            store.schedule.activeDays = [...store.schedule.activeDays, dow].sort((a, b) => a - b);
          }
          renderStep();
          table.reload();
        };
        table.addRow(r);
      }

      addNavFooter(true, t(lang, "next"), false);
      return;
    }

    if (step === 4) {
      const h = new UITableRow();
      h.isHeader = true;
      h.height = 54;
      h.addText(`${t(lang, "wizStepOf", 4, TOTAL_STEPS)} · ${t(lang, "wizTimesTitle")}`, t(lang, "wizTimesSub"));
      table.addRow(h);

      const autoRow = new UITableRow();
      autoRow.height = 48;
      autoRow.dismissOnSelect = false;
      const ac = autoRow.addText(t(lang, "wizAutoGenTimes"), t(lang, "wizAutoGenDesc"));
      ac.titleFont = Font.boldSystemFont(14);
      ac.titleColor = new Color("#0A84FF");
      ac.subtitleFont = Font.regularSystemFont(11.5);
      ac.subtitleColor = Color.gray();
      autoRow.onSelect = async () => {
        const al = new Alert();
        al.title = t(lang, "wizAutoGenTimes");
        al.addTextField(t(lang, "wizFirstStart"), store.schedule.slots[0]?.start || "08:30");
        al.addTextField(t(lang, "wizLessonDur"), "45");
        al.addTextField(t(lang, "wizDefaultGap"), "10");
        al.addAction(t(lang, "save"));
        al.addCancelAction(t(lang, "cancel"));
        if ((await al.presentAlert()) === 0) {
          const startStr = al.textFieldValue(0).trim();
          const dur = parseInt(al.textFieldValue(1), 10) || 45;
          const gap = parseInt(al.textFieldValue(2), 10) || 0;
          if (!isValidHHMM(startStr)) {
            const err = new Alert();
            err.title = t(lang, "invalidTime");
            err.addAction(t(lang, "ok"));
            await err.presentAlert();
            return;
          }
          const { h: sh, m: sm } = parseHHMM(startStr, 8, 30);
          let cursorMins = sh * 60 + sm;
          store.schedule.slots.forEach(s => {
            const endMins = cursorMins + dur;
            s.start = `${String(Math.floor(cursorMins / 60) % 24).padStart(2, "0")}:${String(cursorMins % 60).padStart(2, "0")}`;
            s.end = `${String(Math.floor(endMins / 60) % 24).padStart(2, "0")}:${String(endMins % 60).padStart(2, "0")}`;
            const brk = store.schedule.breaks.find(b => b.afterSlot === s.slot);
            if (brk) {
              const bStart = parseHHMM(brk.start, 0, 0);
              const bEnd = parseHHMM(brk.end, 0, 0);
              const bDur = Math.max(5, (bEnd.h * 60 + bEnd.m) - (bStart.h * 60 + bStart.m));
              brk.start = s.end;
              const newBEnd = endMins + bDur;
              brk.end = `${String(Math.floor(newBEnd / 60) % 24).padStart(2, "0")}:${String(newBEnd % 60).padStart(2, "0")}`;
              cursorMins = newBEnd;
            } else {
              cursorMins = endMins + gap;
            }
          });
          renderStep();
          table.reload();
        }
      };
      table.addRow(autoRow);

      store.schedule.slots.forEach(slotDef => {
        const r = new UITableRow();
        r.height = 44;
        r.dismissOnSelect = false;
        const c = r.addText(`${t(lang, "wizEditSlotTime", slotDef.slot)}`, `${slotDef.start} – ${slotDef.end}`);
        c.titleFont = Font.semiboldSystemFont(13.5);
        c.subtitleFont = Font.mediumSystemFont(12);
        c.subtitleColor = new Color("#30D158");
        r.onSelect = async () => {
          const al = new Alert();
          al.title = t(lang, "wizEditSlotTime", slotDef.slot);
          al.addTextField(t(lang, "wizStartTime"), slotDef.start);
          al.addTextField(t(lang, "wizEndTime"), slotDef.end);
          al.addAction(t(lang, "save"));
          al.addCancelAction(t(lang, "cancel"));
          if ((await al.presentAlert()) === 0) {
            const s1 = al.textFieldValue(0).trim();
            const s2 = al.textFieldValue(1).trim();
            if (!isValidHHMM(s1) || !isValidHHMM(s2)) {
              const err = new Alert();
              err.title = t(lang, "invalidTime");
              err.addAction(t(lang, "ok"));
              await err.presentAlert();
              return;
            }
            slotDef.start = normalizeHHMM(s1);
            slotDef.end = normalizeHHMM(s2);
            renderStep();
            table.reload();
          }
        };
        table.addRow(r);
      });

      store.schedule.breaks.forEach(brk => {
        const br = new UITableRow();
        br.height = 44;
        br.dismissOnSelect = false;
        const bc = br.addText(
          `${t(lang, "breakTitle")} (${t(lang, "wizBreakAfter", brk.afterSlot)})`,
          `${brk.start} – ${brk.end}${brk.label ? ` · ${brk.label}` : ""}`
        );
        bc.titleFont = Font.semiboldSystemFont(13);
        bc.titleColor = new Color("#FF9F0A");
        bc.subtitleFont = Font.regularSystemFont(11.5);
        bc.subtitleColor = Color.gray();
        br.onSelect = async () => {
          const al = new Alert();
          al.title = t(lang, "breakTitle");
          al.addTextField(t(lang, "wizStartTime"), brk.start);
          al.addTextField(t(lang, "wizEndTime"), brk.end);
          al.addTextField(t(lang, "wizBreakName"), brk.label || "");
          al.addAction(t(lang, "save"));
          al.addDestructiveAction(t(lang, "wizRemoveBreak"));
          al.addCancelAction(t(lang, "cancel"));
          const res = await al.presentAlert();
          if (res === 0) {
            const b1 = al.textFieldValue(0).trim();
            const b2 = al.textFieldValue(1).trim();
            if (isValidHHMM(b1) && isValidHHMM(b2)) {
              brk.start = normalizeHHMM(b1);
              brk.end = normalizeHHMM(b2);
              brk.label = al.textFieldValue(2).trim();
            }
            renderStep();
            table.reload();
          } else if (res === 1) {
            store.schedule.breaks = store.schedule.breaks.filter(x => x.id !== brk.id);
            renderStep();
            table.reload();
          }
        };
        table.addRow(br);
      });

      const addBrkRow = new UITableRow();
      addBrkRow.height = 42;
      addBrkRow.dismissOnSelect = false;
      const abc = addBrkRow.addText(`+ ${t(lang, "wizAddBreak")}`);
      abc.titleFont = Font.semiboldSystemFont(13.5);
      abc.titleColor = new Color("#FF9F0A");
      addBrkRow.onSelect = async () => {
        const slotPick = new Alert();
        slotPick.title = t(lang, "wizAddBreak");
        store.schedule.slots.forEach(s => slotPick.addAction(t(lang, "wizBreakAfter", s.slot)));
        slotPick.addCancelAction(t(lang, "cancel"));
        const idx = await slotPick.presentSheet();
        if (idx >= 0) {
          const targetSlot = store.schedule.slots[idx];
          store.schedule.breaks.push({
            id: "brk_" + Date.now(),
            afterSlot: targetSlot.slot,
            start: targetSlot.end,
            end: targetSlot.end,
            label: ""
          });
          renderStep();
          table.reload();
        }
      };
      table.addRow(addBrkRow);

      addNavFooter(true, t(lang, "next"), false);
      return;
    }

    if (step === 5) {
      const h = new UITableRow();
      h.isHeader = true;
      h.height = 54;
      h.addText(`${t(lang, "wizStepOf", 5, TOTAL_STEPS)} · ${t(lang, "wizSubjectsTitle")}`, t(lang, "wizSubjectsSub"));
      table.addRow(h);

      const addRow = new UITableRow();
      addRow.height = 46;
      addRow.dismissOnSelect = false;
      const ac = addRow.addText(`+ ${t(lang, "wizAddSubject")}`);
      ac.titleFont = Font.boldSystemFont(14);
      ac.titleColor = new Color("#0A84FF");
      addRow.onSelect = async () => {
        if (await editSubjectModal(store, null, lang)) {
          renderStep();
          table.reload();
        }
      };
      table.addRow(addRow);

      store.schedule.subjects.forEach(subj => {
        const r = new UITableRow();
        r.height = 46;
        r.dismissOnSelect = false;
        const c = r.addText(subj.name, subj.teacher || subj.color);
        c.titleFont = Font.semiboldSystemFont(14);
        c.titleColor = new Color(subj.color);
        c.subtitleFont = Font.regularSystemFont(11.5);
        c.subtitleColor = Color.gray();
        r.onSelect = async () => {
          const al = new Alert();
          al.title = subj.name;
          al.addAction(t(lang, "edit"));
          al.addDestructiveAction(t(lang, "delete"));
          al.addCancelAction(t(lang, "cancel"));
          const res = await al.presentSheet();
          if (res === 0) {
            if (await editSubjectModal(store, subj, lang)) { renderStep(); table.reload(); }
          } else if (res === 1) {
            store.schedule.subjects = store.schedule.subjects.filter(x => x.id !== subj.id);
            renderStep();
            table.reload();
          }
        };
        table.addRow(r);
      });

      addNavFooter(true, t(lang, "next"), true);
      return;
    }

    if (step === 6) {
      const h = new UITableRow();
      h.isHeader = true;
      h.height = 54;
      h.addText(`${t(lang, "wizStepOf", 6, TOTAL_STEPS)} · ${t(lang, "wizTimetableTitle")}`, t(lang, "wizTimetableSub"));
      table.addRow(h);

      const activeSorted = [...store.schedule.activeDays].sort((a, b) => (a === 0 ? 7 : a) - (b === 0 ? 7 : b));
      for (const dow of activeSorted) {
        const assigned = (store.schedule.timetable[String(dow)] || []).filter(Boolean);
        const r = new UITableRow();
        r.height = 48;
        r.dismissOnSelect = false;
        const c = r.addText(I18N[lang].weekdaysFull[dow], t(lang, "lessonsCount", assigned.length));
        c.titleFont = Font.semiboldSystemFont(14);
        c.subtitleFont = Font.regularSystemFont(12);
        c.subtitleColor = assigned.length > 0 ? new Color("#30D158") : Color.gray();
        r.onSelect = async () => {
          await editDayTimetableModal(store, dow, lang);
          renderStep();
          table.reload();
        };
        table.addRow(r);
      }

      addNavFooter(true, t(lang, "next"), true);
      return;
    }

    if (step === 7) {
      const h = new UITableRow();
      h.isHeader = true;
      h.height = 54;
      h.addText(`${t(lang, "wizStepOf", 7, TOTAL_STEPS)} · ${t(lang, "wizSummaryTitle")}`, t(lang, "wizSummarySub"));
      table.addRow(h);

      const sumRow = new UITableRow();
      sumRow.height = 56;
      const sc = sumRow.addText(
        store.profile.group || store.profile.course || t(lang, "defaultPlannerTitle"),
        t(lang, "wizSummaryStats", store.schedule.activeDays.length, store.schedule.slots.length, store.schedule.subjects.length)
      );
      sc.titleFont = Font.boldSystemFont(15);
      sc.subtitleFont = Font.regularSystemFont(12);
      sc.subtitleColor = Color.gray();
      table.addRow(sumRow);

      addNavFooter(true, t(lang, "finish"), false);
    }
  }

  renderStep();
  await table.present(false);
  return completed;
}

// ============================================================================
// 14. SETTINGS MENU & MAIN APPLICATION ROUTER
// ============================================================================

async function pickSubjectForEvent(store, lang) {
  const al = new Alert();
  al.title = t(lang, "taskSubject");
  al.addAction(t(lang, "taskNoSubject"));
  store.schedule.subjects.forEach(s => al.addAction(s.name));
  al.addCancelAction(t(lang, "cancel"));
  const idx = await al.presentSheet();
  if (idx < 0) return null;
  if (idx === 0) return "";
  return store.schedule.subjects[idx - 1].name;
}

async function openTaskDialog(store, existingTask, defaultDate, lang) {
  let pickedDate;
  try {
    const dp = new DatePicker();
    dp.initialDate = existingTask
      ? dateAtHHMM(parseISODate(existingTask.dateISO), existingTask.dueTime)
      : (defaultDate || new Date());
    pickedDate = await dp.pickDateAndTime();
  } catch (e) {
    return false;
  }
  if (!pickedDate) return false;

  const subj = await pickSubjectForEvent(store, lang);
  if (subj === null) return false;

  const hh = String(pickedDate.getHours()).padStart(2, "0");
  const mm = String(pickedDate.getMinutes()).padStart(2, "0");
  const dateISO = toISODate(pickedDate);

  const al = new Alert();
  al.title = existingTask ? t(lang, "editTask") : t(lang, "addTask");
  al.message = `${formatFullDate(dateISO, lang)} · ${hh}:${mm}`;
  al.addTextField(t(lang, "taskTitleField"), existingTask ? existingTask.title : "");
  al.addAction(t(lang, "save"));
  al.addCancelAction(t(lang, "cancel"));
  if ((await al.presentAlert()) === 0 && al.textFieldValue(0).trim()) {
    const payload = {
      id: existingTask ? existingTask.id : "task_" + Date.now(),
      title: al.textFieldValue(0).trim(),
      subject: subj,
      dateISO,
      dueTime: `${hh}:${mm}`,
      done: existingTask ? existingTask.done : false
    };
    if (existingTask) {
      Object.assign(existingTask, payload);
    } else {
      store.tasks.push(payload);
    }
    saveStore(store);
    return true;
  }
  return false;
}

async function openExamDialog(store, existingExam, defaultDate, lang) {
  let pickedDate;
  try {
    const dp = new DatePicker();
    dp.initialDate = existingExam ? parseISODate(existingExam.dateISO) : (defaultDate || new Date());
    pickedDate = await dp.pickDate();
  } catch (e) {
    return false;
  }
  if (!pickedDate) return false;

  let subjectName = "";
  if (store.schedule.subjects.length > 0) {
    const al = new Alert();
    al.title = t(lang, "taskSubject");
    store.schedule.subjects.forEach(s => al.addAction(s.name));
    al.addAction("+");
    al.addCancelAction(t(lang, "cancel"));
    const idx = await al.presentSheet();
    if (idx < 0) return false;
    if (idx < store.schedule.subjects.length) {
      subjectName = store.schedule.subjects[idx].name;
    } else {
      const custom = await promptTextInput(t(lang, "wizSubjName"), "", "", "", lang);
      if (!custom) return false;
      subjectName = custom;
    }
  } else {
    const custom = await promptTextInput(t(lang, "wizSubjName"), "", "", existingExam?.subject || "", lang);
    if (!custom) return false;
    subjectName = custom;
  }

  const dateISO = toISODate(pickedDate);
  const al = new Alert();
  al.title = existingExam ? t(lang, "editExam") : t(lang, "addExam");
  al.message = `${subjectName} · ${formatFullDate(dateISO, lang)}`;
  al.addTextField(t(lang, "examTopic"), existingExam ? existingExam.topic : "");
  const gradeScale = gradeScaleOf(store.settings);
  al.addTextField(t(lang, "examGrade", gradeScale), existingExam ? existingExam.grade : "");
  al.addAction(t(lang, "save"));
  al.addCancelAction(t(lang, "cancel"));

  if ((await al.presentAlert()) === 0) {
    const rawGrade = al.textFieldValue(1).trim().replace(",", ".");
    if (rawGrade !== "") {
      const num = Number(rawGrade);
      if (isNaN(num) || num < 0 || num > gradeScale) {
        const err = new Alert();
        err.title = t(lang, "invalidGrade", gradeScale);
        err.addAction(t(lang, "ok"));
        await err.presentAlert();
        return false;
      }
    }
    const payload = {
      id: existingExam ? existingExam.id : "exam_" + Date.now(),
      subject: subjectName,
      dateISO,
      topic: al.textFieldValue(0).trim(),
      grade: rawGrade
    };
    if (existingExam) {
      Object.assign(existingExam, payload);
    } else {
      store.exams.push(payload);
    }
    saveStore(store);
    return true;
  }
  return false;
}

async function openProfileSection(store) {
  const table = new UITable();
  table.showSeparators = true;

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;

    const h = new UITableRow();
    h.isHeader = true;
    h.height = 48;
    h.addText(t(lang, "secProfile"), t(lang, "secProfileDesc"));
    table.addRow(h);

    const profileFields = [
      { key: "institution", label: t(lang, "wizInstitution") },
      { key: "course", label: t(lang, "wizCourse") },
      { key: "group", label: t(lang, "wizGroup") },
      { key: "defaultRoom", label: t(lang, "wizDefaultRoom") }
    ];

    for (const pf of profileFields) {
      const r = new UITableRow();
      r.height = 46;
      r.dismissOnSelect = false;
      const c = r.addText(pf.label, store.profile[pf.key] || "—");
      c.titleFont = Font.semiboldSystemFont(14);
      c.subtitleFont = Font.regularSystemFont(12);
      c.subtitleColor = new Color("#0A84FF");
      r.onSelect = async () => {
        const val = await promptTextInput(pf.label, "", "", store.profile[pf.key], lang);
        if (val !== null) {
          store.profile[pf.key] = val;
          saveStore(store);
          render();
          table.reload();
        }
      };
      table.addRow(r);
    }

    const subHeader = new UITableRow();
    subHeader.height = 32;
    subHeader.backgroundColor = new Color("#1C1C1E");
    const shc = subHeader.addText(`  ${t(lang, "wizSubjectsTitle").toUpperCase()} (${store.schedule.subjects.length})`);
    shc.titleFont = Font.boldSystemFont(11);
    shc.titleColor = Color.gray();
    table.addRow(subHeader);

    const addSubjRow = new UITableRow();
    addSubjRow.height = 44;
    addSubjRow.dismissOnSelect = false;
    const asc = addSubjRow.addText(`+ ${t(lang, "wizAddSubject")}`);
    asc.titleFont = Font.boldSystemFont(14);
    asc.titleColor = new Color("#30D158");
    addSubjRow.onSelect = async () => {
      if (await editSubjectModal(store, null, lang)) { render(); table.reload(); }
    };
    table.addRow(addSubjRow);

    store.schedule.subjects.forEach(subj => {
      const r = new UITableRow();
      r.height = 46;
      r.dismissOnSelect = false;
      const c = r.addText(subj.name, subj.teacher || "—");
      c.titleFont = Font.semiboldSystemFont(14);
      c.titleColor = new Color(subj.color);
      c.subtitleFont = Font.regularSystemFont(11.5);
      c.subtitleColor = Color.gray();
      r.onSelect = async () => {
        const al = new Alert();
        al.title = subj.name;
        al.addAction(t(lang, "edit"));
        al.addDestructiveAction(t(lang, "delete"));
        al.addCancelAction(t(lang, "cancel"));
        const res = await al.presentSheet();
        if (res === 0) {
          if (await editSubjectModal(store, subj, lang)) { render(); table.reload(); }
        } else if (res === 1) {
          store.schedule.subjects = store.schedule.subjects.filter(x => x.id !== subj.id);
          saveStore(store);
          render();
          table.reload();
        }
      };
      table.addRow(r);
    });
  }

  render();
  await table.present(false);
}

async function openScheduleSection(store) {
  const table = new UITable();
  table.showSeparators = true;

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;

    const h = new UITableRow();
    h.isHeader = true;
    h.height = 48;
    h.addText(t(lang, "secSchedule"), t(lang, "secScheduleDesc"));
    table.addRow(h);

    const dayOrder = [1, 2, 3, 4, 5, 6, 0];
    for (const dow of dayOrder) {
      const active = store.schedule.activeDays.includes(dow);
      const count = (store.schedule.timetable[String(dow)] || []).filter(Boolean).length;
      const r = new UITableRow();
      r.height = 46;
      r.dismissOnSelect = false;
      const c = r.addText(
        I18N[lang].weekdaysFull[dow],
        active ? t(lang, "lessonsCount", count) : t(lang, "badgeDayOff")
      );
      c.titleFont = Font.semiboldSystemFont(14);
      c.subtitleFont = Font.regularSystemFont(11.5);
      c.subtitleColor = active ? new Color("#30D158") : Color.gray();
      r.onSelect = async () => {
        if (!active) {
          const al = new Alert();
          al.title = I18N[lang].weekdaysFull[dow];
          al.addAction(t(lang, "wizTimetableTitle"));
          al.addCancelAction(t(lang, "cancel"));
          if ((await al.presentSheet()) === 0) {
            store.schedule.activeDays = [...store.schedule.activeDays, dow].sort();
            saveStore(store);
            await editDayTimetableModal(store, dow, lang);
            render();
            table.reload();
          }
        } else {
          await editDayTimetableModal(store, dow, lang);
          render();
          table.reload();
        }
      };
      table.addRow(r);
    }

    if (store.schedule.alternatingWeeks) {
      const currentWeek = weekParity(store, new Date()) + 1;
      const weekRow = new UITableRow();
      weekRow.height = 46;
      weekRow.dismissOnSelect = false;
      const wc = weekRow.addText(`🔁 ${t(lang, "currentWeek", currentWeek)}`, t(lang, "currentWeekHint"));
      wc.titleFont = Font.semiboldSystemFont(14);
      wc.subtitleFont = Font.regularSystemFont(11.5);
      wc.subtitleColor = Color.gray();
      weekRow.onSelect = async () => {
        const al = new Alert();
        al.title = t(lang, "currentWeek", currentWeek);
        al.addAction(t(lang, "weekNumberLabel", 1));
        al.addAction(t(lang, "weekNumberLabel", 2));
        al.addCancelAction(t(lang, "cancel"));
        const choice = await al.presentSheet();
        if (choice === 0 || choice === 1) {
          setCurrentWeek(store, new Date(), choice + 1);
          saveStore(store);
          render();
          table.reload();
        }
      };
      table.addRow(weekRow);
    }

    const vacHeader = new UITableRow();
    vacHeader.height = 32;
    vacHeader.backgroundColor = new Color("#1C1C1E");
    const vhc = vacHeader.addText(`  ${t(lang, "vacationsTitle").toUpperCase()}`);
    vhc.titleFont = Font.boldSystemFont(11);
    vhc.titleColor = Color.gray();
    table.addRow(vacHeader);

    const addVacRow = new UITableRow();
    addVacRow.height = 46;
    addVacRow.dismissOnSelect = false;
    const avc = addVacRow.addText(`+ ${t(lang, "addVacation")}`, t(lang, "vacationsDesc"));
    avc.titleFont = Font.boldSystemFont(14);
    avc.titleColor = new Color("#30D158");
    avc.subtitleFont = Font.regularSystemFont(11);
    avc.subtitleColor = Color.gray();
    addVacRow.onSelect = async () => {
      const vacations = store.schedule.vacations || [];
      if (vacations.length >= MAX_VACATIONS) {
        const full = new Alert();
        full.title = t(lang, "vacationsTitle");
        full.message = t(lang, "vacationsFull", MAX_VACATIONS);
        full.addAction("OK");
        await full.presentAlert();
        return;
      }
      const intro = new Alert();
      intro.title = t(lang, "addVacation");
      intro.message = t(lang, "vacationPickHint");
      intro.addAction(t(lang, "vacationNext"));
      intro.addCancelAction(t(lang, "cancel"));
      if ((await intro.presentAlert()) !== 0) return;
      let first;
      let last;
      try {
        first = await new DatePicker().pickDate();
        const lastPicker = new DatePicker();
        lastPicker.initialDate = first;
        lastPicker.minimumDate = first;
        last = await lastPicker.pickDate();
      } catch (e) { return; }
      if (!first || !last) return;
      const from = toISODate(first);
      const to = toISODate(last);
      const span = isoDayNumber(to) - isoDayNumber(from) + 1;
      if (!(span >= 1 && span <= MAX_VACATION_DAYS)) {
        const tooLong = new Alert();
        tooLong.title = t(lang, "vacationsTitle");
        tooLong.message = t(lang, "vacationTooLong", MAX_VACATION_DAYS);
        tooLong.addAction("OK");
        await tooLong.presentAlert();
        return;
      }
      const name = await promptTextInput(t(lang, "vacationsTitle"),
        `${formatDayMonth(from, lang)} – ${formatDayMonth(to, lang)} · ${t(lang, "vacationLength", span)}`,
        t(lang, "vacationNamePlaceholder"), "", lang);
      if (name === null) return;
      store.schedule.vacations = sanitizeVacations([...vacations, { from, to, name }]);
      saveStore(store);
      render();
      table.reload();
    };
    table.addRow(addVacRow);

    for (const vac of store.schedule.vacations || []) {
      const r = new UITableRow();
      r.height = 44;
      r.dismissOnSelect = false;
      const length = isoDayNumber(vac.to) - isoDayNumber(vac.from) + 1;
      const c = r.addText(vacationTitle(vac, lang),
        `${formatDayMonth(vac.from, lang)} – ${formatDayMonth(vac.to, lang)} · ${t(lang, "vacationLength", length)}`);
      c.titleFont = Font.semiboldSystemFont(13.5);
      c.subtitleFont = Font.regularSystemFont(11.5);
      c.subtitleColor = new Color("#30D158");
      r.onSelect = async () => {
        const al = new Alert();
        al.title = vacationTitle(vac, lang);
        al.addDestructiveAction(t(lang, "delete"));
        al.addCancelAction(t(lang, "cancel"));
        if ((await al.presentSheet()) === 0) {
          store.schedule.vacations = (store.schedule.vacations || []).filter(item => item !== vac);
          saveStore(store);
          render();
          table.reload();
        }
      };
      table.addRow(r);
    }

    const exHeader = new UITableRow();
    exHeader.height = 32;
    exHeader.backgroundColor = new Color("#1C1C1E");
    const ehc = exHeader.addText(`  ${t(lang, "exceptionsTitle").toUpperCase()}`);
    ehc.titleFont = Font.boldSystemFont(11);
    ehc.titleColor = Color.gray();
    table.addRow(exHeader);

    const addExRow = new UITableRow();
    addExRow.height = 46;
    addExRow.dismissOnSelect = false;
    const aec = addExRow.addText(`+ ${t(lang, "addException")}`, t(lang, "exceptionsDesc"));
    aec.titleFont = Font.boldSystemFont(14);
    aec.titleColor = new Color("#FF9F0A");
    aec.subtitleFont = Font.regularSystemFont(11);
    aec.subtitleColor = Color.gray();
    addExRow.onSelect = async () => {
      let picked;
      try {
        const dp = new DatePicker();
        picked = await dp.pickDate();
      } catch (e) { return; }
      if (!picked) return;

      const iso = toISODate(picked);
      const ov = store.schedule.overrides[iso] || { isDayOff: false, slots: {} };

      const al = new Alert();
      al.title = formatFullDate(iso, lang);
      al.addAction(t(lang, "dayOffSwitch"));
      store.schedule.slots.forEach(s => al.addAction(t(lang, "overrideSlot", s.slot)));
      al.addDestructiveAction(t(lang, "resetDateOverride"));
      al.addCancelAction(t(lang, "cancel"));

      const choice = await al.presentSheet();
      if (choice === 0) {
        store.schedule.overrides[iso] = { isDayOff: true, slots: {} };
        saveStore(store);
        render();
        table.reload();
      } else if (choice > 0 && choice <= store.schedule.slots.length) {
        const slotNum = store.schedule.slots[choice - 1].slot;
        const subName = await promptTextInput(t(lang, "overrideSlot", slotNum), formatFullDate(iso, lang), t(lang, "wizSubjName"), "", lang);
        if (subName) {
          const roomName = await promptTextInput(t(lang, "wizDefaultRoom"), "", "", store.profile.defaultRoom, lang);
          ov.isDayOff = false;
          ov.slots[String(slotNum)] = { subject: subName, room: roomName || store.profile.defaultRoom };
          store.schedule.overrides[iso] = ov;
          saveStore(store);
          render();
          table.reload();
        }
      } else if (choice === store.schedule.slots.length + 1) {
        delete store.schedule.overrides[iso];
        saveStore(store);
        render();
        table.reload();
      }
    };
    table.addRow(addExRow);

    for (const [iso, ov] of Object.entries(store.schedule.overrides).sort((a, b) => a[0].localeCompare(b[0]))) {
      const r = new UITableRow();
      r.height = 44;
      r.dismissOnSelect = false;
      const desc = ov.isDayOff
        ? t(lang, "badgeDayOff")
        : Object.entries(ov.slots || {}).map(([k, v]) => `#${k}: ${v.subject}`).join(", ");
      const c = r.addText(formatFullDate(iso, lang), desc);
      c.titleFont = Font.semiboldSystemFont(13.5);
      c.subtitleFont = Font.regularSystemFont(11.5);
      c.subtitleColor = new Color("#FF9F0A");
      r.onSelect = async () => {
        const al = new Alert();
        al.title = formatFullDate(iso, lang);
        al.addDestructiveAction(t(lang, "delete"));
        al.addCancelAction(t(lang, "cancel"));
        if ((await al.presentSheet()) === 0) {
          delete store.schedule.overrides[iso];
          saveStore(store);
          render();
          table.reload();
        }
      };
      table.addRow(r);
    }
  }

  render();
  await table.present(false);
}

async function openTasksSection(store, now) {
  const table = new UITable();
  table.showSeparators = true;

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;
    const active = getActiveTasks(store);
    const completed = (store.tasks || []).filter(tk => tk.done);

    const h = new UITableRow();
    h.isHeader = true;
    h.height = 48;
    h.addText(`${t(lang, "tasksTitle")} (${active.length})`, t(lang, "secTasksDesc"));
    table.addRow(h);

    const addRow = new UITableRow();
    addRow.height = 46;
    addRow.dismissOnSelect = false;
    const ac = addRow.addText(`+ ${t(lang, "addTask")}`);
    ac.titleFont = Font.boldSystemFont(14);
    ac.titleColor = new Color("#30D158");
    addRow.onSelect = async () => {
      if (await openTaskDialog(store, null, now, lang)) { render(); table.reload(); }
    };
    table.addRow(addRow);

    for (const tk of active) {
      const r = new UITableRow();
      r.height = 50;
      r.dismissOnSelect = false;
      const c = r.addText(
        tk.title,
        `${formatFullDate(tk.dateISO, lang)} · ${formatTimeDisplay(tk.dueTime, store.settings.use12Hour)} (${diffDaysLabel(tk.dateISO, now, lang)})${tk.subject ? ` · ${tk.subject}` : ""}`
      );
      c.titleFont = Font.semiboldSystemFont(14);
      c.subtitleFont = Font.regularSystemFont(11.5);
      c.subtitleColor = Color.gray();
      r.onSelect = async () => {
        const al = new Alert();
        al.title = tk.title;
        al.addAction(t(lang, "markCompleted"));
        al.addAction(t(lang, "edit"));
        al.addDestructiveAction(t(lang, "delete"));
        al.addCancelAction(t(lang, "cancel"));
        const res = await al.presentSheet();
        if (res === 0) {
          const orig = store.tasks.find(x => x.id === tk.id);
          if (orig) orig.done = true;
          saveStore(store);
          render();
          table.reload();
        } else if (res === 1) {
          const orig = store.tasks.find(x => x.id === tk.id);
          if (orig && (await openTaskDialog(store, orig, now, lang))) { render(); table.reload(); }
        } else if (res === 2) {
          store.tasks = store.tasks.filter(x => x.id !== tk.id);
          saveStore(store);
          render();
          table.reload();
        }
      };
      table.addRow(r);
    }

    if (completed.length > 0) {
      const ch = new UITableRow();
      ch.height = 32;
      ch.backgroundColor = new Color("#1C1C1E");
      const chc = ch.addText(`  ${t(lang, "taskCompletedList").toUpperCase()} (${completed.length})`);
      chc.titleFont = Font.boldSystemFont(11);
      chc.titleColor = Color.gray();
      table.addRow(ch);

      const clrRow = new UITableRow();
      clrRow.height = 42;
      clrRow.dismissOnSelect = false;
      const clc = clrRow.addText(t(lang, "clearCompleted"));
      clc.titleFont = Font.regularSystemFont(13.5);
      clc.titleColor = new Color("#FF453A");
      clrRow.onSelect = () => {
        store.tasks = store.tasks.filter(tk => !tk.done);
        saveStore(store);
        render();
        table.reload();
      };
      table.addRow(clrRow);
    }
  }

  render();
  await table.present(false);
}

async function openExamsSection(store, now) {
  const table = new UITable();
  table.showSeparators = true;

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;
    const { all, avg } = getExamSummary(store, now);

    const h = new UITableRow();
    h.isHeader = true;
    h.height = 48;
    h.addText(
      `${t(lang, "examsTitle")} (${all.length})${avg ? ` · ${t(lang, "avgGradeFull", avg)}` : ""}`,
      t(lang, "secExamsDesc")
    );
    table.addRow(h);

    const addRow = new UITableRow();
    addRow.height = 46;
    addRow.dismissOnSelect = false;
    const ac = addRow.addText(`+ ${t(lang, "addExam")}`);
    ac.titleFont = Font.boldSystemFont(14);
    ac.titleColor = new Color("#0A84FF");
    addRow.onSelect = async () => {
      if (await openExamDialog(store, null, now, lang)) { render(); table.reload(); }
    };
    table.addRow(addRow);

    for (const ex of all) {
      const r = new UITableRow();
      r.height = 50;
      r.dismissOnSelect = false;
      const gradeBadge = ex.grade !== "" ? ` · ${ex.grade}/${gradeScaleOf(store.settings)}` : "";
      const c = r.addText(
        `${ex.subject}${gradeBadge}`,
        `${formatFullDate(ex.dateISO, lang)} (${diffDaysLabel(ex.dateISO, now, lang)})${ex.topic ? ` · ${ex.topic}` : ""}`
      );
      c.titleFont = Font.semiboldSystemFont(14);
      c.subtitleFont = Font.regularSystemFont(11.5);
      c.subtitleColor = ex.grade !== "" ? new Color("#30D158") : Color.gray();
      r.onSelect = async () => {
        const al = new Alert();
        al.title = ex.subject;
        al.addAction(t(lang, "edit"));
        al.addDestructiveAction(t(lang, "delete"));
        al.addCancelAction(t(lang, "cancel"));
        const res = await al.presentSheet();
        if (res === 0) {
          if (await openExamDialog(store, ex, now, lang)) { render(); table.reload(); }
        } else if (res === 1) {
          store.exams = store.exams.filter(x => x.id !== ex.id);
          saveStore(store);
          render();
          table.reload();
        }
      };
      table.addRow(r);
    }
  }

  render();
  await table.present(false);
}

async function openAttendanceSection(store) {
  const table = new UITable();
  table.showSeparators = true;

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;
    const safeLimit = Number.isInteger(store.settings.attendanceLimit) ? store.settings.attendanceLimit : 3;
    const header = new UITableRow();
    header.isHeader = true;
    header.height = 46;
    header.addText(t(lang, "attendanceMenu"), t(lang, "attendanceSafeLimit") + `: ${safeLimit}`);
    table.addRow(header);

    for (const subject of store.schedule.subjects) {
      const counts = store.attendance[subject.id] || { present: 0, absent: 0 };
      const row = new UITableRow();
      row.height = 52;
      row.dismissOnSelect = false;
      const cell = row.addText(
        subject.name,
        `${t(lang, "statsAttendanceRate", counts.present, counts.present + counts.absent)} · ${t(lang, "statsAbsent")}: ${counts.absent}`
      );
      cell.titleFont = Font.semiboldSystemFont(14);
      cell.subtitleFont = Font.regularSystemFont(11);
      cell.subtitleColor = counts.absent >= safeLimit ? new Color("#FF453A") : Color.gray();
      row.onSelect = async () => {
        const actions = [
          t(lang, "attendancePresent"),
          t(lang, "attendanceAbsent"),
          t(lang, "attendanceUndoPresent"),
          t(lang, "attendanceUndoAbsent")
        ];
        const alert = new Alert();
        alert.title = subject.name;
        actions.forEach(action => alert.addAction(action));
        alert.addCancelAction(t(lang, "cancel"));
        const index = await alert.presentSheet();
        if (index < 0) return;
        const current = store.attendance[subject.id] || { present: 0, absent: 0 };
        if (index === 0) current.present += 1;
        else if (index === 1) current.absent += 1;
        else if (index === 2) current.present = Math.max(0, current.present - 1);
        else current.absent = Math.max(0, current.absent - 1);
        store.attendance[subject.id] = current;
        saveStore(store);
        render();
        table.reload();
        if (current.absent >= safeLimit) {
          const warning = new Alert();
          warning.title = t(lang, "attendanceMenu");
          warning.message = t(lang, "attendanceWarning", current.absent);
          warning.addAction(t(lang, "ok"));
          await warning.presentAlert();
        }
      };
      table.addRow(row);
    }

    if (!store.schedule.subjects.length) {
      const empty = new UITableRow();
      empty.height = 44;
      empty.addText(t(lang, "subjectLinksEmpty"));
      table.addRow(empty);
    }
  }

  render();
  await table.present(false);
}

async function openSubjectLinksSection(store) {
  const table = new UITable();
  table.showSeparators = true;
  const lang = store.settings.language;

  const header = new UITableRow();
  header.isHeader = true;
  header.height = 46;
  header.addText(t(lang, "subjectLinks"), t(lang, "subjectLinkOpen"));
  table.addRow(header);

  if (!store.schedule.subjects.length) {
    const empty = new UITableRow();
    empty.height = 48;
    empty.addText(t(lang, "subjectLinksEmpty"));
    table.addRow(empty);
  }
  for (const subject of store.schedule.subjects) {
    const row = new UITableRow();
    row.height = 52;
    row.dismissOnSelect = false;
    const secondary = [subject.room, subject.teacher, subject.note].filter(Boolean).join(" · ") || subject.url || "—";
    const cell = row.addText(subject.name, secondary);
    cell.titleFont = Font.semiboldSystemFont(14);
    cell.subtitleFont = Font.regularSystemFont(11);
    cell.subtitleColor = Color.gray();
    row.onSelect = () => {
      if (/^https?:\/\//i.test(String(subject.url || ""))) {
        Safari.openInApp(subject.url, false);
      } else if (subject.note) {
        const note = new Alert();
        note.title = subject.name;
        note.message = `${t(lang, "subjectNote")}: ${subject.note}`;
        note.addAction(t(lang, "ok"));
        note.presentAlert();
      }
    };
    table.addRow(row);
  }

  await table.present(false);
}

async function openPersonalizationSection(store) {
  const table = new UITable();
  table.showSeparators = true;

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;
    const s = store.settings;

    const h = new UITableRow();
    h.isHeader = true;
    h.height = 48;
    h.addText(t(lang, "secPersonalization"), t(lang, "secPersonalizationDesc"));
    table.addRow(h);

    const items = [
      {
        title: t(lang, "wizChooseLang"),
        sub: I18N[lang].langName,
        tap: () => {
          const langs = ["uk", "ru", "en", "es"];
          s.language = langs[(langs.indexOf(s.language) + 1) % langs.length];
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: "Apple Theme",
        sub: styleLabel(lang, s),
        tap: async () => {
          const classic = [
            "system", "minimal_light", "minimal_dark", "oled", "swiss_grid",
            "paper", "latte", "sakura", "mint", "cyber", "matrix", "rgb_gamer",
            "nord", "aurora", "sunset", "ocean", "solaris"
          ];
          const catalogIds = catalogThemeIdsOf(CATALOG, "new");
          const autoTheme = catalogThemeIdsOf(CATALOG, "auto")[0];
          const cars = autoTheme ? catalogBgPresets(CATALOG) : [];
          let keys = classic;
          if (catalogIds.length) {
            // Three groups: the 12 new styles, the cars, then the classic ones as before.
            const group = new Alert();
            group.title = "Theme";
            group.addAction(catalogText(CATALOG, lang, "menu_new"));
            if (cars.length) group.addAction(catalogText(CATALOG, lang, "menu_auto"));
            group.addAction(catalogText(CATALOG, lang, "menu_classic"));
            group.addCancelAction(t(lang, "cancel"));
            const picked = await group.presentSheet();
            if (picked < 0) return;
            if (picked === 0) keys = catalogIds;
            if (picked === 1 && cars.length) {
              const sheet = new Alert();
              sheet.title = catalogText(CATALOG, lang, "menu_auto");
              cars.forEach(car => sheet.addAction(`${car.emoji} ${car.name}`.trim()));
              sheet.addCancelAction(t(lang, "cancel"));
              const index = await sheet.presentSheet();
              if (index < 0) return;
              // Only the look changes: the car and its colour; the timetable stays as it is.
              s.theme = autoTheme;
              s.styleTweaks = { ...sanitizeStyleTweaks(s.styleTweaks, CATALOG), bgPreset: cars[index].id };
              markLocalStyleEdit(store);
              saveStore(store);
              await ensureBgPreset(s);
              render();
              table.reload();
              return;
            }
          }
          const al = new Alert();
          al.title = "Theme";
          keys.forEach(k => al.addAction(themeLabel(lang, k)));
          al.addCancelAction(t(lang, "cancel"));
          const idx = await al.presentSheet();
          if (idx >= 0) {
            s.theme = keys[idx];
            markLocalStyleEdit(store);
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      ...(isCatalogTheme(CATALOG, s.theme) ? [{
        title: catalogText(CATALOG, lang, "tweaks"),
        sub: styleTweaksSummary(lang, s.styleTweaks, s.theme),
        tap: async () => {
          await editStyleTweaks(store, lang);
          render();
          table.reload();
        }
      }] : []),
      {
        title: t(lang, "gradeScaleTitle"),
        sub: gradeScaleLabel(gradeScaleOf(s)),
        tap: async () => {
          const from = gradeScaleOf(s);
          const al = new Alert();
          al.title = t(lang, "gradeScaleTitle");
          for (const scale of GRADE_SCALES) al.addAction(gradeScaleLabel(scale));
          al.addCancelAction(t(lang, "cancel"));
          const idx = await al.presentSheet();
          if (idx < 0 || GRADE_SCALES[idx] === from) return;
          const to = GRADE_SCALES[idx];
          const graded = (store.exams || []).some(exam => String(exam.grade || "").trim() !== "");
          let convert = false;
          if (graded || s.gpaTarget) {
            const ask = new Alert();
            ask.title = t(lang, "gradeScaleTitle");
            ask.message = t(lang, "gradeScaleConvert");
            ask.addAction(t(lang, "gradeScaleConvertYes"));
            ask.addCancelAction(t(lang, "gradeScaleConvertNo"));
            convert = (await ask.presentAlert()) === 0;
          }
          if (convert) {
            for (const exam of store.exams || []) exam.grade = convertGrade(exam.grade, from, to);
            s.gpaTarget = Number(convertGrade(s.gpaTarget || "", from, to)) || 0;
          }
          s.gradeScale = to;
          s.gpaTarget = Math.min(to, Number(s.gpaTarget) || 0);
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "gpaTargetPrompt", gradeScaleOf(s)),
        sub: s.gpaTarget ? `${s.gpaTarget}/${gradeScaleOf(s)}` : "—",
        tap: async () => {
          const scale = gradeScaleOf(s);
          const value = await promptTextInput(t(lang, "gpaTargetPrompt", scale), "", String(Math.round(scale * 8.5) / 10), String(s.gpaTarget || ""), lang);
          if (value === null) return;
          const target = Number(String(value).replace(",", "."));
          if (!Number.isFinite(target) || target < 0 || target > scale) return;
          s.gpaTarget = target;
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "attendanceMenu"),
        sub: `${Object.keys(store.attendance || {}).length} · ${store.schedule.subjects.length}`,
        tap: async () => { await openAttendanceSection(store); render(); table.reload(); }
      },
      {
        title: t(lang, "subjectLinks"),
        sub: store.schedule.subjects.length ? `${store.schedule.subjects.length}` : t(lang, "subjectLinksEmpty"),
        tap: async () => { await openSubjectLinksSection(store); }
      },
      {
        title: t(lang, "profileName"),
        sub: store.profile.name || "—",
        tap: async () => {
          const value = await promptTextInput(t(lang, "profileName"), "", t(lang, "profileNamePh"), store.profile.name || "", lang);
          if (value === null) return;
          store.profile.name = value.replace(/\s+/g, " ").trim().slice(0, 80);
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "birthdayTitle"),
        sub: store.profile.birthday || "—",
        tap: async () => {
          const value = await promptTextInput(t(lang, "birthdayTitle"), t(lang, "birthdayHint"), t(lang, "birthdayPh"), store.profile.birthday || "", lang);
          if (value === null) return;
          store.profile.birthday = normalizeBirthdayInput(value);
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "celebrationTitle"),
        sub: store.settings.celebration.enabled ? t(lang, "yes") : t(lang, "no"),
        tap: () => {
          store.settings.celebration.enabled = !store.settings.celebration.enabled;
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "celebrationShowAge"),
        sub: store.settings.celebration.showAge ? t(lang, "yes") : t(lang, "no"),
        tap: () => {
          store.settings.celebration.showAge = !store.settings.celebration.showAge;
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "lockScreenTitle"),
        sub: `${store.settings.lockScreen.blocks.length}/${LOCK_SCREEN_BLOCK_IDS.length}`,
        tap: async () => {
          const blockKeys = {
            next_lesson: "lockBlockNextLesson",
            timer: "lockBlockTimer",
            day_schedule: "lockBlockDaySchedule",
            custom_text: "lockBlockCustomText",
            date: "lockBlockDate"
          };
          const pick = new Alert();
          pick.title = t(lang, "lockScreenTitle");
          LOCK_SCREEN_BLOCK_IDS.forEach(id => {
            const enabled = store.settings.lockScreen.blocks.includes(id);
            pick.addAction(`${t(lang, blockKeys[id])} · ${enabled ? t(lang, "yes") : t(lang, "no")}`);
          });
          pick.addCancelAction(t(lang, "cancel"));
          const blockIndex = await pick.presentSheet();
          if (blockIndex < 0) return;

          const id = LOCK_SCREEN_BLOCK_IDS[blockIndex];
          const list = store.settings.lockScreen.blocks;
          const index = list.indexOf(id);
          const actionSheet = new Alert();
          actionSheet.title = t(lang, blockKeys[id]);
          [index >= 0 ? "layoutOff" : "layoutOn", "layoutMoveUp", "layoutMoveDown"]
            .forEach(key => actionSheet.addAction(t(lang, key)));
          actionSheet.addCancelAction(t(lang, "cancel"));
          const actionIndex = await actionSheet.presentSheet();
          if (actionIndex < 0) return;

          if (actionIndex === 0) {
            if (index >= 0) list.splice(index, 1);
            else list.push(id);
          } else if (actionIndex === 1 && index > 0) {
            [list[index - 1], list[index]] = [list[index], list[index - 1]];
          } else if (actionIndex === 2 && index >= 0 && index < list.length - 1) {
            [list[index + 1], list[index]] = [list[index], list[index + 1]];
          }
          store.settings.lockScreen = sanitizeLockScreenSettings(store.settings.lockScreen);
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "lockCustomTextTitle"),
        sub: store.settings.lockScreen.customText || "—",
        tap: async () => {
          const value = await promptTextInput(t(lang, "lockCustomTextTitle"), "", t(lang, "lockCustomTextPh"), store.settings.lockScreen.customText || "", lang);
          if (value === null) return;
          store.settings.lockScreen.customText = value.slice(0, 120);
          store.settings.lockScreen = sanitizeLockScreenSettings(store.settings.lockScreen);
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "layoutMaxBlocks"),
        sub: `${store.settings.layout.maxBlocksPerColumn}`,
        tap: () => {
          const next = (Number(store.settings.layout.maxBlocksPerColumn) || 3) % 4 + 1;
          store.settings.layout.maxBlocksPerColumn = next;
          store.settings.layout = sanitizeWidgetLayout(store.settings.layout);
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "layoutBgStyle"),
        sub: t(lang, s.bgStyle === "clean" ? "layoutBgClean" : "layoutBgGlow"),
        tap: () => {
          s.bgStyle = s.bgStyle === "clean" ? "glow" : "clean";
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "layoutCardRadius"),
        sub: t(lang, `layoutRadius${{ sharp: "Sharp", rounded: "Rounded", pill: "Pill" }[s.cardRadius] || "Rounded"}`),
        tap: async () => {
          const keys = ["sharp", "rounded", "pill"];
          const al = new Alert();
          al.title = t(lang, "layoutCardRadius");
          keys.forEach(key => al.addAction(t(lang, `layoutRadius${key[0].toUpperCase()}${key.slice(1)}`)));
          al.addCancelAction(t(lang, "cancel"));
          const idx = await al.presentSheet();
          if (idx >= 0) {
            s.cardRadius = keys[idx];
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "layoutHero"),
        sub: t(lang, `layoutHero${{ ring: "Ring", compact: "Compact", minimal_text: "Minimal", hidden: "Hidden" }[s.layout.heroMode] || "Ring"}`),
        tap: async () => {
          const keys = ["ring", "compact", "minimal_text", "hidden"];
          const labels = ["layoutHeroRing", "layoutHeroCompact", "layoutHeroMinimal", "layoutHeroHidden"];
          const al = new Alert();
          al.title = t(lang, "layoutHero");
          labels.forEach(key => al.addAction(t(lang, key)));
          al.addCancelAction(t(lang, "cancel"));
          const idx = await al.presentSheet();
          if (idx >= 0) {
            s.layout.heroMode = keys[idx];
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "layoutLessons"),
        sub: t(lang, {
          "-1": "layoutLessonsAuto",
          0: "layoutLessonsAll",
          1: "layoutLessonsOne",
          2: "layoutLessonsTwo"
        }[String(Number.isInteger(s.layout.lessonsPerDay) ? s.layout.lessonsPerDay : -1)] || "layoutLessonsAuto"),
        tap: async () => {
          const keys = [-1, 1, 2, 0];
          const labels = ["layoutLessonsAuto", "layoutLessonsOne", "layoutLessonsTwo", "layoutLessonsAll"];
          const al = new Alert();
          al.title = t(lang, "layoutLessons");
          labels.forEach(key => al.addAction(t(lang, key)));
          al.addCancelAction(t(lang, "cancel"));
          const idx = await al.presentSheet();
          if (idx >= 0) {
            s.layout.lessonsPerDay = keys[idx];
            s.layout = sanitizeWidgetLayout(s.layout);
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "layoutWidgetSize"),
        sub: t(lang, {
          auto: "layoutSizeAuto",
          "2x2": "layoutSize2x2",
          "4x2": "layoutSize4x2",
          "4x4": "layoutSize4x4",
          "4x6": "layoutSize4x6"
        }[s.layout.widgetSize] || "layoutSizeAuto"),
        tap: async () => {
          const sizes = ["auto", "2x2", "4x2", "4x4", "4x6"];
          const labels = ["layoutSizeAuto", "layoutSize2x2", "layoutSize4x2", "layoutSize4x4", "layoutSize4x6"];
          const al = new Alert();
          al.title = t(lang, "layoutWidgetSize");
          al.message = t(lang, "layoutSizeProfileHint");
          labels.forEach(key => al.addAction(t(lang, key)));
          al.addCancelAction(t(lang, "cancel"));
          const idx = await al.presentSheet();
          if (idx >= 0) {
            s.layout.widgetSize = sizes[idx];
            s.layout = sanitizeWidgetLayout(s.layout);
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "layoutStatsRow"),
        sub: s.layout.showStatsRow ? t(lang, "yes") : t(lang, "no"),
        tap: () => {
          s.layout.showStatsRow = !s.layout.showStatsRow;
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "layoutBlocksTitle"),
        sub: `${s.layout.leftBlocks.length} · ${s.layout.rightBlocks.length}`,
        tap: async () => {
          const ids = WIDGET_BLOCK_IDS;
          const pick = new Alert();
          pick.title = t(lang, "layoutBlocksTitle");
          ids.forEach(id => {
            const column = s.layout.leftBlocks.includes(id) ? t(lang, "layoutLeft")
              : s.layout.rightBlocks.includes(id) ? t(lang, "layoutRight") : t(lang, "layoutOff");
            pick.addAction(`${t(lang, "blocks")[id]} · ${column}`);
          });
          pick.addCancelAction(t(lang, "cancel"));
          const blockIndex = await pick.presentSheet();
          if (blockIndex < 0) return;

          const id = ids[blockIndex];
          const currentColumn = s.layout.leftBlocks.includes(id) ? "left"
            : s.layout.rightBlocks.includes(id) ? "right" : "off";
          const actions = ["toggle", "left", "right", "up", "down"];
          const labels = [
            currentColumn === "off" ? t(lang, "layoutOn") : t(lang, "layoutOff"),
            t(lang, "layoutLeft"),
            t(lang, "layoutRight"),
            t(lang, "layoutMoveUp"),
            t(lang, "layoutMoveDown")
          ];
          const actionSheet = new Alert();
          actionSheet.title = t(lang, "blocks")[id];
          labels.forEach(label => actionSheet.addAction(label));
          actionSheet.addCancelAction(t(lang, "cancel"));
          const actionIndex = await actionSheet.presentSheet();
          if (actionIndex < 0) return;

          const leftIndex = s.layout.leftBlocks.indexOf(id);
          const rightIndex = s.layout.rightBlocks.indexOf(id);
          if (actions[actionIndex] === "toggle") {
            if (leftIndex >= 0) s.layout.leftBlocks.splice(leftIndex, 1);
            else if (rightIndex >= 0) s.layout.rightBlocks.splice(rightIndex, 1);
            else s.layout.leftBlocks.push(id);
          } else if (actions[actionIndex] === "left" || actions[actionIndex] === "right") {
            if (leftIndex >= 0) s.layout.leftBlocks.splice(leftIndex, 1);
            if (rightIndex >= 0) s.layout.rightBlocks.splice(rightIndex, 1);
            s.layout[actions[actionIndex] === "left" ? "leftBlocks" : "rightBlocks"].push(id);
          } else {
            const list = leftIndex >= 0 ? s.layout.leftBlocks : s.layout.rightBlocks;
            const index = list.indexOf(id);
            const nextIndex = index + (actions[actionIndex] === "up" ? -1 : 1);
            if (index >= 0 && nextIndex >= 0 && nextIndex < list.length) {
              [list[index], list[nextIndex]] = [list[nextIndex], list[index]];
            }
          }
          s.layout = sanitizeWidgetLayout(s.layout);
          saveStore(store);
          render();
          table.reload();
        }
      },
      ...["showBreaks", "showRooms", "showTeachers", "showFooter"].map((key, index) => ({
        title: t(lang, ["layoutBreaks", "layoutRooms", "layoutTeachers", "layoutFooter"][index]),
        sub: s.layout[key] ? t(lang, "yes") : t(lang, "no"),
        tap: () => {
          s.layout[key] = !s.layout[key];
          saveStore(store);
          render();
          table.reload();
        }
      })),
      {
        title: t(lang, "wizSubjColor"),
        sub: t(lang, "accents")[s.accent],
        tap: async () => {
          const keys = Object.keys(ACCENTS);
          const al = new Alert();
          al.title = t(lang, "wizSubjColor");
          keys.forEach(k => al.addAction(t(lang, "accents")[k]));
          al.addCancelAction(t(lang, "cancel"));
          const idx = await al.presentSheet();
          if (idx >= 0) {
            s.accent = keys[idx];
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "timeFormat"),
        sub: s.use12Hour ? t(lang, "time12h") : t(lang, "time24h"),
        tap: () => {
          s.use12Hour = !s.use12Hour;
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "showBattery"),
        sub: s.showBattery ? t(lang, "yes") : t(lang, "no"),
        tap: () => {
          s.showBattery = !s.showBattery;
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "nightModeRule"),
        sub: s.nightModeTrigger === "fixed_hour" ? t(lang, "nightFixedHour") : t(lang, "nightAfterClasses"),
        tap: () => {
          s.nightModeTrigger = s.nightModeTrigger === "after_classes" ? "fixed_hour" : "after_classes";
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "statsWeekendMode"),
        sub: t(lang, `statsWeekend${{ auto: "Auto", always: "Always", off: "Off" }[s.weekendStats] || "Auto"}`),
        tap: () => {
          const order = ["auto", "always", "off"];
          const idx = order.indexOf(s.weekendStats);
          s.weekendStats = order[(idx + 1) % order.length];
          saveStore(store);
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "statsTaskGoal"),
        sub: `${s.weeklyTaskGoal}`,
        tap: async () => {
          const raw = await promptTextInput(t(lang, "statsTaskGoal"), t(lang, "statsSetGoal"), "10", String(s.weeklyTaskGoal), lang);
          const n = Number(raw);
          if (Number.isFinite(n) && n >= 1 && n <= 100) {
            s.weeklyTaskGoal = Math.round(n);
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "statsStudyGoal"),
        sub: `${s.weeklyStudyGoalHours}`,
        tap: async () => {
          const raw = await promptTextInput(t(lang, "statsStudyGoal"), t(lang, "statsSetGoal"), "30", String(s.weeklyStudyGoalHours), lang);
          const n = Number(raw);
          if (Number.isFinite(n) && n >= 1 && n <= 80) {
            s.weeklyStudyGoalHours = Math.round(n);
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "bgImageLabel"),
        sub: s.useBgImage ? t(lang, "yes") : t(lang, "no"),
        tap: async () => {
          const al = new Alert();
          al.title = t(lang, "bgImageLabel");
          al.addAction(t(lang, "bgImageSet"));
          if (s.useBgImage) al.addDestructiveAction(t(lang, "bgImageClear"));
          al.addCancelAction(t(lang, "cancel"));
          const res = await al.presentSheet();
          if (res === 0) {
            try {
              const img = await Photos.fromLibrary();
              if (img) {
                fm.writeImage(BG_IMAGE_PATH, img);
                s.useBgImage = true;
                saveStore(store);
                render();
                table.reload();
              }
            } catch (e) {}
          } else if (res === 1 && s.useBgImage) {
            s.useBgImage = false;
            saveStore(store);
            render();
            table.reload();
          }
        }
      }
    ];

    for (const it of items) {
      const r = new UITableRow();
      r.height = 48;
      r.dismissOnSelect = false;
      const c = r.addText(it.title, it.sub);
      c.titleFont = Font.semiboldSystemFont(14);
      c.subtitleFont = Font.regularSystemFont(12);
      c.subtitleColor = new Color("#0A84FF");
      r.onSelect = it.tap;
      table.addRow(r);
    }
  }

  render();
  await table.present(false);
}

async function openDataSection(store, now, triggerWizardCallback) {
  const table = new UITable();
  table.showSeparators = true;
  let shouldExitToWizard = false;

  // Imports the text and tells the person how it went.
  async function importAndReport(text, doneKey) {
    let imported = true;
    try {
      applyImportedStore(store, text, now);
    } catch (e) {
      imported = false;
    }
    // The imported data may bring another language.
    const lang = store.settings.language;
    const al = new Alert();
    al.title = t(lang, imported ? doneKey : "importErrorMsg");
    al.addAction(t(lang, "ok"));
    await al.presentAlert();
    if (imported) {
      render();
      table.reload();
    }
  }

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;

    const h = new UITableRow();
    h.isHeader = true;
    h.height = 48;
    h.addText(t(lang, "secData"), t(lang, "secDataDesc"));
    table.addRow(h);

    const actions = [
      {
        title: t(lang, "exportClipboard"),
        color: new Color("#0A84FF"),
        tap: async () => {
          Pasteboard.copyString(JSON.stringify(store, null, 2));
          const al = new Alert();
          al.title = t(lang, "exportedMsg");
          al.addAction(t(lang, "ok"));
          await al.presentAlert();
        }
      },
      {
        title: t(lang, "exportFile"),
        color: new Color("#0A84FF"),
        tap: async () => {
          try {
            if (typeof DocumentPicker !== "undefined" && typeof DocumentPicker.exportString === "function") {
              await DocumentPicker.exportString(JSON.stringify(store, null, 2), "student-planner-export.json");
            } else {
              Pasteboard.copyString(JSON.stringify(store, null, 2));
              const al = new Alert();
              al.title = t(lang, "exportedMsg");
              al.addAction(t(lang, "ok"));
              await al.presentAlert();
            }
          } catch (e) {}
        }
      },
      {
        title: t(lang, "importFile"),
        color: new Color("#30D158"),
        tap: async () => {
          let text;
          try {
            text = await readPickedFile();
          } catch (e) {
            return;
          }
          await importAndReport(text, "importedMsg");
        }
      },
      {
        title: t(lang, "importClipboard"),
        color: new Color("#30D158"),
        tap: async () => {
          await importAndReport(Pasteboard.pasteString(), "importedMsg");
        }
      },
      {
        title: t(lang, "createBackup"),
        color: Color.white(),
        tap: async () => {
          createManualBackup(store);
          const al = new Alert();
          al.title = t(lang, "backupCreatedMsg");
          al.addAction(t(lang, "ok"));
          await al.presentAlert();
        }
      },
      {
        title: t(lang, "restoreBackup"),
        color: Color.white(),
        tap: async () => {
          if (!fm.fileExists(BACKUP_PATH)) {
            const al = new Alert();
            al.title = t(lang, "noBackupMsg");
            al.addAction(t(lang, "ok"));
            await al.presentAlert();
            return;
          }
          await importAndReport(fm.readString(BACKUP_PATH), "backupRestoredMsg");
        }
      },
      {
        title: t(lang, "runDiagnostics"),
        color: new Color("#FF9F0A"),
        tap: async () => {
          const report = runSelfDiagnostics();
          const al = new Alert();
          al.title = t(lang, "diagnosticsTitle");
          al.message = report;
          al.addAction(t(lang, "ok"));
          await al.presentAlert();
        }
      },
      {
        title: t(lang, "updateScript"),
        color: new Color("#0A84FF"),
        tap: async () => {
          const result = await updateScript({ force: true });
          const keys = { updated: "updateDone", current: "updateCurrent", disabled: "updateUnavailable" };
          const al = new Alert();
          al.title = t(lang, keys[result] || "updateFailed");
          al.addAction(t(lang, "ok"));
          await al.presentAlert();
        }
      },
      {
        title: t(lang, "rerunWizard"),
        color: new Color("#5E5CE6"),
        tap: () => {
          shouldExitToWizard = true;
        },
        dismiss: true
      },
      {
        title: t(lang, "newQuarter"),
        color: new Color("#FF9F0A"),
        tap: async () => {
          const al = new Alert();
          al.title = t(lang, "newQuarter");
          al.message = t(lang, "newQuarterConfirm");
          al.addDestructiveAction(t(lang, "newQuarterAction"));
          al.addCancelAction(t(lang, "cancel"));
          if ((await al.presentAlert()) !== 0) return;
          startNewQuarter(store, toISODate(now));
          saveStore(store);
          const done = new Alert();
          done.title = t(lang, "newQuarterDone");
          done.addAction(t(lang, "ok"));
          await done.presentAlert();
          render();
          table.reload();
        }
      },
      {
        title: t(lang, "factoryReset"),
        color: new Color("#FF453A"),
        tap: async () => {
          const al = new Alert();
          al.title = t(lang, "factoryReset");
          al.message = t(lang, "factoryResetConfirm");
          al.addDestructiveAction(t(lang, "confirm"));
          al.addCancelAction(t(lang, "cancel"));
          if ((await al.presentAlert()) === 0) {
            const fresh = createEmptyStore(toISODate(now), store.settings.language);
            Object.assign(store, fresh);
            saveStore(store);
            shouldExitToWizard = true;
          }
        },
        dismiss: true
      }
    ];

    for (const act of actions) {
      const r = new UITableRow();
      r.height = 46;
      r.dismissOnSelect = Boolean(act.dismiss);
      const c = r.addText(act.title);
      c.titleFont = Font.semiboldSystemFont(14);
      c.titleColor = act.color;
      r.onSelect = act.tap;
      table.addRow(r);
    }
  }

  render();
  await table.present(false);
  if (shouldExitToWizard && typeof triggerWizardCallback === "function") {
    await triggerWizardCallback();
  }
}

function markTaskDone(store, taskId, now = new Date()) {
  const task = (store.tasks || []).find(item => item.id === taskId);
  if (!task) return { ok: false, reason: "not_found" };
  if (task.done) return { ok: false, reason: "already", task };
  task.done = true;
  task.doneAt = toISODate(now);
  saveStore(store);
  return { ok: true, task };
}

async function openStatsSection(store, now) {
  const table = new UITable();
  table.showSeparators = true;

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;
    const use12h = store.settings.use12Hour;
    const stats = computeWeekStats(store, now);

    const h = new UITableRow();
    h.isHeader = true;
    h.height = 56;
    h.addText(
      `${t(lang, "statsWeekRecap")} · ${t(lang, "statsWeekNumber", stats.weekNumber)}`,
      `${formatWeekRangeLabel(stats.range, lang)} · ${stats.loadLabel}`
    );
    table.addRow(h);

    const summary = [
      [t(lang, "statsTasksDone"), t(lang, "statsOf", stats.doneThisWeek.length, stats.taskGoal)],
      [t(lang, "statsCompletion"), `${Math.round(stats.completionRate * 100)}%`],
      [t(lang, "statsExamsWeek"), `${stats.weekExams.length}${stats.weekAvg ? ` · ${t(lang, "statsAvg")} ${stats.weekAvg}` : ""}`],
      [t(lang, "statsLessons"), `${stats.lessonsTotal} · ${stats.hours.toFixed(1)}`],
      [t(lang, "statsLoad"), `${stats.loadPercent}% · ${stats.loadLabel}`],
      [t(lang, "statsStreak"), `${stats.streak}`],
      [t(lang, "statsBusiest"), stats.busiestDay ? `${I18N[lang].weekdaysFull[stats.busiestDay.date.getDay()]} · ${stats.busiestDay.lessons.length}` : "—"],
      [t(lang, "statsTopSubject"), stats.topSubject || "—"],
      [t(lang, "statsNextWeek"), t(lang, "statsNextWeekValue", stats.nextLessons, stats.nextExamsCount)]
    ];
    for (const [label, value] of summary) {
      const r = new UITableRow();
      r.height = 42;
      const c = r.addText(label, String(value));
      c.titleFont = Font.regularSystemFont(13.5);
      c.subtitleFont = Font.semiboldSystemFont(13);
      c.subtitleColor = new Color("#0A84FF");
      table.addRow(r);
    }

    const actions = [
      {
        title: t(lang, "statsTaskGoal"),
        sub: `${stats.taskGoal}`,
        tap: async () => {
          const raw = await promptTextInput(t(lang, "statsTaskGoal"), t(lang, "statsSetGoal"), "10", String(stats.taskGoal), lang);
          const n = Number(raw);
          if (Number.isFinite(n) && n >= 1 && n <= 100) {
            store.settings.weeklyTaskGoal = Math.round(n);
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "statsStudyGoal"),
        sub: `${store.settings.weeklyStudyGoalHours}`,
        tap: async () => {
          const raw = await promptTextInput(t(lang, "statsStudyGoal"), t(lang, "statsSetGoal"), "30", String(store.settings.weeklyStudyGoalHours), lang);
          const n = Number(raw);
          if (Number.isFinite(n) && n >= 1 && n <= 80) {
            store.settings.weeklyStudyGoalHours = Math.round(n);
            saveStore(store);
            render();
            table.reload();
          }
        }
      },
      {
        title: t(lang, "statsWeekendMode"),
        sub: t(lang, `statsWeekend${{ auto: "Auto", always: "Always", off: "Off" }[store.settings.weekendStats] || "Auto"}`),
        tap: () => {
          const order = ["auto", "always", "off"];
          const idx = order.indexOf(store.settings.weekendStats);
          store.settings.weekendStats = order[(idx + 1) % order.length];
          saveStore(store);
          render();
          table.reload();
        }
      }
    ];

    for (const act of actions) {
      const r = new UITableRow();
      r.height = 46;
      r.dismissOnSelect = false;
      const c = r.addText(act.title, act.sub);
      c.titleFont = Font.semiboldSystemFont(13.5);
      c.subtitleFont = Font.regularSystemFont(12);
      c.subtitleColor = new Color("#30D158");
      r.onSelect = act.tap;
      table.addRow(r);
    }

    const previewRow = new UITableRow();
    previewRow.height = 44;
    previewRow.dismissOnSelect = true;
    const pc = previewRow.addText(t(lang, "statsOpen"));
    pc.titleFont = Font.semiboldSystemFont(13.5);
    pc.titleColor = new Color("#FF9F0A");
    previewRow.onSelect = async () => {
      const w = renderWidget(store, now, "large");
      await w.presentLarge();
    };
    table.addRow(previewRow);
  }

  render();
  await table.present(false);
}

async function openMainMenu(store, now) {
  let openEditor = false;
  let launchPreview = false;

  const table = new UITable();
  table.showSeparators = true;

  function renderMain() {
    table.removeAllRows();
    const lang = store.settings.language;
    const targetDate = getDateByNavigationOffset(store, now, store.calendar.offset);
    const activeTasks = getActiveTasks(store);
    const { avg, upcoming } = getExamSummary(store, now);

    const header = new UITableRow();
    header.isHeader = true;
    header.height = 54;
    header.addText(
      `${store.profile.group || t(lang, "defaultPlannerTitle")} · ${formatFullDate(toISODate(targetDate), lang)}`,
      t(lang, "menuSubtitle")
    );
    table.addRow(header);

    const calRow = new UITableRow();
    calRow.height = 48;
    calRow.dismissOnSelect = false;
    const calCell = calRow.addText(t(lang, "secCalendarJump"), t(lang, "secCalendarJumpDesc"));
    calCell.titleFont = Font.boldSystemFont(14);
    calCell.titleColor = new Color("#30D158");
    calCell.subtitleFont = Font.regularSystemFont(11.5);
    calCell.subtitleColor = Color.gray();
    calRow.onSelect = async () => {
      try {
        const dp = new DatePicker();
        dp.initialDate = targetDate;
        const picked = await dp.pickDate();
        if (!picked) return;
        const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const targetMid = new Date(picked.getFullYear(), picked.getMonth(), picked.getDate());
        let steps = 0;
        const cursor = new Date(todayMid);
        const dir = targetMid >= todayMid ? 1 : -1;
        for (let guard = 0; guard < 365; guard++) {
          if ((dir === 1 && cursor >= targetMid) || (dir === -1 && cursor <= targetMid)) break;
          cursor.setDate(cursor.getDate() + dir);
          if (isDateSchoolDay(store, cursor)) steps += dir;
        }
        store.calendar.offset = steps;
        saveStore(store);
        renderMain();
        table.reload();
      } catch (e) {}
    };
    table.addRow(calRow);

    if (store.calendar.offset !== 0) {
      const resetRow = new UITableRow();
      resetRow.height = 40;
      resetRow.dismissOnSelect = false;
      const rc = resetRow.addText(t(lang, "returnToToday"));
      rc.titleFont = Font.semiboldSystemFont(13.5);
      rc.titleColor = new Color("#0A84FF");
      resetRow.onSelect = () => {
        store.calendar.offset = 0;
        saveStore(store);
        renderMain();
        table.reload();
      };
      table.addRow(resetRow);
    }

    const sections = [
      {
        title: t(lang, "secProfile"),
        sub: t(lang, "secProfileDesc"),
        tap: async () => { await openProfileSection(store); renderMain(); table.reload(); }
      },
      {
        title: t(lang, "secSchedule"),
        sub: t(lang, "secScheduleDesc"),
        tap: async () => { await openScheduleSection(store); renderMain(); table.reload(); }
      },
      {
        title: `${t(lang, "secTasks")} (${activeTasks.length})`,
        sub: t(lang, "secTasksDesc"),
        tap: async () => { await openTasksSection(store, now); renderMain(); table.reload(); }
      },
      {
        title: `${t(lang, "secExams")} (${upcoming.length})${avg ? ` · ${t(lang, "avgGradeShort", avg)}` : ""}`,
        sub: t(lang, "secExamsDesc"),
        tap: async () => { await openExamsSection(store, now); renderMain(); table.reload(); }
      },
      {
        title: t(lang, "statsTitle"),
        sub: t(lang, "statsSubtitle"),
        tap: async () => { await openStatsSection(store, now); renderMain(); table.reload(); }
      },
      {
        title: t(lang, "secReminders"),
        sub: reminderSummary(store, lang),
        tap: async () => { await openRemindersSection(store); renderMain(); table.reload(); }
      },
      {
        title: t(lang, "secPersonalization"),
        sub: t(lang, "secPersonalizationDesc"),
        tap: async () => { await openPersonalizationSection(store); renderMain(); table.reload(); }
      },
      {
        title: t(lang, "secData"),
        sub: t(lang, "secDataDesc"),
        tap: async () => {
          await openDataSection(store, now, async () => {
            await runSetupWizard(store);
          });
          renderMain();
          table.reload();
        }
      }
    ];

    for (const sec of sections) {
      const r = new UITableRow();
      r.height = 50;
      r.dismissOnSelect = false;
      const c = r.addText(sec.title, sec.sub);
      c.titleFont = Font.semiboldSystemFont(14.5);
      c.subtitleFont = Font.regularSystemFont(11.5);
      c.subtitleColor = Color.gray();
      r.onSelect = sec.tap;
      table.addRow(r);
    }

    const previewRow = new UITableRow();
    previewRow.height = 44;
    previewRow.dismissOnSelect = true;
    const pc = previewRow.addText(t(lang, "previewLargeBtn"));
    pc.titleFont = Font.semiboldSystemFont(14);
    pc.titleColor = new Color("#FF9F0A");
    previewRow.onSelect = () => { launchPreview = true; };
    table.addRow(previewRow);

    const closeRow = new UITableRow();
    closeRow.height = 50;
    closeRow.dismissOnSelect = true;
    const closeCell = closeRow.addText(t(lang, "applyAndClose"));
    closeCell.titleFont = Font.boldSystemFont(15.5);
    closeCell.titleColor = new Color("#30D158");
    table.addRow(closeRow);

    const codeRow = new UITableRow();
    codeRow.height = 40;
    codeRow.dismissOnSelect = true;
    const cdc = codeRow.addText(t(lang, "openCodeBtn"));
    cdc.titleFont = Font.regularSystemFont(13);
    cdc.titleColor = Color.gray();
    codeRow.onSelect = () => { openEditor = true; };
    table.addRow(codeRow);
  }

  renderMain();
  await table.present(false);

  if (launchPreview) {
    const previewWidget = renderWidget(store, now, "large");
    await previewWidget.presentLarge();
    return;
  }

  const w = renderWidget(store, now);
  Script.setWidget(w);
  if (!openEditor) App.close();
}

// ============================================================================
// BUILT-IN LOGIC DIAGNOSTICS & EDGE-CASE TEST SUITE
// ============================================================================

function runSelfDiagnostics() {
  const results = [];
  const assert = (label, cond) => results.push(`${cond ? "PASS" : "FAIL"} · ${label}`);

  const mock = migrateFromLegacyV1({
    tasks: [{ id: "t1", title: "Midnight Task", subject: "CCTV", dateISO: "2026-12-02", dueTime: "00:00", done: false }],
    exams: [{ id: "e1", subject: "Domótica", dateISO: "2026-12-10", grade: "8.5" }, { id: "e2", subject: "CCTV", dateISO: "2026-12-12", grade: "9.5" }],
    overrides: { "2026-12-03": { slots: { "1": { subject: "Taller Extra", room: "B-101" } } } }
  }, "2026-12-01", new Date(2026, 11, 1, 12, 0));

  const monBefore = new Date(2026, 10, 30, 10, 0, 0);
  const st1 = evaluateScheduleState(mock, monBefore, monBefore, true);
  assert("Mon 10:00 -> before_first (#1)", st1.mode === "before_first" && st1.lesson?.slot === 1);

  const monDuring = new Date(2026, 10, 30, 15, 30, 0);
  const st2 = evaluateScheduleState(mock, monDuring, monDuring, true);
  assert("Mon 15:30 -> in_lesson (#1)", st2.mode === "in_lesson" && st2.lesson?.slot === 1);

  const monBoundary = new Date(2026, 10, 30, 16, 5, 0);
  const st3 = evaluateScheduleState(mock, monBoundary, monBoundary, true);
  assert("Mon 16:05:00 -> boundary switches to #2", st3.mode === "in_lesson" && st3.lesson?.slot === 2);

  const monBreak = new Date(2026, 10, 30, 18, 0, 0);
  const st4 = evaluateScheduleState(mock, monBreak, monBreak, true);
  assert("Mon 18:00 -> break before #4", st4.mode === "break" && st4.lesson?.slot === 4);

  const tueNight = new Date(2026, 11, 1, 22, 0, 0);
  const st5 = evaluateScheduleState(mock, tueNight, tueNight, true);
  const night5 = shouldUseNightMode(mock, tueNight, st5, true);
  const next5 = findNextSchoolDate(mock, tueNight, tueNight.getHours() < 7);
  assert("Tue 22:00 -> night mode -> Wed", night5 && next5.date.getDay() === 3);

  const wedMorning = new Date(2026, 11, 2, 6, 30, 0);
  const st6 = evaluateScheduleState(mock, wedMorning, wedMorning, true);
  const night6 = shouldUseNightMode(mock, wedMorning, st6, true);
  const next6 = findNextSchoolDate(mock, wedMorning, wedMorning.getHours() < 7);
  assert("Wed 06:30 -> night mode -> TODAY (Wed)", night6 && next6.date.getDay() === 3);

  const sat = new Date(2026, 11, 5, 14, 0, 0);
  const st7 = evaluateScheduleState(mock, sat, sat, true);
  assert("Saturday -> day_off", st7.mode === "day_off");

  const tasks = getActiveTasks(mock);
  assert("Task 00:00 time preserved", tasks[0]?.dueTime === "00:00");

  const thu = new Date(2026, 11, 3, 12, 0, 0);
  const thuSched = getResolvedDaySchedule(mock, thu);
  assert("Future date override preserved", thuSched.lessons[0]?.subject === "Taller Extra");

  const exSum = getExamSummary(mock, tueNight);
  assert("Exam GPA calculation (9.0)", exSum.avg === "9.0");

  return results.join("\n");
}

// ============================================================================
// REMINDERS
// Local notifications before lessons, task deadlines and exams, all off until
// the person turns them on. A script only touches the notifications whose
// identifier starts with its own prefix, so other scripts keep theirs.
// ============================================================================

const REMINDER_PREFIX = `sp:${STATE_FILENAME.replace(/\.json$/i, "")}:`;
const REMINDER_LESSON_MINUTES = [0, 5, 10, 15];
// iOS keeps at most 64 waiting notifications for Scriptable, shared by all scripts.
const REMINDER_LIMIT = 30;
const REMINDER_LESSON_DAYS = 3;
const REMINDER_HORIZON_MS = 14 * 24 * 60 * 60 * 1000;
const REMINDER_EVENING_HOUR = 19;

function sanitizeReminderSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  return {
    lessons: REMINDER_LESSON_MINUTES.includes(Number(source.lessons)) ? Number(source.lessons) : 0,
    tasks: source.tasks === true,
    exams: source.exams === true
  };
}

function remindersEnabled(settings) {
  return settings.lessons > 0 || settings.tasks || settings.exams;
}

// A changed time or text gives a new identifier, so the old reminder is replaced.
function reminderHash(text) {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

function planReminders(store, now) {
  const settings = sanitizeReminderSettings(store.settings.reminders);
  if (!remindersEnabled(settings)) return [];
  const lang = store.settings.language;
  const use12h = store.settings.use12Hour;
  const nowMs = now.getTime();
  const plans = [];
  const add = (kind, date, title, body) => {
    const at = date.getTime();
    if (!Number.isFinite(at) || at <= nowMs || at > nowMs + REMINDER_HORIZON_MS) return;
    plans.push({ id: `${REMINDER_PREFIX}${kind}:${reminderHash(`${at}|${title}|${body}`)}`, at, title, body });
  };

  if (settings.lessons > 0) {
    for (let offset = 0; offset < REMINDER_LESSON_DAYS; offset++) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
      for (const lesson of getResolvedDaySchedule(store, day).lessons) {
        const { h, m } = parseHHMM(lesson.start, 8, 0);
        add("lesson",
          new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m - settings.lessons),
          t(lang, "notifLesson", lesson.subject, settings.lessons),
          t(lang, "notifLessonBody", formatTimeDisplay(lesson.start, use12h), lesson.room));
      }
    }
  }

  if (settings.tasks) {
    for (const task of getActiveTasks(store)) {
      const due = new Date(task.dueTimestamp);
      // A task without a time is kept with 23:59.
      const untimed = task.dueTime === "23:59";
      add("task",
        untimed
          ? new Date(due.getFullYear(), due.getMonth(), due.getDate() - 1, REMINDER_EVENING_HOUR, 0)
          : new Date(task.dueTimestamp - 60 * 60 * 1000),
        t(lang, "notifTask", task.title),
        untimed ? t(lang, "notifTaskTomorrow", task.subject) : t(lang, "notifTaskAt", formatTimeDisplay(task.dueTime, use12h), task.subject));
    }
  }

  if (settings.exams) {
    for (const exam of getExamSummary(store, now).upcoming) {
      const day = parseISODate(exam.dateISO);
      add("exam",
        new Date(day.getFullYear(), day.getMonth(), day.getDate() - 1, REMINDER_EVENING_HOUR, 0),
        t(lang, "notifExam", exam.subject),
        t(lang, "notifExamBody", exam.topic));
    }
  }

  const seen = new Set();
  return plans
    .filter(plan => !seen.has(plan.id) && seen.add(plan.id))
    .sort((a, b) => a.at - b.at)
    .slice(0, REMINDER_LIMIT);
}

// Brings this script's waiting notifications in line with the plan.
// Returns "off", "ok" or "failed" and never throws: a widget must still show.
async function syncReminders(store, now) {
  try {
    if (typeof Notification === "undefined") return "failed";
    const plans = planReminders(store, now);
    const pending = await Notification.allPending();
    const ours = (Array.isArray(pending) ? pending : [])
      .map(item => item && item.identifier)
      .filter(id => typeof id === "string" && id.startsWith(REMINDER_PREFIX));
    const wanted = new Set(plans.map(plan => plan.id));
    const stale = ours.filter(id => !wanted.has(id));
    if (stale.length) await Notification.removePending(stale);
    const waiting = new Set(ours);
    for (const plan of plans) {
      if (waiting.has(plan.id)) continue;
      const notification = new Notification();
      notification.identifier = plan.id;
      notification.threadIdentifier = REMINDER_PREFIX;
      notification.title = plan.title;
      notification.body = plan.body;
      notification.sound = "default";
      notification.setTriggerDate(new Date(plan.at));
      await notification.schedule();
    }
    return plans.length ? "ok" : "off";
  } catch (e) {
    return "failed";
  }
}

function reminderSummary(store, lang) {
  const settings = sanitizeReminderSettings(store.settings.reminders);
  if (!remindersEnabled(settings)) return t(lang, "secRemindersDesc");
  const parts = [];
  if (settings.lessons > 0) parts.push(`${t(lang, "remindLessons")}: ${t(lang, "remindMinutes", settings.lessons)}`);
  if (settings.tasks) parts.push(t(lang, "remindTasks"));
  if (settings.exams) parts.push(t(lang, "remindExams"));
  return `✓ ${parts.join(" · ")}`;
}

async function openRemindersSection(store) {
  const table = new UITable();
  table.showSeparators = true;

  async function apply(change) {
    const lang = store.settings.language;
    store.settings.reminders = sanitizeReminderSettings({ ...store.settings.reminders, ...change });
    saveStore(store);
    // The first notification asks iOS for permission, so it happens right away.
    const status = await syncReminders(store, new Date());
    if (status === "failed" && remindersEnabled(store.settings.reminders)) {
      const al = new Alert();
      al.title = t(lang, "secReminders");
      al.message = t(lang, "remindFailed");
      al.addAction(t(lang, "ok"));
      await al.presentAlert();
    }
    render();
    table.reload();
  }

  function render() {
    table.removeAllRows();
    const lang = store.settings.language;
    const settings = sanitizeReminderSettings(store.settings.reminders);

    const h = new UITableRow();
    h.isHeader = true;
    h.height = 48;
    h.addText(t(lang, "secReminders"), t(lang, "secRemindersDesc"));
    table.addRow(h);

    const onOff = on => t(lang, on ? "remindOn" : "remindOff");
    const items = [
      {
        title: t(lang, "remindLessons"),
        sub: settings.lessons > 0 ? t(lang, "remindMinutes", settings.lessons) : t(lang, "remindOff"),
        tap: async () => {
          const al = new Alert();
          al.title = t(lang, "remindLessons");
          for (const minutes of REMINDER_LESSON_MINUTES) {
            al.addAction(minutes > 0 ? t(lang, "remindMinutes", minutes) : t(lang, "remindOff"));
          }
          al.addCancelAction(t(lang, "cancel"));
          const index = await al.presentSheet();
          if (index >= 0) await apply({ lessons: REMINDER_LESSON_MINUTES[index] });
        }
      },
      {
        title: t(lang, "remindTasks"),
        sub: `${onOff(settings.tasks)} · ${t(lang, "remindTasksHint")}`,
        tap: async () => apply({ tasks: !settings.tasks })
      },
      {
        title: t(lang, "remindExams"),
        sub: `${onOff(settings.exams)} · ${t(lang, "remindExamsHint")}`,
        tap: async () => apply({ exams: !settings.exams })
      },
      {
        title: t(lang, "remindHelpTitle"),
        sub: "Scriptable",
        tap: async () => {
          const al = new Alert();
          al.title = t(lang, "remindHelpTitle");
          al.message = t(lang, "remindHelp");
          al.addAction(t(lang, "ok"));
          await al.presentAlert();
        }
      }
    ];

    for (const it of items) {
      const r = new UITableRow();
      r.height = 52;
      r.dismissOnSelect = false;
      const c = r.addText(it.title, it.sub);
      c.titleFont = Font.semiboldSystemFont(14);
      c.subtitleFont = Font.regularSystemFont(12);
      c.subtitleColor = new Color("#0A84FF");
      r.onSelect = it.tap;
      table.addRow(r);
    }
  }

  render();
  await table.present(false);
}

// ============================================================================
// SELF-UPDATE
// A newer script from the bot's server replaces this file. The timetable,
// tasks and grades live in their own files, so they stay as they are.
// ============================================================================

// Built from parts: the whole text may appear only where the server and the phone expect it.
const SCRIPT_END_MARK = "// __STUDENT_PLANNER_" + "END__";
const SCRIPT_CONFIG_MARK = "/*__USER_" + "CONFIG__*/ null";
const BUILD_PATTERN = /^[0-9a-f]{12,64}$/;
const UPDATE_STATE_PATH = fm.joinPath(LIB_DIR, STATE_FILENAME.replace(/\.json$/i, "-update.json"));
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;
const UPDATE_RETRY_MS = 60 * 60 * 1000;
// A widget run has about 30 s in all; in the app there is time to wait for a
// sleeping free server, which can take close to a minute to wake up.
const UPDATE_TIMEOUT_S = 10;
const UPDATE_TIMEOUT_IN_APP_S = 45;
const MIN_SCRIPT_CHARS = 20000;
const MAX_SCRIPT_CHARS = 4000000;
let updateInFlight = null;

function updatesEnabled() {
  return BUILD_PATTERN.test(SCRIPT_BUILD) && /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(UPDATE_ORIGIN);
}

function readUpdateState() {
  try {
    if (!fm.fileExists(UPDATE_STATE_PATH)) return {};
    const parsed = JSON.parse(fm.readString(UPDATE_STATE_PATH));
    return isRecord(parsed) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function writeUpdateState(state) {
  try {
    fm.writeString(UPDATE_STATE_PATH, JSON.stringify(state));
  } catch (e) {}
}

// A clock moved back makes a check due at once.
function isUpdateCheckDue(state, nowMs) {
  const checked = Number(state.checkedAt) || 0;
  const failed = Number(state.failedAt) || 0;
  if (checked > nowMs || failed > nowMs) return true;
  if (failed > checked) return nowMs - failed >= UPDATE_RETRY_MS;
  return nowMs - checked >= UPDATE_CHECK_MS;
}

async function loadUpdateText(path) {
  const req = new Request(`${UPDATE_ORIGIN}${path}`);
  req.timeoutInterval = config.runsInWidget ? UPDATE_TIMEOUT_S : UPDATE_TIMEOUT_IN_APP_S;
  const text = await req.loadString();
  const status = req.response ? req.response.statusCode : 0;
  if (status !== 200 || typeof text !== "string") throw new Error(`Update request failed: ${status}`);
  return text;
}

// The new code with this script's timetable put in, or null when the download
// is cut off, is not this planner or is the version that already runs.
function prepareUpdatedScript(code) {
  if (typeof code !== "string" || code.length < MIN_SCRIPT_CHARS || code.length > MAX_SCRIPT_CHARS) return null;
  if (!code.startsWith("// Variables used by Scriptable.") || !code.trimEnd().endsWith(SCRIPT_END_MARK)) return null;
  if (code.split(SCRIPT_CONFIG_MARK).length !== 2) return null;
  const build = (code.match(/^const SCRIPT_BUILD = "([0-9a-f]{12,64})";\r?$/m) || [])[1];
  if (!build || build === SCRIPT_BUILD) return null;
  // The escaping the bot uses, so no text in the timetable can end the code early.
  const preset = EMBEDDED_PRESET_JSON
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return { build, code: code.replace(SCRIPT_CONFIG_MARK, () => preset) };
}

// The script file sits in iCloud Drive when Scriptable syncs with iCloud.
function scriptFiles() {
  const local = FileManager.local();
  try {
    if (local.isFileStoredIniCloud(module.filename)) return FileManager.iCloud();
  } catch (e) {}
  return local;
}

// Results: "disabled", "skipped", "current", "updated" or "failed".
async function runScriptUpdate(force) {
  if (!updatesEnabled()) return "disabled";
  const nowMs = Date.now();
  const state = readUpdateState();
  if (!force && !isUpdateCheckDue(state, nowMs)) return "skipped";
  try {
    const info = JSON.parse(await loadUpdateText("/script/version"));
    const latest = isRecord(info) && typeof info.build === "string" ? info.build : "";
    if (!BUILD_PATTERN.test(latest)) throw new Error("Unexpected version answer");
    if (latest === SCRIPT_BUILD) {
      writeUpdateState({ ...state, checkedAt: nowMs, failedAt: 0 });
      return "current";
    }
    const prepared = prepareUpdatedScript(await loadUpdateText("/script/latest.js"));
    if (!prepared) throw new Error("Unexpected script");
    scriptFiles().writeString(module.filename, prepared.code);
    writeUpdateState({ checkedAt: nowMs, failedAt: 0, updatedTo: prepared.build, noticeShown: false });
    return "updated";
  } catch (e) {
    writeUpdateState({ ...state, failedAt: nowMs });
    return "failed";
  }
}

// One check at a time: a check started while another runs gets its result.
function updateScript({ force = false } = {}) {
  if (!updateInFlight) {
    updateInFlight = runScriptUpdate(force).finally(() => {
      updateInFlight = null;
    });
  }
  return updateInFlight;
}

// Once, on the first start of a new version in the app.
async function showUpdateNotice(lang) {
  const state = readUpdateState();
  if (state.updatedTo !== SCRIPT_BUILD || state.noticeShown) return;
  writeUpdateState({ ...state, noticeShown: true });
  const al = new Alert();
  al.title = t(lang, "updatedNotice");
  al.addAction(t(lang, "ok"));
  try {
    await al.presentAlert();
  } catch (e) {}
}

// ============================================================================
// WIDGET STYLE FROM THE BOT & CAR BACKGROUNDS
// ============================================================================
// The timetable lives only on this phone. The look (theme + tweaks) the person picks in
// the bot is kept on the server under a link token and comes over by itself; a style
// change never asks for the timetable again and never touches it.

const STYLE_SYNC_MS = 30 * 60 * 1000;
const STYLE_TIMEOUT_S = 8;
const STYLE_TIMEOUT_IN_APP_S = 20;
const MAX_BG_BYTES = 2 * 1024 * 1024;
const BG_CACHE_DIR = fm.joinPath(LIB_DIR, "student-planner-bg-cache");
const STYLE_SPLIT_BACKUP_PATH = fm.joinPath(LIB_DIR, STATE_FILENAME.replace(/\.json$/i, "-before-style-split.json"));
const CLASSIC_THEME_IDS = [
  "system", "minimal_light", "minimal_dark", "oled", "swiss_grid", "paper",
  "latte", "sakura", "mint", "cyber", "matrix", "rgb_gamer", "nord",
  "aurora", "sunset", "ocean", "solaris", "light", "dark", "graphite"
];

function styleOriginReady() {
  return /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(UPDATE_ORIGIN);
}

// One copy of the saved data, made once by the first version that keeps the style apart.
function ensureStyleSplitBackup() {
  try {
    if (fm.fileExists(STATE_PATH) && !fm.fileExists(STYLE_SPLIT_BACKUP_PATH)) {
      fm.writeString(STYLE_SPLIT_BACKUP_PATH, fm.readString(STATE_PATH));
    }
  } catch (e) {}
}

// A new file name in the pack means a new picture, so the cache needs no version of its own.
function bgCachePath(preset) {
  return fm.joinPath(BG_CACHE_DIR, preset.file.replace(/^bg\//, ""));
}

function readCachedBgPreset(preset) {
  try {
    const path = bgCachePath(preset);
    if (fm.fileExists(path)) return fm.readImage(path);
  } catch (e) {}
  return null;
}

// Downloads the car picture once; every later run, offline too, reads the local copy.
// true when a new picture was saved.
async function ensureBgPreset(settings) {
  const res = resolveCatalogTheme(CATALOG, settings.theme, settings.styleTweaks);
  if (!res || !res.bgPreset || !styleOriginReady()) return false;
  const path = bgCachePath(res.bgPreset);
  try {
    if (fm.fileExists(path)) return false;
    const req = new Request(`${UPDATE_ORIGIN}/${res.bgPreset.file}`);
    req.timeoutInterval = config.runsInWidget ? STYLE_TIMEOUT_S : STYLE_TIMEOUT_IN_APP_S;
    const data = await req.load();
    const status = req.response ? req.response.statusCode : 0;
    if (status !== 200 || !data) return false;
    const size = data.getBytes().length;
    if (size < 1024 || size > MAX_BG_BYTES) return false;
    const image = Image.fromData(data);
    if (!image || !image.size || image.size.width < 64 || image.size.height < 64) return false;
    if (!fm.fileExists(BG_CACHE_DIR)) fm.createDirectory(BG_CACHE_DIR, true);
    fm.write(path, data);
    return true;
  } catch (e) {
    return false;
  }
}

// A choice made on the phone wins over an older one from the bot.
function markLocalStyleEdit(store) {
  if (store.settings.styleSync) store.settings.styleSync.localAt = Date.now();
}

// The bot's style when it is newer than this phone's; the timetable is not touched.
function applyRemoteStyle(store, answer) {
  const sync = store.settings.styleSync;
  if (!sync || !isRecord(answer) || answer.ok !== true || !isRecord(answer.style)) return false;
  const updatedAt = Number(answer.updatedAt);
  if (!Number.isFinite(updatedAt) || updatedAt <= Math.max(sync.appliedAt || 0, sync.localAt || 0)) return false;
  const theme = answer.style.theme;
  if (!CLASSIC_THEME_IDS.includes(theme) && !isCatalogTheme(CATALOG, theme)) return false;
  store.settings.theme = theme;
  store.settings.styleTweaks = sanitizeStyleTweaks(answer.style.tweaks, CATALOG);
  sync.appliedAt = Math.trunc(updatedAt);
  return true;
}

// Results: "skipped", "same", "applied" or "failed".
async function syncWidgetStyle(store, { force = false } = {}) {
  const sync = store.settings.styleSync;
  if (!sync || !styleOriginReady()) return "skipped";
  const nowMs = Date.now();
  const checked = sync.checkedAt || 0;
  if (!force && checked <= nowMs && nowMs - checked < STYLE_SYNC_MS) return "skipped";
  let result = "failed";
  try {
    const req = new Request(`${UPDATE_ORIGIN}/api/widget-style/${encodeURIComponent(sync.token)}`);
    req.timeoutInterval = config.runsInWidget ? STYLE_TIMEOUT_S : STYLE_TIMEOUT_IN_APP_S;
    const text = await req.loadString();
    const status = req.response ? req.response.statusCode : 0;
    if (status === 200) result = applyRemoteStyle(store, JSON.parse(text)) ? "applied" : "same";
  } catch (e) {}
  sync.checkedAt = nowMs;
  try { saveStore(store); } catch (e) {}
  return result;
}

// true when the widget should be drawn again with a new style or picture.
async function refreshWidgetStyle(store, options = {}) {
  const result = await syncWidgetStyle(store, options);
  const fetched = await ensureBgPreset(store.settings);
  return result === "applied" || fetched;
}

// The bot's "🔄 Get the widget" link opens the script with ?styleToken=…
async function linkStyleFromBot(store, token) {
  const lang = store.settings.language;
  if (!STYLE_TOKEN.test(String(token || ""))) return;
  store.settings.styleSync = { token, appliedAt: 0, localAt: 0, checkedAt: 0 };
  saveStore(store);
  const result = await syncWidgetStyle(store, { force: true });
  await ensureBgPreset(store.settings);
  const al = new Alert();
  al.title = t(lang, result === "applied" || result === "same" ? "styleLinked" : "styleLinkFailed");
  al.addAction(t(lang, "ok"));
  try {
    await al.presentAlert();
  } catch (e) {}
}

// ============================================================================
// MAIN APPLICATION ROUTER
// ============================================================================

async function main() {
  const now = new Date();
  ensureStyleSplitBackup();
  const store = loadStore(now);
  const linkToken = args.queryParameters ? args.queryParameters.styleToken : null;

  const actionId = args.widgetAction?.id || args.queryParameters?.action || null;
  let openStatsAfter = false;
  let taskToast = null;
  if (actionId) {
    if (actionId === "prev") {
      store.calendar.offset -= 1;
      saveStore(store);
    } else if (actionId === "next") {
      store.calendar.offset += 1;
      saveStore(store);
    } else if (actionId === "today") {
      store.calendar.offset = 0;
      saveStore(store);
    } else if (actionId === "recap") {
      openStatsAfter = true;
    } else if (actionId.startsWith("done:")) {
      const result = markTaskDone(store, actionId.slice(5), now);
      if (!config.runsInWidget) {
        const lang = store.settings.language;
        const al = new Alert();
        al.title = result.ok ? t(lang, "statsTaskCompleted") : (result.reason === "already" ? t(lang, "statsTaskAlreadyDone") : t(lang, "statsNoTasks"));
        if (result.task) al.message = result.task.title;
        al.addAction(t(lang, "ok"));
        taskToast = al;
      }
    }
  }

  if (config.runsInWidget) {
    const widget = renderWidget(store, now);
    Script.setWidget(widget);
    // After the widget is ready, so a slow or sleeping server cannot hold it back.
    const [, , restyled] = await Promise.all([updateScript(), syncReminders(store, now), refreshWidgetStyle(store)]);
    // A new style from the bot (or the car picture, now cached) shows at once, not at the next refresh.
    if (restyled) Script.setWidget(renderWidget(store, new Date()));
    Script.complete();
    return;
  }

  if (linkToken) await linkStyleFromBot(store, linkToken);
  // The bot's style, checked at every start of the app; runs next to the menu.
  const styling = refreshWidgetStyle(store, { force: !linkToken });

  // Runs while the person uses the menu; awaited before the script ends.
  const updating = updateScript();
  await showUpdateNotice(store.settings.language);

  if (taskToast) {
    try { await taskToast.presentAlert(); } catch (e) {}
  }

  if (!store.isConfigured) {
    const done = await runSetupWizard(store);
    if (!done) {
      await Promise.all([updating, styling]);
      Script.complete();
      return;
    }
  }

  if (openStatsAfter) {
    await openStatsSection(store, now);
  }

  await openMainMenu(store, now);
  // Tasks, exams or the timetable may have changed in the menu.
  await syncReminders(store, new Date());
  await Promise.all([updating, styling]);
  Script.complete();
}

await main();
// __STUDENT_PLANNER_END__

"use strict";

// The catalog widget styles: one file (shared/widget-themes.json) read by the bot,
// the iPhone script, the Mini App and the Android app.
const fs = require("fs");
const vm = require("vm");
const { THEME_PACK_PATH, TEMPLATE_PATH } = require("../config");

const ENGINE_START = "// >>> THEME_ENGINE_START";
const ENGINE_END = "// <<< THEME_ENGINE_END";
// What the Mini App module exports from the engine block of template.js.
const ENGINE_EXPORTS = [
  "catalogPackOf", "catalogThemeIds", "isCatalogTheme", "sanitizeStyleTweaks", "resolveCatalogTheme",
  "catalogLayout", "catalogText", "catalogThemeName", "subjectIcon", "catalogClassicTokens",
  "catalogSurfaceOps", "catalogCardOps", "catalogDotsOps", "catalogDotsWidth", "catalogContrast", "catalogOver",
  "catalogGeometry", "catalogListCapacity", "catalogCardCapacity", "catalogMix", "catalogDayName"
];

let cachedPack = null;
let cachedEngine = null;

function stampOf(filePath) {
  const stat = fs.statSync(filePath);
  return `${stat.mtimeMs}:${stat.size}`;
}

/** The parsed pack and its exact text. Throws when the file is missing or broken. */
function loadThemePack() {
  const stamp = stampOf(THEME_PACK_PATH);
  if (cachedPack && cachedPack.stamp === stamp) return cachedPack;
  const text = fs.readFileSync(THEME_PACK_PATH, "utf8");
  const pack = JSON.parse(text);
  if (!pack || !Array.isArray(pack.themes) || !pack.themes.length) {
    throw new Error("widget-themes.json has no themes");
  }
  // Compact JSON: it goes into every generated script.
  const json = JSON.stringify(pack);
  cachedPack = { stamp, pack, json, ids: pack.themes.map(theme => String(theme.id)) };
  return cachedPack;
}

function catalogThemeIds() {
  try {
    return loadThemePack().ids;
  } catch (error) {
    console.error("Theme pack unavailable:", error.code || error.name);
    return [];
  }
}

/**
 * The engine block of template.js as an ES module for the Mini App previews, so the
 * phone and the preview draw with the very same code.
 */
function themeEngineModule() {
  const stamp = `${stampOf(TEMPLATE_PATH)}|${stampOf(THEME_PACK_PATH)}`;
  if (cachedEngine && cachedEngine.stamp === stamp) return cachedEngine.code;
  const template = fs.readFileSync(TEMPLATE_PATH, "utf8");
  const start = template.indexOf(ENGINE_START);
  const end = template.indexOf(ENGINE_END);
  if (start === -1 || end === -1 || end <= start) throw new Error("template.js is missing the theme engine block");
  const { json } = loadThemePack();
  const block = template.slice(start, end)
    .replace(/\/\*__THEME_PACK__\*\/\s*null/, () => json);
  const code = `${block}\nexport { THEME_PACK, ${ENGINE_EXPORTS.join(", ")} };\n`;
  cachedEngine = { stamp, code };
  return code;
}

/** Same rules as sanitizeStyleTweaks in template.js (the tests compare the two). */
function sanitizeStyleTweaks(raw) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  let accents = ["blue", "indigo", "emerald", "amber", "rose", "teal"];
  try {
    const fromPack = loadThemePack().pack.tweaks;
    if (fromPack && fromPack.accents) accents = Object.keys(fromPack.accents);
  } catch (_error) {
    // The classic accent list.
  }
  return {
    accent: accents.includes(source.accent) ? source.accent : "theme",
    glass: ["soft", "normal", "strong"].includes(source.glass) ? source.glass : "normal",
    compact: source.compact === true,
    frame: ["theme", "hairline", "none"].includes(source.frame) ? source.frame : "theme",
    texture: source.texture !== false
  };
}

/**
 * The same engine block as a plain object of functions, for the tests and the
 * golden file of the Android port (scripts/gen-theme-golden.js).
 */
function loadThemeEngine() {
  const code = themeEngineModule().replace(/\nexport \{[^}]*\};\n$/, "\n");
  const sandbox = {};
  vm.runInNewContext(`${code}\nglobalThis.__engine = { THEME_PACK, ${ENGINE_EXPORTS.join(", ")} };`, sandbox, {
    timeout: 2000
  });
  return sandbox.__engine;
}

module.exports = { loadThemePack, catalogThemeIds, themeEngineModule, loadThemeEngine, sanitizeStyleTweaks, ENGINE_EXPORTS };

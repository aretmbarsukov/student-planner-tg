"use strict";

const fs = require("fs");
const crypto = require("crypto");
const { TEMPLATE_PATH, CONFIG_MARKER, BUILD_MARKER, ORIGIN_MARKER, THEME_PACK_MARKER, WEBAPP_URL } = require("../config");
const { normalizeConfig } = require("./normalize");
const { loadThemePack } = require("./themes");
const { jsonForInlineScript } = require("../utils/strings");

const MARKERS = [
  [CONFIG_MARKER, "/*__USER_CONFIG__*/ null"],
  [BUILD_MARKER, "/*__SCRIPT_BUILD__*/ \"dev\""],
  [ORIGIN_MARKER, "/*__UPDATE_ORIGIN__*/ \"\""],
  [THEME_PACK_MARKER, "/*__THEME_PACK__*/ null"]
];

let cachedTemplate = null;

// The build is the hash of template.js, so every change of the script reaches
// the phones that run an older one. The text keeps the timetable marker: a
// phone puts its own timetable there when it updates itself.
// The catalog styles go in too, and count in the build: a new style reaches the phones
// like any other change of the script.
async function loadTemplate() {
  const stat = await fs.promises.stat(TEMPLATE_PATH);
  const themes = loadThemePack();
  if (cachedTemplate && cachedTemplate.mtimeMs === stat.mtimeMs && cachedTemplate.size === stat.size &&
      cachedTemplate.themeStamp === themes.stamp) {
    return cachedTemplate;
  }
  const text = await fs.promises.readFile(TEMPLATE_PATH, "utf8");
  for (const [marker, name] of MARKERS) {
    if (!marker.test(text)) throw new Error(`template.js is missing the ${name} marker`);
  }
  const build = crypto.createHash("sha256").update(text).update("\n").update(themes.json).digest("hex").slice(0, 16);
  const code = text
    .replace(BUILD_MARKER, () => JSON.stringify(build))
    .replace(ORIGIN_MARKER, () => JSON.stringify(WEBAPP_URL))
    .replace(THEME_PACK_MARKER, () => jsonForInlineScript(themes.pack));
  cachedTemplate = { mtimeMs: stat.mtimeMs, size: stat.size, themeStamp: themes.stamp, build, code };
  return cachedTemplate;
}

// The script phones download from /script/latest.js.
async function latestScript() {
  const { build, code } = await loadTemplate();
  return { build, code };
}

async function buildScript(config, lang) {
  const normalized = normalizeConfig(config, lang);
  normalized.presetId = String(Date.now());
  const { code: template } = await loadTemplate();
  // jsonForInlineScript escapes <, >, &, U+2028 and U+2029 so the serialized
  // config cannot break out of the JavaScript context or inject HTML.
  const json = jsonForInlineScript(normalized);
  const code = template.replace(CONFIG_MARKER, () => json);
  return { code, normalized };
}

// Calls `outside(char, index)` for every character that is not inside a JSON
// string; it returns what to keep and may move on by returning a new index.
function rewriteOutsideStrings(text, outside) {
  let result = "";
  let inString = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      result += char;
      if (char === "\\" && index + 1 < text.length) result += text[++index];
      else if (char === "\"") inString = false;
    } else if (char === "\"") {
      inString = true;
      result += char;
    } else {
      const { keep, next = index } = outside(char, index);
      result += keep;
      index = next;
    }
  }
  return result;
}

// AI chats sometimes add comments or a comma before } or ]. Removes both, but
// never inside a string.
function withoutCommentsAndTrailingCommas(text) {
  const withoutComments = rewriteOutsideStrings(text, (char, index) => {
    if (char === "/" && text[index + 1] === "/") {
      const end = text.indexOf("\n", index);
      return { keep: "\n", next: end === -1 ? text.length : end };
    }
    if (char === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      return { keep: " ", next: end === -1 ? text.length : end + 1 };
    }
    return { keep: char };
  });
  return rewriteOutsideStrings(withoutComments, (char, index) => {
    if (char !== ",") return { keep: char };
    let next = index + 1;
    while (next < withoutComments.length && /\s/.test(withoutComments[next])) next++;
    return { keep: withoutComments[next] === "}" || withoutComments[next] === "]" ? "" : char };
  });
}

function extractJson(text) {
  let candidate = String(text || "").trim();
  const fenced = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidate = fenced[1].trim();
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) throw new Error("No JSON object found");
  candidate = candidate.slice(first, last + 1);
  try {
    return JSON.parse(candidate);
  } catch (error) {
    try {
      return JSON.parse(withoutCommentsAndTrailingCommas(candidate));
    } catch {
      throw error;
    }
  }
}

module.exports = { buildScript, latestScript, extractJson };

"use strict";

const fs = require("fs");
const { TEMPLATE_PATH, CONFIG_MARKER } = require("../config");
const { normalizeConfig } = require("./normalize");
const { jsonForInlineScript } = require("../utils/strings");

async function buildScript(config, lang) {
  const normalized = normalizeConfig(config, lang);
  normalized.presetId = String(Date.now());
  const template = await fs.promises.readFile(TEMPLATE_PATH, "utf8");
  if (!CONFIG_MARKER.test(template)) {
    throw new Error("template.js is missing the /*__USER_CONFIG__*/ null marker");
  }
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

module.exports = { buildScript, extractJson };

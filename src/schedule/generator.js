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

function extractJson(text) {
  let candidate = String(text || "").trim();
  const fenced = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidate = fenced[1].trim();
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) throw new Error("No JSON object found");
  candidate = candidate.slice(first, last + 1);
  return JSON.parse(candidate);
}

module.exports = { buildScript, extractJson };

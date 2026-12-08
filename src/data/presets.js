"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DATA_DIR, MAX_PRESET_BYTES } = require("../config");

const PRESET_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PRESETS_DIR = path.join(DATA_DIR, "presets");
const MAX_PRESETS_IN_MEMORY = 500;
const sharedPresets = new Map();

function saveSharedPreset(configJson) {
  if (typeof configJson !== "string" || configJson.length > MAX_PRESET_BYTES) {
    throw new Error("Preset is too large");
  }
  // 128 bits of entropy: share links are bearer tokens for personal data.
  const id = crypto.randomBytes(16).toString("base64url");
  sharedPresets.set(id, { json: configJson, createdAt: Date.now() });
  if (sharedPresets.size > MAX_PRESETS_IN_MEMORY) {
    const oldestKey = sharedPresets.keys().next().value;
    if (oldestKey) sharedPresets.delete(oldestKey);
  }
  try {
    fs.mkdirSync(PRESETS_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(PRESETS_DIR, `${id}.json`), configJson, {
      encoding: "utf8",
      mode: 0o600
    });
  } catch (error) {
    console.warn("Could not persist preset file:", error.message);
  }
  return id;
}

function loadSharedPreset(id) {
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(String(id || ""))) return null;
  const cached = sharedPresets.get(id);
  if (cached && Date.now() - cached.createdAt < PRESET_TTL_MS) return cached.json;
  try {
    const filePath = path.join(PRESETS_DIR, `${id}.json`);
    const stat = fs.statSync(filePath);
    if (Date.now() - stat.mtimeMs > PRESET_TTL_MS) {
      fs.unlinkSync(filePath);
      sharedPresets.delete(id);
      return null;
    }
    const json = fs.readFileSync(filePath, "utf8");
    sharedPresets.set(id, { json, createdAt: stat.mtimeMs });
    return json;
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn("Could not read preset file:", error.message);
    }
  }
  return null;
}

module.exports = { PRESET_TTL_MS, saveSharedPreset, loadSharedPreset };

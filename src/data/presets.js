"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { DATA_DIR, MAX_PRESET_BYTES } = require("../config");

const PRESET_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PRESETS_DIR = path.join(DATA_DIR, "presets");
const MAX_PRESETS_IN_MEMORY = 500;
// Share links hold personal timetables: keep the folder bounded even on a disk that
// never restarts (VPS, Railway volume).
const MAX_PRESET_FILES = 2000;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const PRESET_FILE = /^[A-Za-z0-9_-]{4,32}\.json$/;
const sharedPresets = new Map();

// The file path holds the id, which is a bearer secret: log the error code only.
function warn(message, error) {
  console.warn(message, (error && error.code) || "error");
}

function remember(id, entry) {
  sharedPresets.delete(id);
  sharedPresets.set(id, entry);
  while (sharedPresets.size > MAX_PRESETS_IN_MEMORY) {
    sharedPresets.delete(sharedPresets.keys().next().value);
  }
}

function saveSharedPreset(configJson) {
  if (typeof configJson !== "string" || configJson.length > MAX_PRESET_BYTES) {
    throw new Error("Preset is too large");
  }
  // 128 bits of entropy: share links are bearer tokens for personal data.
  const id = crypto.randomBytes(16).toString("base64url");
  storePreset(id, configJson);
  return id;
}

/** Takes over a link made by the bot on another host; false when it is not valid. */
function importSharedPreset(preset) {
  const { id, json } = preset || {};
  if (!/^[A-Za-z0-9_-]{22}$/.test(String(id || "")) || typeof json !== "string" || json.length > MAX_PRESET_BYTES) return false;
  try {
    const config = JSON.parse(json);
    if (!config || typeof config !== "object" || Array.isArray(config)) return false;
  } catch {
    return false;
  }
  storePreset(id, json);
  return true;
}

function storePreset(id, configJson) {
  remember(id, { json: configJson, createdAt: Date.now() });
  try {
    fs.mkdirSync(PRESETS_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(PRESETS_DIR, `${id}.json`), configJson, {
      encoding: "utf8",
      mode: 0o600
    });
  } catch (error) {
    warn("Could not persist preset file:", error);
  }
}

function loadSharedPreset(id) {
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(String(id || ""))) return null;
  const cached = sharedPresets.get(id);
  if (cached && Date.now() - cached.createdAt < PRESET_TTL_MS) return cached.json;
  if (cached) sharedPresets.delete(id);
  try {
    const filePath = path.join(PRESETS_DIR, `${id}.json`);
    const stat = fs.statSync(filePath);
    if (Date.now() - stat.mtimeMs > PRESET_TTL_MS) {
      fs.unlinkSync(filePath);
      return null;
    }
    const json = fs.readFileSync(filePath, "utf8");
    remember(id, { json, createdAt: stat.mtimeMs });
    return json;
  } catch (error) {
    if (error.code !== "ENOENT") warn("Could not read preset file:", error);
  }
  return null;
}

/**
 * Deletes expired share links, then the oldest ones above MAX_PRESET_FILES.
 * Returns how many files were removed.
 */
function sweepPresets(now = Date.now()) {
  let names;
  try {
    names = fs.readdirSync(PRESETS_DIR).filter(name => PRESET_FILE.test(name));
  } catch (error) {
    if (error.code !== "ENOENT") warn("Could not list preset files:", error);
    return 0;
  }
  const files = [];
  for (const name of names) {
    try {
      files.push({ name, mtimeMs: fs.statSync(path.join(PRESETS_DIR, name)).mtimeMs });
    } catch (_error) {
      // Removed meanwhile.
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  let removed = 0;
  files.forEach((file, index) => {
    if (now - file.mtimeMs <= PRESET_TTL_MS && index < MAX_PRESET_FILES) return;
    try {
      fs.unlinkSync(path.join(PRESETS_DIR, file.name));
      sharedPresets.delete(file.name.slice(0, -".json".length));
      removed += 1;
    } catch (error) {
      if (error.code !== "ENOENT") warn("Could not delete preset file:", error);
    }
  });
  for (const [id, entry] of sharedPresets) {
    if (now - entry.createdAt > PRESET_TTL_MS) sharedPresets.delete(id);
  }
  return removed;
}

/** Sweeps now and then every hour; the timer never keeps the process alive. */
function startPresetSweeper() {
  sweepPresets();
  const timer = setInterval(() => sweepPresets(), SWEEP_INTERVAL_MS);
  timer.unref();
  return timer;
}

module.exports = {
  PRESET_TTL_MS,
  MAX_PRESET_FILES,
  PRESETS_DIR,
  saveSharedPreset,
  importSharedPreset,
  loadSharedPreset,
  sweepPresets,
  startPresetSweeper
};

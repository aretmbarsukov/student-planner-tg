"use strict";

// The look of each person's widget (user_widget_style), kept apart from the
// timetable. The server never holds the timetable: it stays on the phone. Here
// is only the style picked in the bot or the Mini App and a link token by which
// the widget fetches it, so changing the look never asks for the timetable again.

const crypto = require("crypto");
const path = require("path");
const fs = require("fs");
const { USERS_PATH } = require("../config");
const { saveJsonFile } = require("../utils/jsonFile");
const { nextUpdateTime, mergeRecords, validTime } = require("../utils/records");
const { widgetThemeIds, sanitizeStyleTweaks } = require("../schedule/themes");

// 128 bits, base64url: the token is a bearer link, so it must not be guessable.
const TOKEN_BYTES = 16;
const TOKEN = /^[A-Za-z0-9_-]{22,64}$/;
const USER_ID = /^[1-9][0-9]{0,15}$/;
// Bounds the file and the saved copy in Telegram (a record is about 300 bytes).
const MAX_RECORDS = 20000;

const stylesPath = path.join(path.dirname(USERS_PATH), "widget-styles.json");
let changeListener = null;
let tokenIndex = null;

function onWidgetStylesChanged(listener) {
  changeListener = listener;
}

function readWidgetStyles() {
  try {
    const records = JSON.parse(fs.readFileSync(stylesPath, "utf8"));
    return Array.isArray(records) ? records : [];
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Could not read the widget styles:", error.name);
    return [];
  }
}

function saveRecords(records) {
  const byChange = (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  saveJsonFile(stylesPath, [...records].sort(byChange).slice(0, MAX_RECORDS));
  tokenIndex = null;
}

function writeRecords(records) {
  saveRecords(records);
  if (changeListener) changeListener();
}

/** { theme, tweaks } with a known theme, or null. */
function sanitizeStyle(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const theme = typeof raw.theme === "string" ? raw.theme : "";
  if (!widgetThemeIds().includes(theme)) return null;
  return { theme, tweaks: sanitizeStyleTweaks(raw.tweaks) };
}

function sanitizeRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id);
  if (!USER_ID.test(id) || !TOKEN.test(String(raw.token))) return null;
  const updatedAt = validTime(raw.updatedAt);
  if (!updatedAt) return null;
  // A record may hold a token only: the person linked the widget before picking a style.
  const style = raw.style == null ? null : sanitizeStyle(raw.style);
  if (raw.style != null && !style) return null;
  return { id, token: String(raw.token), style, updatedAt };
}

function findRecord(records, userId) {
  const id = String(userId);
  return USER_ID.test(id) ? records.find(record => record.id === id) || null : null;
}

/** The person's saved style and token, or null. */
function getWidgetStyle(userId) {
  const record = findRecord(readWidgetStyles(), userId);
  return record ? sanitizeRecord(record) : null;
}

/** The token that links a widget to this person's style; made once and kept. */
function ensureStyleToken(userId) {
  const id = String(userId);
  if (!USER_ID.test(id)) return null;
  const records = readWidgetStyles();
  const current = findRecord(records, id);
  if (current && TOKEN.test(String(current.token))) return current.token;
  const token = crypto.randomBytes(TOKEN_BYTES).toString("base64url");
  const record = { id, token, style: current ? current.style || null : null, updatedAt: new Date().toISOString() };
  writeRecords([record, ...records.filter(item => item.id !== id)]);
  return token;
}

/**
 * Saves only the look; the timetable is not touched. Saving the same style again
 * changes nothing (a double tap), so a widget never redraws for nothing.
 * Returns { ok, changed, record } or { ok: false, error }.
 */
function saveWidgetStyle(userId, rawStyle) {
  const id = String(userId);
  if (!USER_ID.test(id)) return { ok: false, error: "invalid_user" };
  const style = sanitizeStyle(rawStyle);
  if (!style) return { ok: false, error: "invalid_style" };
  ensureStyleToken(id);
  const records = readWidgetStyles();
  const current = findRecord(records, id);
  if (current && JSON.stringify(current.style) === JSON.stringify(style)) {
    return { ok: true, changed: false, record: sanitizeRecord(current) };
  }
  const record = { id, token: current.token, style, updatedAt: nextUpdateTime(current.updatedAt) };
  writeRecords([record, ...records.filter(item => item.id !== id)]);
  return { ok: true, changed: true, record };
}

/** The style for a widget's token, or null for an unknown token. */
function styleByToken(token) {
  if (!TOKEN.test(String(token || ""))) return null;
  if (!tokenIndex) {
    tokenIndex = new Map();
    for (const raw of readWidgetStyles()) {
      const record = sanitizeRecord(raw);
      if (record) tokenIndex.set(record.token, record);
    }
  }
  const record = tokenIndex.get(String(token));
  // Compared in constant time, so the answer time does not hint at the token.
  if (!record) return null;
  const a = Buffer.from(record.token);
  const b = Buffer.from(String(token));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? record : null;
}

/** What GET /api/widget-style/:token answers: the look only. */
function publicStyle(record) {
  return {
    ok: true,
    style: record.style,
    updatedAt: record.style ? Date.parse(record.updatedAt) : 0
  };
}

// Merges a saved copy; does not notify the listener, like restoreAnswers.
function restoreWidgetStyles(saved) {
  if (!Array.isArray(saved)) return;
  saveRecords(mergeRecords(readWidgetStyles().map(sanitizeRecord).filter(Boolean), saved, sanitizeRecord));
}

module.exports = {
  TOKEN,
  readWidgetStyles,
  getWidgetStyle,
  ensureStyleToken,
  saveWidgetStyle,
  styleByToken,
  publicStyle,
  sanitizeStyle,
  restoreWidgetStyles,
  onWidgetStylesChanged
};

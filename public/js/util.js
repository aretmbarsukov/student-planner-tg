// Pure helpers shared by the Mini App modules. No DOM, no Telegram SDK.

import { PALETTE } from "./constants.js";

/**
 * An AbortSignal that fires after `ms`. AbortSignal.timeout is missing in older
 * WebViews (iOS 15, old Android System WebView), so fall back to a controller.
 * The fallback aborts with a "TimeoutError" like the native one.
 */
export function timeoutSignal(ms) {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  const controller = new AbortController();
  setTimeout(() => {
    let reason;
    try {
      reason = new DOMException("The operation timed out.", "TimeoutError");
    } catch (_error) {
      reason = Object.assign(new Error("The operation timed out."), { name: "TimeoutError" });
    }
    controller.abort(reason);
  }, ms);
  return controller.signal;
}

/**
 * Grades typed as "8, 9.5, 7" on the chosen scale. Empty parts are skipped:
 * Number("") is 0, which used to turn an empty field into a grade of 0.
 */
export function parseGradeList(text, scale) {
  const max = Number(scale) > 0 ? Number(scale) : 10;
  return String(text == null ? "" : text)
    .split(/[,;]/)
    .map(part => part.trim())
    .filter(part => /^\d+(\.\d+)?$/.test(part))
    .map(Number)
    .filter(value => Number.isFinite(value) && value >= 0 && value <= max);
}

/** The highest N among `subj_N` ids, so the next new subject never repeats one. */
export function nextSubjectSeq(subjects) {
  let max = 0;
  for (const subject of Array.isArray(subjects) ? subjects : []) {
    const match = /^subj_(\d{1,9})$/.exec(String(subject && subject.id));
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max;
}

export function clampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

export function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeColor(value) {
  return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value).toUpperCase() : PALETTE[0];
}

export function toMinutes(hhmm) {
  const match = String(hhmm || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function toHHMM(minutes) {
  const normalized = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}

export function pickLang(value) {
  const base = String(value || "").toLowerCase().split(/[-_]/)[0];
  return ["uk", "ru", "en", "es"].includes(base) ? base : null;
}

// Accepts `YYYY-MM-DD` and `DD.MM` / `DD/MM` / `DD-MM` and returns the
// canonical form (`YYYY-MM-DD` or `MM-DD`), or "" when the value is invalid.
// The server and the generated widget validate the same way.
export function normalizeBirthday(value) {
  if (typeof value !== "string") return "";
  const input = value.trim();
  if (!input) return "";

  // Canonical yearless form (`MM-DD`) passes through unchanged.
  const canonical = input.match(/^(\d{2})-(\d{2})$/);
  if (canonical) {
    const month = Number(canonical[1]);
    const day = Number(canonical[2]);
    if (month >= 1 && month <= 12) {
      const limit = month === 2 ? 29 : new Date(2000, month, 0).getDate();
      if (day >= 1 && day <= limit) return input;
    }
  }

  let year = null;
  let month = 0;
  let day = 0;
  let match = input.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
    if (year < 1900 || year > 2100) return "";
  } else {
    match = input.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/);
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
    ? new Date(year, month, 0).getDate()
    : (month === 2 ? 29 : new Date(2000, month, 0).getDate());
  if (day > limit) return "";
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return year ? `${year}-${mm}-${dd}` : `${mm}-${dd}`;
}

export function encodePreset(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `SP1:${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")}`;
}

export function decodePreset(code) {
  const encoded = String(code || "").trim().replace(/^SP1:/, "").replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(encoded + "=".repeat((4 - encoded.length % 4) % 4));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

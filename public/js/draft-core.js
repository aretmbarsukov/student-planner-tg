// Draft of an unfinished timetable: what is kept, how it is packed into
// Telegram CloudStorage parts (values of at most 4096 characters) and how it is
// checked when read back. Pure functions; the storage lives in draft.js.
import { encodePreset, decodePreset } from "./util.js";

export const DRAFT_VERSION = 1;
export const LOCAL_KEY = "sp_draft_v1";
export const META_KEY = "draft_meta";
export const CHUNK_PREFIX = "draft_";
// Where a store keeps its copy: the device key, the cloud meta record and the
// prefix of its cloud parts. Stores with different keys never touch each other.
export const DRAFT_KEYS = Object.freeze({ local: LOCAL_KEY, meta: META_KEY, prefix: CHUNK_PREFIX });
// The admin's own timetable for test widgets (kept like a draft, but without expiry).
export const MY_TIMETABLE_KEYS = Object.freeze({ local: "sp_mytt_v1", meta: "mytt_meta", prefix: "mytt_" });
export const CHUNK_SIZE = 4000;
// 64 parts hold about 250 KB; a bigger draft stays on this device only.
export const MAX_CHUNKS = 64;
// A draft older than two months is not offered any more.
export const MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;
const MAX_GRADES_TEXT = 200;

function clampInt(value, min, max) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return null;
  return Math.min(max, Math.max(min, number));
}

/** What the timetable itself cannot hold: the step and the per-day lesson counts. */
export function cleanExtras(extras) {
  const source = extras && typeof extras === "object" ? extras : {};
  const result = {};
  const step = clampInt(source.step, 1, 5);
  if (step !== null) result.step = step;
  if (source.sameCounts !== undefined) result.sameCounts = Boolean(source.sameCounts);
  const globalCount = clampInt(source.globalCount, 1, 12);
  if (globalCount !== null) result.globalCount = globalCount;
  if (source.dayCounts && typeof source.dayCounts === "object") {
    const dayCounts = {};
    for (const [day, count] of Object.entries(source.dayCounts)) {
      const value = clampInt(count, 1, 12);
      if (/^[0-6]$/.test(day) && value !== null) dayCounts[day] = value;
    }
    result.dayCounts = dayCounts;
  }
  if (typeof source.gradeEntries === "string") result.gradeEntries = source.gradeEntries.slice(0, MAX_GRADES_TEXT);
  return result;
}

export function makeDraft(config, extras, { savedAt, createdAt = 0 } = {}) {
  return {
    v: DRAFT_VERSION,
    savedAt: Number(savedAt) || Date.now(),
    createdAt: Number(createdAt) || 0,
    extras: cleanExtras(extras),
    config
  };
}

/** True once there is something worth coming back to. */
export function hasContent(config) {
  const schedule = config && config.schedule;
  if (!schedule) return false;
  if (config.profile && String(config.profile.group || "").trim()) return true;
  if (Array.isArray(schedule.subjects) && schedule.subjects.some(subject => subject && String(subject.name || "").trim())) return true;
  if (Array.isArray(schedule.vacations) && schedule.vacations.length) return true;
  return [schedule.timetable, schedule.timetableB].some(week =>
    week && Object.values(week).some(list => Array.isArray(list) && list.some(Boolean)));
}

/** ASCII only ("SP1:" + base64url), like a preset code. */
export function encodeDraft(draft) {
  return encodePreset(draft);
}

export function decodeDraft(text, now = Date.now(), maxAgeMs = MAX_AGE_MS) {
  if (typeof text !== "string" || !text.startsWith("SP1:")) return null;
  let draft;
  try {
    draft = decodePreset(text);
  } catch (error) {
    return null;
  }
  if (!draft || typeof draft !== "object" || draft.v !== DRAFT_VERSION) return null;
  if (!Number.isFinite(draft.savedAt) || now - draft.savedAt > maxAgeMs) return null;
  const schedule = draft.config && draft.config.schedule;
  if (!schedule || !Array.isArray(schedule.slots) || !schedule.slots.length) return null;
  return {
    v: DRAFT_VERSION,
    savedAt: draft.savedAt,
    createdAt: Number(draft.createdAt) || 0,
    extras: cleanExtras(draft.extras),
    config: draft.config
  };
}

/** Short checksum of the packed draft (FNV-1a, 32 bits). */
export function checksum(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function chunkKeys(count, prefix = CHUNK_PREFIX) {
  return Array.from({ length: count }, (_, index) => `${prefix}${index}`);
}

/** The part number of a cloud key of this store, or -1 for any other key. */
function chunkIndex(key, prefix) {
  if (typeof key !== "string" || !key.startsWith(prefix)) return -1;
  const rest = key.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : -1;
}

export function isChunkKey(key, prefix = CHUNK_PREFIX) {
  return chunkIndex(key, prefix) >= 0;
}

/** CloudStorage parts plus a meta record that is written last; null when too big. */
export function toCloudItems(text, savedAt, prefix = CHUNK_PREFIX) {
  const count = Math.max(1, Math.ceil(text.length / CHUNK_SIZE));
  if (count > MAX_CHUNKS) return null;
  const keys = chunkKeys(count, prefix);
  const chunks = keys.map((key, index) => [key, text.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE)]);
  const meta = JSON.stringify({ v: DRAFT_VERSION, n: count, len: text.length, sum: checksum(text), savedAt });
  return { meta, chunks };
}

export function parseMeta(metaText) {
  let meta;
  try {
    meta = JSON.parse(metaText);
  } catch (error) {
    return null;
  }
  if (!meta || meta.v !== DRAFT_VERSION) return null;
  if (!Number.isInteger(meta.n) || meta.n < 1 || meta.n > MAX_CHUNKS) return null;
  if (!Number.isInteger(meta.len) || typeof meta.sum !== "string") return null;
  return meta;
}

/** Joins the parts again; null when one is missing or changed. */
export function fromCloudItems(metaText, values, prefix = CHUNK_PREFIX) {
  const meta = parseMeta(metaText);
  if (!meta || !values || typeof values !== "object") return null;
  const text = chunkKeys(meta.n, prefix).map(key => (typeof values[key] === "string" ? values[key] : "")).join("");
  if (text.length !== meta.len || checksum(text) !== meta.sum) return null;
  return text;
}

/** Parts left over from a longer draft. */
export function staleChunkKeys(keys, count, prefix = CHUNK_PREFIX) {
  return (Array.isArray(keys) ? keys : []).filter(key => chunkIndex(key, prefix) >= count);
}

export function newest(...drafts) {
  return drafts.filter(Boolean).reduce((best, draft) => (!best || draft.savedAt > best.savedAt ? draft : best), null);
}

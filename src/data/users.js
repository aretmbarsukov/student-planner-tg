"use strict";

const fs = require("fs");
const path = require("path");
const { DATA_DIR, USERS_PATH, LANGS } = require("../config");
const { boundedString } = require("../utils/strings");
const { BoundedMap } = require("../utils/boundedMap");
const { localAsUtc } = require("../utils/reportZone");
const { saveJsonFile } = require("../utils/jsonFile");

const MAX_CACHED_USERS = 10000;
// Activity after this much silence is a new visit; anything sooner is the same one.
const VISIT_GAP_MS = 30 * 60 * 1000;

// Per-process caches. They are intentionally in-memory: the JSON store is the
// source of truth, these maps only avoid re-reading it on every update. They
// are bounded so a large audience cannot grow process memory without limit;
// an evicted entry is simply re-read from the store on the next lookup.
const userLanguages = new BoundedMap(MAX_CACHED_USERS);
const userPlatforms = new BoundedMap(MAX_CACHED_USERS);

let changeListener = null;

// The backup service subscribes here to learn that the list needs saving.
function onUsersChanged(listener) {
  changeListener = listener;
}

// The parsed list, kept while the file stays the same: parsing it on every update
// blocked the event loop for 20-200 ms with 1k-50k people. A write by anyone else
// changes the size or time, and the file is read again.
let usersCache = null;

function fileStamp() {
  const stat = fs.statSync(USERS_PATH);
  return `${stat.mtimeMs}:${stat.size}`;
}

function readUsers() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(USERS_PATH)) fs.writeFileSync(USERS_PATH, "[]\n", "utf8");
  const stamp = fileStamp();
  if (usersCache && usersCache.stamp === stamp) return usersCache.users;
  try {
    const parsed = JSON.parse(fs.readFileSync(USERS_PATH, "utf8"));
    const users = Array.isArray(parsed) ? parsed : [];
    usersCache = { stamp, users };
    return users;
  } catch (error) {
    usersCache = null;
    // Not the message: a JSON parse error quotes part of the file, people's names included.
    console.error("Could not read data/users.json:", error.code || error.name);
    throw new Error("User data store is invalid");
  }
}

function saveUsersFile(users) {
  saveJsonFile(USERS_PATH, users);
  usersCache = { stamp: fileStamp(), users };
}

// Within this time a repeat message only moves lastSeen, which is not worth a write.
const LAST_SEEN_RESOLUTION_MS = 60 * 1000;

function writeUsers(users) {
  saveUsersFile(users);
  if (changeListener) changeListener();
}

const reportStatePath = () => path.join(path.dirname(USERS_PATH), "report-state.json");

// Time (ms) of the last daily report, or null before the first one.
function getLastReportAt() {
  try {
    const { lastReportAt } = JSON.parse(fs.readFileSync(reportStatePath(), "utf8"));
    return Number.isSafeInteger(lastReportAt) ? lastReportAt : null;
  } catch {
    return null;
  }
}

function setLastReportAt(timeMs) {
  saveJsonFile(reportStatePath(), { lastReportAt: timeMs });
  if (changeListener) changeListener();
}

// The saved copy and the local one may differ after a restart: the later wins.
function restoreLastReportAt(timeMs) {
  if (!Number.isSafeInteger(timeMs) || timeMs <= (getLastReportAt() || 0)) return;
  saveJsonFile(reportStatePath(), { lastReportAt: timeMs });
}

function counter(value) {
  const number = Math.floor(Number(value));
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

// Records saved before visits were counted have no counter: they came at least once.
function visitCount(record) {
  return counter(record.visits) || 1;
}

function isNewVisit(previousSeen, seenMs) {
  return !(seenMs - Date.parse(previousSeen) < VISIT_GAP_MS);
}

function trackUser(user, lang, platform, nowMs = Date.now()) {
  // Telegram reports the bot itself as the author of its "pinned a message" notice.
  if (!user || user.id === undefined || user.id === null || user.is_bot) return null;
  const id = String(user.id);
  const users = readUsers();
  const now = new Date(nowMs).toISOString();
  let record = users.find(item => String(item.id) === id);
  const isNew = !record;
  if (!record) {
    record = {
      id,
      username: "",
      firstName: "",
      lastName: "",
      lang: "en",
      platform: "ios",
      firstSeen: now,
      lastSeen: now,
      configsGenerated: 0,
      visits: 1
    };
    users.push(record);
  } else {
    record.visits = visitCount(record) + (isNewVisit(record.lastSeen, nowMs) ? 1 : 0);
  }
  const next = {
    username: boundedString(user.username || record.username || "", 64).replace(/^@/, ""),
    firstName: boundedString(user.first_name || user.firstName || record.firstName || "", 128),
    lastName: boundedString(user.last_name || user.lastName || record.lastName || "", 128),
    lang: LANGS.includes(lang) ? lang : (record.lang || "en"),
    platform: platform === "android" || platform === "ios" ? platform : (record.platform || "ios")
  };
  const unchanged = Object.keys(next).every(key => record[key] === next[key]);
  const sinceSeen = nowMs - Date.parse(record.lastSeen);
  if (!isNew && unchanged && sinceSeen >= 0 && sinceSeen < LAST_SEEN_RESOLUTION_MS) return record;
  Object.assign(record, next);
  record.lastSeen = now;
  writeUsers(users);
  return record;
}

function updateUsers(userIds, change) {
  const ids = new Set(userIds.map(String));
  const users = readUsers();
  for (const user of users) if (ids.has(String(user.id))) change(user);
  writeUsers(users);
}

function incrementGeneratedCount(userId, nowMs = Date.now()) {
  const users = readUsers();
  const record = users.find(item => String(item.id) === String(userId));
  if (!record) return;
  record.configsGenerated = (Number(record.configsGenerated) || 0) + 1;
  record.lastSeen = new Date(nowMs).toISOString();
  if (!record.fileSentAt) record.fileSentAt = record.lastSeen;
  writeUsers(users);
}

function validTimestamp(value, fallback) {
  const time = Date.parse(value);
  return Number.isNaN(time) ? fallback : new Date(time).toISOString();
}

const PENDING_KINDS = ["reply", "bad", "idea", "write"];

// Optional fields: present only when the event has happened.
function feedbackFields(raw) {
  const fields = {};
  for (const name of ["fileSentAt", "feedbackAskedAt"]) {
    const time = validTimestamp(raw[name], null);
    if (time) fields[name] = time;
  }
  const pending = raw.feedbackPending;
  const pendingAt = pending && validTimestamp(pending.at, null);
  if (pendingAt && PENDING_KINDS.includes(pending.kind)) {
    fields.feedbackPending = { kind: pending.kind, at: pendingAt };
  }
  return fields;
}

function sanitizeRecord(raw) {
  if (!raw || typeof raw !== "object" || !/^\d{1,20}$/.test(String(raw.id))) return null;
  const lastSeen = validTimestamp(raw.lastSeen, new Date(0).toISOString());
  return {
    id: String(raw.id),
    username: boundedString(raw.username, 64),
    firstName: boundedString(raw.firstName, 128),
    lastName: boundedString(raw.lastName, 128),
    lang: LANGS.includes(raw.lang) ? raw.lang : "en",
    platform: raw.platform === "android" ? "android" : "ios",
    firstSeen: validTimestamp(raw.firstSeen, lastSeen),
    lastSeen,
    configsGenerated: counter(raw.configsGenerated),
    visits: visitCount(raw),
    ...feedbackFields(raw)
  };
}

function mergeRecords(saved, current) {
  const continued = Date.parse(current.firstSeen) <= Date.parse(saved.lastSeen);
  const newer = Date.parse(current.lastSeen) >= Date.parse(saved.lastSeen) ? current : saved;
  let visits;
  let configsGenerated;
  let platform;
  if (continued) {
    platform = newer.platform;
    // The local file survived the restart, so both copies count the same visits.
    visits = Math.max(visitCount(saved), visitCount(current));
    configsGenerated = Math.max(counter(saved.configsGenerated), counter(current.configsGenerated));
  } else {
    // "ios" is only the default until the saved list is loaded; Android is always a real choice.
    platform = current.platform === "android" ? "android" : saved.platform;
    const sameVisit = !isNewVisit(saved.lastSeen, Date.parse(current.firstSeen));
    visits = visitCount(saved) + visitCount(current) - (sameVisit ? 1 : 0);
    configsGenerated = counter(saved.configsGenerated) + counter(current.configsGenerated);
  }
  // Once asked or served, always so: either copy may have missed the event.
  const events = {};
  for (const name of ["fileSentAt", "feedbackAskedAt"]) {
    const time = saved[name] || current[name];
    if (time) events[name] = time;
  }
  return {
    ...newer,
    ...events,
    platform,
    firstSeen: continued && Date.parse(current.firstSeen) < Date.parse(saved.firstSeen)
      ? current.firstSeen
      : saved.firstSeen,
    configsGenerated,
    visits
  };
}

// Merge a saved copy of the list into the local one by Telegram ID. Does not
// notify the change listener: the result is what the saved copy already holds,
// plus local visits that have notified it themselves.
function restoreUsers(savedUsers) {
  if (!Array.isArray(savedUsers)) throw new Error("Saved user list is invalid");
  const merged = new Map();
  for (const raw of savedUsers) {
    const record = sanitizeRecord(raw);
    if (record) merged.set(record.id, record);
  }
  for (const current of readUsers()) {
    const id = String(current.id);
    const saved = merged.get(id);
    const record = saved ? mergeRecords(saved, current) : current;
    merged.set(id, record);
    if (userPlatforms.has(Number(id))) userPlatforms.set(Number(id), record.platform);
  }
  saveUsersFile([...merged.values()]);
  return merged.size;
}

function userMetrics() {
  const users = readUsers();
  // "Today" in the zone of the daily report, so both show the same day.
  const localDay = timeMs => new Date(localAsUtc(timeMs)).toISOString().slice(0, 10);
  const today = localDay(Date.now());
  return {
    total: users.length,
    activeToday: users.filter(user => {
      const seen = Date.parse(user.lastSeen);
      return Number.isFinite(seen) && localDay(seen) === today;
    }).length,
    ios: users.filter(user => user.platform === "ios").length,
    android: users.filter(user => user.platform === "android").length,
    users
  };
}

module.exports = {
  readUsers,
  writeUsers,
  trackUser,
  updateUsers,
  incrementGeneratedCount,
  restoreUsers,
  onUsersChanged,
  getLastReportAt,
  setLastReportAt,
  restoreLastReportAt,
  visitCount,
  userMetrics,
  userLanguages,
  userPlatforms
};

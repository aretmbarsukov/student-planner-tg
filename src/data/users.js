"use strict";

const fs = require("fs");
const { DATA_DIR, USERS_PATH, LANGS } = require("../config");
const { boundedString } = require("../utils/strings");
const { BoundedMap } = require("../utils/boundedMap");

const MAX_CACHED_USERS = 10000;

// Per-process caches. They are intentionally in-memory: the JSON store is the
// source of truth, these maps only avoid re-reading it on every update. They
// are bounded so a large audience cannot grow process memory without limit;
// an evicted entry is simply re-read from the store on the next lookup.
const userLanguages = new BoundedMap(MAX_CACHED_USERS);
const userPlatforms = new BoundedMap(MAX_CACHED_USERS);

function readUsers() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(USERS_PATH)) fs.writeFileSync(USERS_PATH, "[]\n", "utf8");
  try {
    const users = JSON.parse(fs.readFileSync(USERS_PATH, "utf8"));
    return Array.isArray(users) ? users : [];
  } catch (error) {
    console.error("Could not read data/users.json:", error.message);
    throw new Error("User data store is invalid");
  }
}

function writeUsers(users) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temporaryPath = `${USERS_PATH}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(users, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600
  });
  fs.renameSync(temporaryPath, USERS_PATH);
}

function trackUser(user, lang, platform) {
  if (!user || user.id === undefined || user.id === null) return null;
  const id = String(user.id);
  const users = readUsers();
  const now = new Date().toISOString();
  let record = users.find(item => String(item.id) === id);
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
      configsGenerated: 0
    };
    users.push(record);
  }
  record.username = boundedString(user.username || record.username || "", 64).replace(/^@/, "");
  record.firstName = boundedString(user.first_name || user.firstName || record.firstName || "", 128);
  record.lastName = boundedString(user.last_name || user.lastName || record.lastName || "", 128);
  record.lang = LANGS.includes(lang) ? lang : (record.lang || "en");
  record.platform = platform === "android" || platform === "ios" ? platform : (record.platform || "ios");
  record.lastSeen = now;
  writeUsers(users);
  return record;
}

function incrementGeneratedCount(userId) {
  const users = readUsers();
  const record = users.find(item => String(item.id) === String(userId));
  if (!record) return;
  record.configsGenerated = (Number(record.configsGenerated) || 0) + 1;
  record.lastSeen = new Date().toISOString();
  writeUsers(users);
}

function userMetrics() {
  const users = readUsers();
  const today = new Date().toISOString().slice(0, 10);
  return {
    total: users.length,
    activeToday: users.filter(user => String(user.lastSeen || "").slice(0, 10) === today).length,
    ios: users.filter(user => user.platform === "ios").length,
    android: users.filter(user => user.platform === "android").length,
    users
  };
}

module.exports = {
  readUsers,
  writeUsers,
  trackUser,
  incrementGeneratedCount,
  userMetrics,
  userLanguages,
  userPlatforms
};

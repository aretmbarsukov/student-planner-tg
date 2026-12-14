"use strict";

const fs = require("fs");
const path = require("path");
const { USERS_PATH, LANGS } = require("../config");
const { boundedString } = require("../utils/strings");
const { saveJsonFile } = require("../utils/jsonFile");

// Questions, wishes and problems for the owner's Mini App. Contains personal
// data, so the number of records and their age are limited.
const MAX_RECORDS = 500;
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
// The inbox shares one saved file with the user list, and a file over 10 MB
// could not be loaded back.
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const MAX_MESSAGE_LENGTH = 4096;
const KINDS = ["question", "wish", "problem"];
const RECORD_ID = /^\d{1,20}-\d{1,15}$/;

const inboxPath = path.join(path.dirname(USERS_PATH), "inbox.json");
let changeListener = null;

// The backup service subscribes here to learn that the inbox needs saving.
function onInboxChanged(listener) {
  changeListener = listener;
}

// Includes the empty marks of deleted records; see deleteRecords.
function readInbox() {
  try {
    const records = JSON.parse(fs.readFileSync(inboxPath, "utf8"));
    return Array.isArray(records) ? records : [];
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Could not read the inbox:", error.name);
    return [];
  }
}

// Keeps the newest records within all limits.
function saveInbox(records) {
  const oldest = Date.now() - MAX_AGE_MS;
  let bytes = 0;
  const kept = records
    .filter(record => Date.parse(record.at) >= oldest)
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, MAX_RECORDS)
    .filter(record => {
      bytes += Buffer.byteLength(JSON.stringify(record));
      return bytes <= MAX_TOTAL_BYTES;
    });
  saveJsonFile(inboxPath, kept);
}

function writeInbox(records) {
  saveInbox(records);
  if (changeListener) changeListener();
}

function validTime(value) {
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function sanitizeRecord(raw) {
  if (!raw || typeof raw !== "object" || !RECORD_ID.test(String(raw.id))) return null;
  const at = validTime(raw.at);
  if (!at) return null;
  const id = String(raw.id);
  const base = { id, at, updatedAt: validTime(raw.updatedAt) || at };
  if (raw.deleted === true) return { ...base, deleted: true };
  return {
    ...base,
    userId: id.split("-")[0],
    name: boundedString(raw.name, 256),
    username: boundedString(raw.username, 64),
    lang: LANGS.includes(raw.lang) ? raw.lang : "en",
    platform: raw.platform === "android" ? "android" : "ios",
    kind: KINDS.includes(raw.kind) ? raw.kind : "question",
    question: boundedString(raw.question, MAX_MESSAGE_LENGTH),
    answer: boundedString(raw.answer, MAX_MESSAGE_LENGTH),
    answeredBy: ["ai", "bot"].includes(raw.answeredBy) ? raw.answeredBy : "",
    wish: boundedString(raw.wish, 80),
    open: raw.open === true,
    unhelpful: raw.unhelpful === true,
    reply: boundedString(raw.reply, MAX_MESSAGE_LENGTH)
  };
}

const listRecords = () => readInbox().filter(record => !record.deleted);
const findRecord = id => listRecords().find(record => record.id === id) || null;

// Returns null when the message is already stored: Telegram may repeat an update.
function addRecord(record, nowMs = Date.now()) {
  const records = readInbox();
  if (records.some(item => item.id === record.id)) return null;
  const at = new Date(nowMs).toISOString();
  const added = sanitizeRecord({ ...record, at, updatedAt: at });
  if (!added) return null;
  writeInbox([added, ...records]);
  return added;
}

function replaceRecords(ids, replace) {
  const wanted = new Set(ids);
  let changed = 0;
  const records = readInbox().map(record => {
    if (record.deleted || !wanted.has(record.id)) return record;
    changed += 1;
    // Always later than before, so that the merge of two copies keeps this change.
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(record.updatedAt) + 1)).toISOString();
    return { ...replace(record), updatedAt };
  });
  if (changed > 0) writeInbox(records);
  return changed;
}

const updateRecords = (ids, change) => replaceRecords(ids, record => {
  const copy = { ...record };
  change(copy);
  return copy;
});

// Leaves an empty mark: without it the record would come back from the saved copy.
const deleteRecords = ids => replaceRecords(ids, ({ id, at }) => ({ id, at, deleted: true }));

// Merges a saved copy into the local one; the later change of a record wins.
// Does not notify the listener, like restoreUsers.
function restoreInbox(savedRecords) {
  if (!Array.isArray(savedRecords)) return;
  const merged = new Map(readInbox().map(record => [record.id, record]));
  for (const raw of savedRecords) {
    const saved = sanitizeRecord(raw);
    if (!saved) continue;
    const current = merged.get(saved.id);
    if (!current || Date.parse(saved.updatedAt) > Date.parse(current.updatedAt)) merged.set(saved.id, saved);
  }
  saveInbox([...merged.values()]);
}

module.exports = {
  MAX_RECORDS,
  RECORD_ID,
  readInbox,
  listRecords,
  findRecord,
  addRecord,
  updateRecords,
  deleteRecords,
  restoreInbox,
  onInboxChanged
};

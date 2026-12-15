"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { USERS_PATH } = require("../config");
const { boundedString } = require("../utils/strings");
const { saveJsonFile } = require("../utils/jsonFile");
const { nextUpdateTime, mergeRecords, validTime } = require("../utils/records");

// The owner's own answers that the AI may use. They are sent to the AI service
// together with people's questions, so they must not hold personal data, and
// their number and size are limited to fit into the AI request.
const MAX_ANSWERS = 60;
const MAX_TOPIC_LENGTH = 150;
const MAX_TEXT_LENGTH = 600;
// Marks of deleted answers keep them from coming back from an older saved copy.
const MAX_DELETED_MARKS = 200;
const ANSWER_ID = /^a[0-9a-f]{12}$/;

const answersPath = path.join(path.dirname(USERS_PATH), "answers.json");
let changeListener = null;

// The backup service subscribes here to learn that the answers need saving.
function onAnswersChanged(listener) {
  changeListener = listener;
}

// Includes the marks of deleted answers.
function readAnswers() {
  try {
    const records = JSON.parse(fs.readFileSync(answersPath, "utf8"));
    return Array.isArray(records) ? records : [];
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Could not read the AI answers:", error.name);
    return [];
  }
}

function saveAnswers(records) {
  const byChange = (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
  const live = records.filter(record => !record.deleted).sort(byChange).slice(0, MAX_ANSWERS);
  const marks = records.filter(record => record.deleted).sort(byChange).slice(0, MAX_DELETED_MARKS);
  saveJsonFile(answersPath, [...live, ...marks]);
}

function writeAnswers(records) {
  saveAnswers(records);
  if (changeListener) changeListener();
}

function sanitizeAnswer(raw) {
  if (!raw || typeof raw !== "object" || !ANSWER_ID.test(String(raw.id))) return null;
  const at = validTime(raw.at);
  if (!at) return null;
  const base = { id: String(raw.id), at, updatedAt: validTime(raw.updatedAt) || at };
  if (raw.deleted === true) return { ...base, deleted: true };
  const topic = boundedString(raw.topic, MAX_TOPIC_LENGTH).trim();
  const text = boundedString(raw.text, MAX_TEXT_LENGTH).trim();
  return topic && text ? { ...base, topic, text } : null;
}

// Returns { topic, text } trimmed, or null when either is empty, too long or not text.
function checkFields({ topic, text } = {}) {
  if (typeof topic !== "string" || typeof text !== "string") return null;
  const fields = { topic: topic.trim(), text: text.trim() };
  if (!fields.topic || !fields.text) return null;
  if (fields.topic.length > MAX_TOPIC_LENGTH || fields.text.length > MAX_TEXT_LENGTH) return null;
  return fields;
}

const listAnswers = () => readAnswers()
  .filter(record => !record.deleted)
  .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

function addAnswer(input) {
  const fields = checkFields(input);
  if (!fields) return { ok: false, error: "invalid" };
  const records = readAnswers();
  const live = records.filter(record => !record.deleted);
  // A repeated request, for example after a double tap, changes nothing.
  const same = live.find(record => record.topic === fields.topic && record.text === fields.text);
  if (same) return { ok: true, answer: same };
  if (live.length >= MAX_ANSWERS) return { ok: false, error: "full" };
  const at = new Date().toISOString();
  const answer = { id: `a${crypto.randomBytes(6).toString("hex")}`, at, updatedAt: at, ...fields };
  writeAnswers([answer, ...records]);
  return { ok: true, answer };
}

function replaceAnswer(id, replace) {
  const records = readAnswers();
  const index = records.findIndex(record => record.id === id && !record.deleted);
  if (index < 0) return false;
  const [record] = records.splice(index, 1);
  // First in the list, so that a change made in the same millisecond still sorts as the newest.
  writeAnswers([{ ...replace(record), updatedAt: nextUpdateTime(record.updatedAt) }, ...records]);
  return true;
}

function editAnswer(id, input) {
  const fields = checkFields(input);
  if (!fields) return { ok: false, error: "invalid" };
  return replaceAnswer(id, record => ({ ...record, ...fields }))
    ? { ok: true }
    : { ok: false, error: "not_found" };
}

const deleteAnswer = id => replaceAnswer(id, ({ id: kept, at }) => ({ id: kept, at, deleted: true }));

// Merges a saved copy; does not notify the listener, like restoreInbox.
function restoreAnswers(saved) {
  if (!Array.isArray(saved)) return;
  saveAnswers(mergeRecords(readAnswers(), saved, sanitizeAnswer));
}

module.exports = {
  ANSWER_ID,
  MAX_ANSWERS,
  MAX_TOPIC_LENGTH,
  MAX_TEXT_LENGTH,
  readAnswers,
  listAnswers,
  addAnswer,
  editAnswer,
  deleteAnswer,
  restoreAnswers,
  onAnswersChanged
};

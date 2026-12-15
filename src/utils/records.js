"use strict";

// Records kept on the disk and mirrored into the saved copy in Telegram: each
// has an id and an `updatedAt` time, and a deleted one leaves an empty mark.

// Always later than the previous change, so that merging two copies keeps it.
const nextUpdateTime = previous =>
  new Date(Math.max(Date.now(), (Date.parse(previous) || 0) + 1)).toISOString();

// Merges a saved copy into the local records; the later change of a record wins.
function mergeRecords(local, saved, sanitize) {
  const merged = new Map(local.map(record => [record.id, record]));
  for (const raw of Array.isArray(saved) ? saved : []) {
    const record = sanitize(raw);
    if (!record) continue;
    const current = merged.get(record.id);
    if (!current || Date.parse(record.updatedAt) > Date.parse(current.updatedAt)) merged.set(record.id, record);
  }
  return [...merged.values()];
}

function validTime(value) {
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

module.exports = { nextUpdateTime, mergeRecords, validTime };

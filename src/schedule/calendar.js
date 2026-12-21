"use strict";

// School calendar fields of a timetable: holidays (date ranges without lessons)
// and the Week 1 / Week 2 anchor. The iPhone script and the Android app check
// the same rules again on the phone.
const MAX_VACATIONS = 20;
const MAX_VACATION_DAYS = 200;
const MAX_VACATION_NAME = 40;
const DAY_MS = 86400000;

// Days since 1970-01-01 for a valid `YYYY-MM-DD` between 2000 and 2100, else null.
function dayNumber(value) {
  if (typeof value !== "string") return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  if (year < 2000 || year > 2100) return null;
  const ms = Date.UTC(year, month - 1, day);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null;
  return ms / DAY_MS;
}

function isoFromDayNumber(number) {
  return new Date(number * DAY_MS).toISOString().slice(0, 10);
}

function normalizeVacations(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const item of value) {
    if (result.length >= MAX_VACATIONS) break;
    if (!item || typeof item !== "object") continue;
    const from = dayNumber(item.from);
    const to = dayNumber(item.to);
    if (from === null || to === null || to < from || to - from + 1 > MAX_VACATION_DAYS) continue;
    const name = typeof item.name === "string" ? item.name.replace(/\s+/g, " ").trim().slice(0, MAX_VACATION_NAME) : "";
    result.push({ from: item.from, to: item.to, name });
  }
  return result.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}

// The Monday of the week that contains a valid date, or "".
function normalizeWeekAnchor(value) {
  const number = dayNumber(value);
  if (number === null) return "";
  // 1970-01-01 was a Thursday: (number + 3) % 7 is 0 on Mondays.
  return isoFromDayNumber(number - ((number + 3) % 7 + 7) % 7);
}

module.exports = {
  MAX_VACATIONS,
  MAX_VACATION_DAYS,
  MAX_VACATION_NAME,
  dayNumber,
  normalizeVacations,
  normalizeWeekAnchor
};

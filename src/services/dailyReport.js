"use strict";

const { readUsers, getLastReportAt, setLastReportAt } = require("../data/users");

const REPORT_TIME_ZONE = "Europe/Madrid";
const REPORT_HOUR = 22;
const CHECK_INTERVAL_MS = 15000;
const REQUEST_TIMEOUT_MS = 15000;
const FIRST_RETRY_MS = 60000;
const MAX_ATTEMPTS = 6;

const zoneFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: REPORT_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric"
});

// Local wall-clock time in the report zone, written as if it were UTC.
function localAsUtc(timeMs) {
  const parts = {};
  for (const { type, value } of zoneFormat.formatToParts(timeMs)) parts[type] = Number(value);
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

// Clocks never change around 22:00, so one offset lookup at that time is exact.
function reportTime(localDate, dayShift) {
  const local = Date.UTC(
    localDate.getUTCFullYear(),
    localDate.getUTCMonth(),
    localDate.getUTCDate() + dayShift,
    REPORT_HOUR
  );
  return local - (localAsUtc(local) - local);
}

// The latest 22:00 that has already passed and the 22:00 before it.
function lastReportDue(nowMs) {
  const today = new Date(localAsUtc(nowMs));
  const shift = reportTime(today, 0) <= nowMs ? 0 : -1;
  return { due: reportTime(today, shift), since: reportTime(today, shift - 1) };
}

function peopleLabel(count) {
  const form = new Intl.PluralRules("uk").select(count);
  return `${count} ${form === "one" ? "людина" : form === "few" ? "людини" : "людей"}`;
}

function reportText(users, sinceMs, ownerId) {
  const visitors = users.filter(
    user => String(user.id) !== String(ownerId) && Date.parse(user.lastSeen) >= sinceMs
  );
  const newcomers = visitors.filter(user => Date.parse(user.firstSeen) >= sinceMs);
  const total = `👥 Усього в списку: ${users.length}`;
  if (visitors.length === 0) return `📊 За добу ніхто не заходив\n${total}`;
  return `📊 За добу: ${peopleLabel(visitors.length)}\n🆕 Нових: ${newcomers.length}\n${total}`;
}

// Checks the clock often instead of arming one long timer: a free host sleeps,
// and a server that wakes up after 22:00 must still send the missed report.
function createDailyReport({ api, ownerId, isReady, onSent, now = Date.now, logger = console }) {
  let busy = false;
  let attempts = 0;
  let retryAt = 0;

  async function sendDue(nowMs) {
    const { due, since } = lastReportDue(nowMs);
    const last = getLastReportAt();
    // First start ever: the evening that has already passed is not reported.
    if (last === null) return setLastReportAt(due);
    if (last >= due) return undefined;

    try {
      await api.sendMessage(ownerId, reportText(readUsers(), since, ownerId), {}, AbortSignal.timeout(REQUEST_TIMEOUT_MS));
    } catch (error) {
      attempts += 1;
      logger.error(`Daily report: attempt ${attempts} failed:`, error.description || error.name || "unknown error");
      if (attempts < MAX_ATTEMPTS) {
        retryAt = nowMs + FIRST_RETRY_MS * 2 ** (attempts - 1);
        return undefined;
      }
      attempts = 0;
      return setLastReportAt(due);
    }
    attempts = 0;
    setLastReportAt(due);
    // Saved at once, so that a restart cannot send the same report again.
    return onSent();
  }

  async function check() {
    const nowMs = now();
    if (busy || !isReady() || nowMs < retryAt) return;
    busy = true;
    try {
      await sendDue(nowMs);
    } catch (error) {
      logger.error("Daily report: check failed:", error.name || "unknown error");
    } finally {
      busy = false;
    }
  }

  function start() {
    setInterval(check, CHECK_INTERVAL_MS).unref();
  }

  return { start, check };
}

module.exports = { createDailyReport, lastReportDue, reportText };

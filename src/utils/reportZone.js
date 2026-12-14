"use strict";

const REPORT_TIME_ZONE = "Europe/Madrid";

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

module.exports = { localAsUtc };

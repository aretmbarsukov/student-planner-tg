// School year rules for the builder: holiday rows and the Week 1 / Week 2 anchor.
// Loaded as a classic script (window.SPSchoolYear) and requireable from Node for
// tests. The limits match the server, the iPhone script and the Android app.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.SPSchoolYear = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  const MAX_VACATIONS = 20;
  const MAX_VACATION_DAYS = 200;
  const MAX_VACATION_NAME = 40;
  // A Monday that starts a Week 1: it keeps the odd calendar weeks of 2026 as Week 1.
  const DEFAULT_WEEK_ANCHOR = "2025-12-29";
  const DAY_MS = 86400000;

  /** Days since 1970-01-01 for a real YYYY-MM-DD between 2000 and 2100, else null. */
  function dayNumber(value) {
    if (typeof value !== "string") return null;
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (year < 2000 || year > 2100) return null;
    const ms = Date.UTC(year, month - 1, day);
    const back = new Date(ms);
    if (back.getUTCFullYear() !== year || back.getUTCMonth() !== month - 1 || back.getUTCDate() !== day) return null;
    return Math.round(ms / DAY_MS);
  }

  function isoFromDayNumber(number) {
    return new Date(number * DAY_MS).toISOString().slice(0, 10);
  }

  // 1970-01-01 was a Thursday, so (n + 3) % 7 is 0 on Mondays.
  function mondayNumber(number) {
    return number - ((((number + 3) % 7) + 7) % 7);
  }

  /** The person's own calendar date, not the UTC one. */
  function localISO(date) {
    const d = date instanceof Date ? date : new Date();
    const pad = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** 1 or 2: the week of an alternating timetable that the day belongs to. */
  function weekNumberOn(anchor, iso) {
    const start = dayNumber(anchor) ?? dayNumber(DEFAULT_WEEK_ANCHOR);
    const day = dayNumber(iso);
    if (day === null) return 1;
    const weeks = Math.floor((day - mondayNumber(start)) / 7);
    return (((weeks % 2) + 2) % 2) + 1;
  }

  /** The Monday to store so that the week containing [iso] is Week [weekNumber]. */
  function anchorFor(iso, weekNumber) {
    const day = dayNumber(iso);
    if (day === null) return DEFAULT_WEEK_ANCHOR;
    const monday = mondayNumber(day);
    return isoFromDayNumber(weekNumber === 2 ? monday - 7 : monday);
  }

  function cleanName(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, MAX_VACATION_NAME) : "";
  }

  function sortByStart(list) {
    return list.sort((a, b) => a.from.localeCompare(b.from));
  }

  /**
   * Checks the builder's holiday rows. Rows left completely empty are ignored.
   * error is null, "dates", "order", "tooLong" or "tooMany"; index is the row.
   */
  function checkVacations(rows) {
    const vacations = [];
    const list = Array.isArray(rows) ? rows : [];
    for (let index = 0; index < list.length; index++) {
      const row = list[index] || {};
      const from = typeof row.from === "string" ? row.from.trim() : "";
      const to = typeof row.to === "string" ? row.to.trim() : "";
      const name = cleanName(row.name);
      if (!from && !to && !name) continue;
      const start = dayNumber(from);
      const end = dayNumber(to);
      if (start === null || end === null) return { vacations: [], error: "dates", index };
      if (end < start) return { vacations: [], error: "order", index };
      if (end - start + 1 > MAX_VACATION_DAYS) return { vacations: [], error: "tooLong", index };
      if (vacations.length >= MAX_VACATIONS) return { vacations: [], error: "tooMany", index };
      vacations.push({ from, to, name });
    }
    return { vacations: sortByStart(vacations), error: null };
  }

  /** Holidays from a saved timetable: broken entries are dropped, as on the server. */
  function vacationsFromConfig(value) {
    if (!Array.isArray(value)) return [];
    const result = [];
    for (const item of value) {
      if (result.length >= MAX_VACATIONS) break;
      if (!item || typeof item !== "object") continue;
      const start = dayNumber(item.from);
      const end = dayNumber(item.to);
      if (start === null || end === null || end < start || end - start + 1 > MAX_VACATION_DAYS) continue;
      result.push({ from: item.from, to: item.to, name: cleanName(item.name) });
    }
    return sortByStart(result);
  }

  return {
    MAX_VACATIONS,
    MAX_VACATION_DAYS,
    MAX_VACATION_NAME,
    DEFAULT_WEEK_ANCHOR,
    localISO,
    weekNumberOn,
    anchorFor,
    checkVacations,
    vacationsFromConfig
  };
});

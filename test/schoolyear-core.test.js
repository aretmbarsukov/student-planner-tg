"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  MAX_VACATIONS,
  weekNumberOn,
  anchorFor,
  checkVacations,
  vacationsFromConfig
} = require("../public/js/schoolyear-core.js");

test("builder: without an anchor the weeks follow 2026 and keep alternating after New Year", () => {
  const weeks = ["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"]
    .map(day => weekNumberOn("", day));
  assert.deepEqual(weeks, [1, 2, 1, 2, 1]);
});

test("builder: «this week is Week N» gives a Monday anchor that keeps N for every day of the week", () => {
  assert.equal(anchorFor("2026-12-16", 1), "2026-12-14");
  assert.equal(anchorFor("2026-12-16", 2), "2026-12-07");
  // Sunday belongs to the week that started six days earlier.
  assert.equal(anchorFor("2026-12-20", 1), "2026-12-14");
  for (const day of ["2026-12-14", "2026-12-17", "2026-12-20", "2027-01-03", "2027-01-04"]) {
    for (const week of [1, 2]) assert.equal(weekNumberOn(anchorFor(day, week), day), week, `${day} ${week}`);
  }
});

test("builder: filled holiday rows are trimmed and sorted, empty rows are ignored", () => {
  const result = checkVacations([
    { from: "2027-03-29", to: "2027-04-04", name: "  Весняні   канікули " },
    { from: "", to: "", name: "" },
    { from: "2026-12-28", to: "2027-01-11", name: "" }
  ]);
  assert.equal(result.error, null);
  assert.deepEqual(result.vacations, [
    { from: "2026-12-28", to: "2027-01-11", name: "" },
    { from: "2027-03-29", to: "2027-04-04", name: "Весняні канікули" }
  ]);
});

test("builder: a holiday row with a problem names the problem and the row", () => {
  assert.deepEqual(checkVacations([{ from: "2027-01-01", to: "" }]), { vacations: [], error: "dates", index: 0 });
  assert.deepEqual(checkVacations([{ from: "", to: "", name: "Літо" }]), { vacations: [], error: "dates", index: 0 });
  assert.deepEqual(
    checkVacations([{ from: "2026-12-28", to: "2027-01-11" }, { from: "2027-02-10", to: "2027-02-01" }]),
    { vacations: [], error: "order", index: 1 }
  );
  assert.deepEqual(checkVacations([{ from: "2027-01-01", to: "2027-12-31" }]), { vacations: [], error: "tooLong", index: 0 });
  const many = Array.from({ length: MAX_VACATIONS + 1 }, (_, i) => {
    const day = String(i + 1).padStart(2, "0");
    return { from: `2027-05-${day}`, to: `2027-05-${day}` };
  });
  assert.equal(checkVacations(many).error, "tooMany");
  assert.equal(checkVacations(many.slice(0, MAX_VACATIONS)).error, null);
});

test("builder: holidays from a preset are cleaned like on the server", () => {
  assert.deepEqual(vacationsFromConfig([
    { from: "2027-06-01", to: "2027-08-31", name: "Літо" },
    { from: "2027-02-30", to: "2027-03-02" },
    { from: "2027-02-10", to: "2027-02-01" },
    "2027-05-01",
    null
  ]), [{ from: "2027-06-01", to: "2027-08-31", name: "Літо" }]);
  assert.deepEqual(vacationsFromConfig(undefined), []);
  assert.deepEqual(vacationsFromConfig({}), []);
});

"use strict";

// Holidays (date ranges without lessons) and the Week 1 / Week 2 anchor: how the
// server accepts them from the builder, and how the iPhone script shows them.
const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeConfig } = require("../src/schedule/normalize");

const schedule = extra => ({
  schedule: {
    timetable: { 1: ["Математика", "Фізика"], 2: ["Історія"], 3: ["Хімія"], 4: ["Англійська"], 5: ["Біологія"] },
    ...extra
  }
});

test("valid holidays are kept, trimmed and sorted by the first day", () => {
  const config = normalizeConfig(schedule({
    vacations: [
      { from: "2027-03-29", to: "2027-04-04", name: "  Весняні   канікули " },
      { from: "2026-12-27", to: "2027-01-11", name: "Зимові" },
      { from: "2027-06-01", to: "2027-08-31" }
    ]
  }), "uk");
  assert.deepEqual(config.schedule.vacations, [
    { from: "2026-12-27", to: "2027-01-11", name: "Зимові" },
    { from: "2027-03-29", to: "2027-04-04", name: "Весняні канікули" },
    { from: "2027-06-01", to: "2027-08-31", name: "" }
  ]);
});

test("broken holidays are dropped instead of failing the whole timetable", () => {
  const config = normalizeConfig(schedule({
    vacations: [
      null,
      "2026-12-27",
      { from: "2026-12-27" },
      { from: "2026-13-01", to: "2026-13-05" },
      { from: "2026-02-29", to: "2026-03-02" },
      { from: "2027-01-11", to: "2026-12-27" },
      { from: "2026-06-01", to: "2026-12-31" },
      { from: "27.12.2026", to: "11.01.2027" },
      { from: "2026-12-27", to: "2026-12-27", name: "Один день" }
    ]
  }), "uk");
  assert.deepEqual(config.schedule.vacations, [{ from: "2026-12-27", to: "2026-12-27", name: "Один день" }]);
});

test("at most 20 holidays with names up to 40 characters", () => {
  const many = Array.from({ length: 30 }, (_, index) => {
    const day = String(index + 1).padStart(2, "0");
    return { from: `2027-01-${day}`, to: `2027-01-${day}`, name: "Д".repeat(60) };
  });
  const config = normalizeConfig(schedule({ vacations: many }), "uk");
  assert.equal(config.schedule.vacations.length, 20);
  assert.ok(config.schedule.vacations.every(item => item.name.length === 40));
});

test("no holidays gives an empty list, also for a non-array value", () => {
  assert.deepEqual(normalizeConfig(schedule({}), "uk").schedule.vacations, []);
  assert.deepEqual(normalizeConfig(schedule({ vacations: { from: "2026-12-27" } }), "uk").schedule.vacations, []);
});

test("the week anchor becomes the Monday of its week; a broken one is left out", () => {
  // 2027-01-06 is a Wednesday; its Monday is 2027-01-04.
  assert.equal(normalizeConfig(schedule({ weekAnchor: "2027-01-06" }), "uk").schedule.weekAnchor, "2027-01-04");
  assert.equal(normalizeConfig(schedule({ weekAnchor: "2027-01-04" }), "uk").schedule.weekAnchor, "2027-01-04");
  // A Sunday belongs to the week that started six days earlier.
  assert.equal(normalizeConfig(schedule({ weekAnchor: "2027-01-10" }), "uk").schedule.weekAnchor, "2027-01-04");
  for (const broken of ["", "2027-02-30", "06.01.2027", 20270106, null, "1899-12-31"]) {
    assert.equal("weekAnchor" in normalizeConfig(schedule({ weekAnchor: broken }), "uk").schedule, false, String(broken));
  }
});

// ---------------------------------------------------------------------------
// iPhone script
// ---------------------------------------------------------------------------
const { runScript, choicesFor } = require("./helpers/scriptable");

const WINTER = { from: "2026-12-28", to: "2027-01-11", name: "Зимові канікули" };

function iphonePreset(extra = {}) {
  return normalizeConfig(schedule(extra), "uk");
}

function storeFile(result) {
  return Object.keys(result.files).find(file => /^student-planner-.*\.json$/.test(file) && !file.endsWith("-update.json"));
}

function storeOf(result) {
  return JSON.parse(result.files[storeFile(result)]);
}

async function widgetAt(preset, now, extra = {}) {
  const result = await runScript({ preset, now: now.getTime(), ...extra });
  assert.equal(result.error, null, result.error && result.error.stack);
  assert.deepEqual(result.issues, []);
  return result;
}

const hasText = (result, pattern) => result.shown.some(text => pattern.test(text));

test("iPhone: on a holiday the widget shows its name and the days left, not the lessons", async () => {
  // Tuesday 29 December 2026: Tuesday has «Історія».
  const result = await widgetAt(iphonePreset({ vacations: [WINTER] }), new Date(2026, 11, 29, 10, 0));
  assert.ok(hasText(result, /🎄 Зимові канікули/), result.shown.join(" | "));
  assert.ok(hasText(result, /ще 14 днів/), result.shown.join(" | "));
  assert.ok(!hasText(result, /Історія/), "no lessons during the holidays");
  assert.ok(!hasText(result, /Вільний день/));
});

test("iPhone: the last day of the holidays says so, the next day shows lessons again", async () => {
  const preset = iphonePreset({ vacations: [WINTER] });
  const last = await widgetAt(preset, new Date(2027, 0, 11, 10, 0));
  assert.ok(hasText(last, /останній день канікул/), last.shown.join(" | "));
  // Tuesday 12 January 2027, before the first lesson.
  const back = await widgetAt(preset, new Date(2027, 0, 12, 8, 0));
  assert.ok(hasText(back, /Історія/), back.shown.join(" | "));
  assert.ok(!hasText(back, /канікул/));
});

test("iPhone: a holiday without a name is called «Канікули»; the emoji follows the season", async () => {
  const summer = { from: "2027-06-01", to: "2027-08-31" };
  const result = await widgetAt(iphonePreset({ vacations: [summer] }), new Date(2027, 6, 15, 12, 0));
  assert.ok(hasText(result, /☀️ Канікули/), result.shown.join(" | "));
  assert.ok(hasText(result, /ще 48 днів/), result.shown.join(" | "));
});

test("iPhone: holiday evenings keep the countdown; only the last evening previews the first school day", async () => {
  const preset = iphonePreset({ vacations: [{ from: "2027-06-01", to: "2027-08-31", name: "Літо" }] });
  // Thursday 15 July, 21:00: an ordinary evening would preview tomorrow.
  const evening = await widgetAt(preset, new Date(2027, 6, 15, 21, 0));
  assert.ok(hasText(evening, /☀️ Літо/), evening.shown.join(" | "));
  assert.ok(!hasText(evening, /Хімія|Англійська|Біологія/));
  // Tuesday 31 August, 20:30: tomorrow (Wednesday 1 September) has «Хімія».
  const lastEvening = await widgetAt(preset, new Date(2027, 7, 31, 20, 30));
  assert.ok(hasText(lastEvening, /Хімія/), lastEvening.shown.join(" | "));
});

test("iPhone: no lesson reminders during the holidays, they start again after them", async () => {
  const preset = { ...iphonePreset({ vacations: [WINTER] }) };
  preset.settings = { ...preset.settings, reminders: { lessons: 10 } };
  // Sunday 10 January 2027: the next three days are 10 and 11 January (holidays) and Tuesday 12.
  const result = await widgetAt(preset, new Date(2027, 0, 10, 10, 0));
  assert.ok(result.notifications.length > 0, "the Tuesday lessons are reminded");
  for (const item of result.notifications) {
    assert.ok(item.at >= new Date(2027, 0, 12).getTime(), new Date(item.at).toString());
  }
});

test("iPhone: a lesson added for one date during the holidays is still shown", async () => {
  const preset = iphonePreset({ vacations: [WINTER] });
  const first = await widgetAt(preset, new Date(2026, 11, 29, 10, 0));
  const store = storeOf(first);
  // Slot 2 is free on Wednesday; slot 1 has «Хімія» on an ordinary Wednesday.
  store.schedule.overrides["2026-12-30"] = { isDayOff: false, slots: { 2: { subject: "Консультація", room: "12" } } };
  const files = { ...first.files, [storeFile(first)]: JSON.stringify(store) };
  const result = await widgetAt(preset, new Date(2026, 11, 30, 8, 0), { files });
  assert.ok(hasText(result, /Консультація/), result.shown.join(" | "));
  // Wednesday's own lesson stays away.
  assert.ok(!hasText(result, /Хімія/));
});

test("iPhone: no weekend summary during the holidays, the countdown stays", async () => {
  // Saturday 2 January 2027.
  const result = await widgetAt(iphonePreset({ vacations: [WINTER] }), new Date(2027, 0, 2, 12, 0));
  assert.ok(hasText(result, /🎄 Зимові канікули/), result.shown.join(" | "));
});

test("iPhone: the Schedule menu adds and deletes holidays", async () => {
  const now = new Date(2026, 11, 16, 12, 0).getTime();
  const first = await runScript({ preset: iphonePreset(), now });
  const options = { preset: iphonePreset(), now, files: first.files, runsInWidget: false };
  const path = await choicesFor(options, ["Розклад", "Додати канікули"]);
  // An explanation (Далі), the first day (today), the last day (one day later), a name (Зберегти).
  const added = await runScript({ ...options, choices: [...path, 0, 0, 1, 0], texts: ["Зимові"] });
  assert.equal(added.error, null, added.error && added.error.stack);
  assert.deepEqual(added.issues, []);
  assert.deepEqual(storeOf(added).schedule.vacations, [{ from: "2026-12-16", to: "2026-12-17", name: "Зимові" }]);

  const again = { ...options, files: added.files };
  const row = await choicesFor(again, ["Розклад", "Зимові"]);
  const removed = await runScript({ ...again, choices: [...row, 0] });
  assert.equal(removed.error, null, removed.error && removed.error.stack);
  assert.deepEqual(storeOf(removed).schedule.vacations, []);
});

// Week 1 has «Математика» on Monday, Week 2 has «Фізика».
function alternatingPreset(extra = {}) {
  return normalizeConfig({
    schedule: {
      timetable: { 1: ["Математика"] },
      timetableB: { 1: ["Фізика"] },
      alternatingWeeks: true,
      ...extra
    }
  }, "uk");
}

async function mondaySubject(preset, year, month, day, extra = {}) {
  const result = await widgetAt(preset, new Date(year, month, day, 8, 0), extra);
  const maths = hasText(result, /Математика/);
  const physics = hasText(result, /Фізика/);
  assert.notEqual(maths, physics, result.shown.join(" | "));
  return maths ? "Математика" : "Фізика";
}

test("iPhone: Week 1 and Week 2 stay as they were in 2026 and keep alternating after New Year", async () => {
  const preset = alternatingPreset();
  // Calendar weeks 51, 52 and 53 of 2026, then weeks 1 and 2 of 2027. 2026 has 53
  // weeks, so «odd week = Week 1» would give Week 1 twice in a row on 4 January.
  assert.equal(await mondaySubject(preset, 2026, 11, 14), "Математика");
  assert.equal(await mondaySubject(preset, 2026, 11, 21), "Фізика");
  assert.equal(await mondaySubject(preset, 2026, 11, 28), "Математика");
  assert.equal(await mondaySubject(preset, 2027, 0, 4), "Фізика");
  assert.equal(await mondaySubject(preset, 2027, 0, 11), "Математика");
});

test("iPhone: the builder's «this week is Week 1» is used", async () => {
  // 11 January 2027 is in an even calendar week, which used to be Week 2.
  const preset = alternatingPreset({ weekAnchor: "2027-01-11" });
  assert.equal(await mondaySubject(preset, 2027, 0, 4), "Фізика");
  assert.equal(await mondaySubject(preset, 2027, 0, 11), "Математика");
  assert.equal(await mondaySubject(preset, 2027, 0, 18), "Фізика");
});

test("iPhone: the Schedule menu switches the current week", async () => {
  const now = new Date(2026, 11, 14, 8, 0).getTime();
  const preset = alternatingPreset();
  const first = await runScript({ preset, now });
  const options = { preset, now, files: first.files, runsInWidget: false };
  const path = await choicesFor(options, ["Розклад", "Зараз іде: Тиждень 1"]);
  // 0 is Week 1, 1 is Week 2.
  const switched = await runScript({ ...options, choices: [...path, 1] });
  assert.equal(switched.error, null, switched.error && switched.error.stack);
  assert.equal(storeOf(switched).schedule.weekAnchor, "2026-12-07");
  assert.equal(await mondaySubject(preset, 2026, 11, 14, { files: switched.files }), "Фізика");
});

"use strict";

// A changed timetable from the bot is a new iPhone script with a new state file.
// Tasks, grades, absences and date changes of the same class must not be lost.
const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeConfig } = require("../src/schedule/normalize");
const { runScript } = require("./helpers/scriptable");

function preset(presetId, group, extra = {}) {
  const config = normalizeConfig({
    profile: { group },
    schedule: {
      slots: [{ start: "09:00", end: "09:45" }],
      subjects: [{ id: "subj_1", name: "Maths" }],
      timetable: { 1: ["subj_1"], 2: ["subj_1"] }
    },
    ...extra
  }, "en");
  return { ...config, presetId: String(presetId) };
}

function savedState(group) {
  const state = preset("1765000000000", group);
  state.tasks = [{ id: "t1", title: "Essay", subject: "Maths", dateISO: "2026-12-20", dueTime: "18:00", done: false, doneAt: null }];
  state.exams = [{ id: "e1", subject: "Maths", dateISO: "2026-12-10", topic: "", grade: "9" }];
  state.attendance = { subj_1: { present: 4, absent: 1 } };
  state.schedule.overrides = { "2026-12-22": { isDayOff: true, slots: {} } };
  return JSON.stringify(state);
}

const stateOf = (result, id) => JSON.parse(result.files[`student-planner-${id}.json`]);

test("a new script for the same class keeps tasks, grades, absences and date changes", async () => {
  const result = await runScript({
    preset: preset("1766000000000", "Test-7A"),
    files: { "student-planner-1765000000000.json": savedState("Test-7A") }
  });
  assert.equal(result.error, null);
  const state = stateOf(result, "1766000000000");
  assert.deepEqual(state.tasks.map(task => task.title), ["Essay"]);
  assert.deepEqual(state.exams.map(exam => exam.grade), ["9"]);
  assert.deepEqual(state.attendance.subj_1, { present: 4, absent: 1 });
  assert.equal(state.schedule.overrides["2026-12-22"].isDayOff, true);
});

test("a script for another class on the same phone starts clean", async () => {
  const result = await runScript({
    preset: preset("1766000000000", "Test-2B"),
    files: { "student-planner-1765000000000.json": savedState("Test-7A") }
  });
  assert.equal(result.error, null);
  const state = stateOf(result, "1766000000000");
  assert.deepEqual(state.tasks, []);
  assert.deepEqual(state.attendance, {});
});

test("grades typed in the builder replace the old builder grades, phone grades stay", async () => {
  const withGrade = preset("1766000000000", "Test-7A", { grades: [8] });
  const result = await runScript({
    preset: withGrade,
    files: { "student-planner-1765000000000.json": savedState("Test-7A") }
  });
  const state = stateOf(result, "1766000000000");
  assert.deepEqual(state.exams.map(exam => exam.grade).sort(), ["8", "9"]);

  const changed = await runScript({
    preset: preset("1767000000000", "Test-7A", { grades: [7] }),
    files: result.files
  });
  const next = stateOf(changed, "1767000000000");
  assert.deepEqual(next.exams.map(exam => exam.grade).sort(), ["7", "9"], "8 was changed to 7 in the builder");
});

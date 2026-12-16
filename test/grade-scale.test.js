"use strict";

// Grading scales 0-10, 1-12, 1-5 and 0-100: the bot keeps the chosen scale,
// the iPhone script checks grades against it and can move existing grades.
const assert = require("node:assert/strict");
const test = require("node:test");
const { runScript, choicesFor } = require("./helpers/scriptable");
const { normalizeConfig } = require("../src/schedule/normalize");

const STATE = "student-planner-state.json";
const NOW = new Date(2026, 11, 16, 10, 0).getTime();

function preset(settings = {}, exams = []) {
  return normalizeConfig({
    schedule: { timetable: { 1: ["Математика", "Фізика"], 3: ["Хімія"] }, startTime: "08:30", lessonDuration: 45, breakDuration: 10 },
    exams,
    settings
  }, "uk");
}

test("the bot keeps one of four scales and checks grades and the target against it", () => {
  assert.equal(preset().settings.gradeScale, 10);
  assert.equal(preset({ gradeScale: 12 }).settings.gradeScale, 12);
  assert.equal(preset({ gradeScale: "100" }).settings.gradeScale, 100);
  for (const bad of [7, -5, "abc", null, 1e9]) assert.equal(preset({ gradeScale: bad }).settings.gradeScale, 10, String(bad));

  const twelve = normalizeConfig({ grades: [11, 12, 13, -1], settings: { gradeScale: 12, gpaTarget: 11.5 } }, "uk");
  assert.deepEqual(twelve.exams.map(exam => exam.grade), ["11", "12"]);
  assert.equal(twelve.settings.gpaTarget, 11.5);
  const five = normalizeConfig({ grades: [4, 5, 6], settings: { gradeScale: 5, gpaTarget: 9 } }, "uk");
  assert.deepEqual(five.exams.map(exam => exam.grade), ["4", "5"]);
  assert.equal(five.settings.gpaTarget, 5, "the target never goes above the scale");
});

test("every widget draws with each scale and the average tile counts grades above 10", async () => {
  for (const scale of [10, 12, 5, 100]) {
    const grade = String(scale === 5 ? 4 : scale - 1);
    const base = preset(
      { gradeScale: scale, gpaTarget: scale === 5 ? 4.5 : scale - 0.5, layout: { statTiles: ["gpa", "tasks", "exams"] } },
      [{ subject: "Математика", dateISO: "2026-12-10", grade }]
    );
    for (const family of ["small", "medium", "large", "accessoryRectangular"]) {
      const result = await runScript({ preset: base, now: NOW, family });
      assert.equal(result.error, null, `${scale} ${family}: ${result.error && result.error.stack}`);
      assert.deepEqual(result.issues, [], `${scale} ${family}`);
    }
    const large = await runScript({ preset: base, now: NOW, family: "large" });
    assert.ok(large.shown.some(text => text === Number(grade).toFixed(1)), `${scale}: the average ${grade} is not shown`);
  }
});

test("the iPhone menu changes the scale and moves the grades when asked", async () => {
  const base = preset({ gpaTarget: 8 }, [
    { subject: "Математика", dateISO: "2026-12-10", grade: "9" },
    { subject: "Фізика", dateISO: "2026-12-11", grade: "" }
  ]);
  const first = await runScript({ preset: base, now: NOW });
  const files = first.files;
  const options = { preset: base, now: NOW, files, runsInWidget: false };
  const path = await choicesFor(options, ["Персоналізація", "Шкала оцінок"]);

  // 1-12 is the second scale; the first button converts.
  const converted = await runScript({ ...options, choices: [...path, 1, 0] });
  assert.equal(converted.error, null, converted.error && converted.error.stack);
  const store = JSON.parse(converted.files[STATE]);
  assert.equal(store.settings.gradeScale, 12);
  assert.deepEqual(store.exams.map(exam => exam.grade), ["10.8", ""]);
  assert.equal(store.settings.gpaTarget, 9.6);

  // "Keep as they are": the numbers stay, only the scale changes.
  // The cancel button of an alert answers -1.
  const kept = await runScript({ ...options, choices: [...path, 3, -1] });
  const keptStore = JSON.parse(kept.files[STATE]);
  assert.equal(keptStore.settings.gradeScale, 100);
  assert.deepEqual(keptStore.exams.map(exam => exam.grade), ["9", ""]);
  assert.equal(keptStore.settings.gpaTarget, 8);
});

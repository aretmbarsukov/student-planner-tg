"use strict";

// Clock changes, checked in a real European time zone. The test machine (and CI)
// usually runs in UTC, where a "summer time" date is an ordinary day, so the
// script runs in a child process with TZ set, and the drawn texts are checked.
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { execFileSync } = require("node:child_process");

const CHILD = `
const { runScript } = require(${JSON.stringify(path.join(__dirname, "helpers", "scriptable.js"))});
const { normalizeConfig } = require(${JSON.stringify(path.join(__dirname, "..", "src", "schedule", "normalize.js"))});
const preset = normalizeConfig({
  profile: { group: "Test-10A" },
  schedule: {
    timetable: { 1: ["Maths", "Physics", "History"], 2: ["Chemistry"], 3: ["Art"], 4: ["Music"], 5: ["Biology"] },
    startTime: "08:30", lessonDuration: 45, breakDuration: 10
  }
}, "en");
const cases = JSON.parse(process.argv[1]);
(async () => {
  const out = [];
  for (const [y, m, d, h, min] of cases) {
    const now = new Date(y, m - 1, d, h, min).getTime();
    const result = await runScript({ preset, now, family: "large" });
    out.push({
      error: result.error ? String(result.error.stack || result.error) : null,
      issues: result.issues,
      offset: new Date(now).getTimezoneOffset(),
      shown: result.shown
    });
  }
  process.stdout.write(JSON.stringify(out));
})();
`;

function runIn(timeZone, cases) {
  const text = execFileSync(process.execPath, ["-e", CHILD, JSON.stringify(cases)], {
    env: { ...process.env, TZ: timeZone },
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024
  });
  return JSON.parse(text);
}

test("the Monday after a clock change shows the right lesson at the right time", () => {
  // Kyiv: summer time starts on 28 March 2027 and ends on 25 October 2026.
  const [spring, autumn, plain] = runIn("Europe/Kyiv", [
    [2027, 3, 29, 8, 40],
    [2026, 10, 26, 9, 30],
    [2026, 12, 14, 8, 40]
  ]);
  assert.equal(spring.offset, -180, "the child really runs on summer time");
  assert.equal(autumn.offset, -120);
  for (const [label, result] of Object.entries({ spring, autumn, plain })) {
    assert.equal(result.error, null, label);
    assert.deepEqual(result.issues, [], label);
  }
  // 08:40 is in the first lesson, 09:30 in the second one, whatever the clock did.
  assert.ok(spring.shown.some(text => text.includes("Maths")), "spring: Maths is drawn");
  assert.ok(spring.shown.some(text => text.includes("08:30")), "spring: its start time is 08:30");
  assert.ok(autumn.shown.some(text => text.includes("Physics")), "autumn: Physics is drawn");
  assert.ok(autumn.shown.some(text => text.includes("09:25")), "autumn: its start time is 09:25");
  assert.ok(!autumn.shown.some(text => /\b(07|10):25\b/.test(text)), "autumn: no lesson time is an hour off");
});

test("the night of the change itself draws without errors", () => {
  const results = runIn("Europe/Kyiv", [
    [2027, 3, 28, 2, 59], [2027, 3, 28, 4, 1],
    [2026, 10, 25, 3, 30], [2026, 10, 25, 4, 30]
  ]);
  for (const result of results) {
    assert.equal(result.error, null);
    assert.deepEqual(result.issues, []);
  }
});

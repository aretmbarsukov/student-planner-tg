"use strict";

// What the builder and the server make of grades, rooms, dates and week flags.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { normalizeConfig } = require("../src/schedule/normalize");

const publicCopy = fs.mkdtempSync(path.join(os.tmpdir(), "sp-validation-"));
fs.cpSync(path.join(__dirname, "..", "public", "js"), publicCopy, { recursive: true });
fs.writeFileSync(path.join(publicCopy, "package.json"), JSON.stringify({ type: "module" }));
test.after(() => fs.rmSync(publicCopy, { recursive: true, force: true }));
const importPublic = file => import(pathToFileURL(path.join(publicCopy, file)).href);

const base = extra => ({
  schedule: {
    slots: [{ start: "09:00", end: "09:45" }],
    subjects: [{ id: "subj_1", name: "Maths" }],
    timetable: { 1: ["subj_1"] }
  },
  ...extra
});

const grades = config => config.exams.filter(exam => exam.id.startsWith("grade_")).map(exam => exam.grade);

test("an empty grades field gives no grades (it used to give a 0)", async () => {
  const { parseGradeList } = await importPublic("util.js");
  assert.deepEqual(parseGradeList("", 10), []);
  assert.deepEqual(parseGradeList(" , ,", 10), []);
  assert.deepEqual(parseGradeList("8, 9.5, 7", 10), [8, 9.5, 7]);
  assert.deepEqual(parseGradeList("8,,x,11", 10), [8], "text and values above the scale are dropped");
  assert.deepEqual(parseGradeList("11; 12", 12), [11, 12], "the chosen scale is used");
  assert.deepEqual(parseGradeList("0", 10), [0], "a real 0 stays");

  assert.deepEqual(grades(normalizeConfig(base({ grades: [""] }))), []);
  assert.deepEqual(grades(normalizeConfig(base({ grades: [null, "", " ", true, {}] }))), []);
  assert.deepEqual(grades(normalizeConfig(base({ grades: ["8", 9, "x", 0] }))), ["8", "9", "0"]);
});

test("the grade item is named in the person's language", () => {
  const exam = normalizeConfig(base({ grades: [8] }), "uk").exams[0];
  assert.equal(exam.subject, "Попередня оцінка");
  assert.equal(normalizeConfig(base({ grades: [8] }), "en").exams[0].subject, "Previous grade");
});

test("the default room is bounded text", () => {
  assert.equal(normalizeConfig(base({ profile: { defaultRoom: "x".repeat(5000) } })).profile.defaultRoom.length, 120);
  assert.equal(normalizeConfig(base({ profile: { defaultRoom: { a: 1 } } })).profile.defaultRoom, "");
  assert.equal(normalizeConfig(base({ profile: { defaultRoom: 214 } })).profile.defaultRoom, "214");
});

test("an exam date must be a real date", () => {
  const today = new Date().toISOString().slice(0, 10);
  const exams = normalizeConfig(base({
    exams: [{ subject: "A", dateISO: "2026-99-99" }, { subject: "B", dateISO: "2027-02-30" }, { subject: "C", dateISO: "2027-01-15" }]
  })).exams;
  assert.deepEqual(exams.map(exam => exam.dateISO), [today, today, "2027-01-15"]);
});

test("alternatingWeeks takes only a real yes or no", () => {
  const weeks = value => normalizeConfig(base({ schedule: { ...base().schedule, alternatingWeeks: value } })).schedule.alternatingWeeks;
  assert.equal(weeks("false"), false);
  assert.equal(weeks(false), false);
  assert.equal(weeks("true"), true);
  assert.equal(weeks(true), true);
  assert.equal(weeks("yes please"), false, "unclear values fall back to whether Week 2 has lessons");
});

test("a new subject id never repeats one restored from a draft with gaps", async () => {
  const { nextSubjectSeq } = await importPublic("util.js");
  assert.equal(nextSubjectSeq([{ id: "subj_1" }, { id: "subj_3" }]), 3, "not 2, the old count");
  assert.equal(nextSubjectSeq([{ id: "maths" }, { id: "subj_12" }, null]), 12);
  assert.equal(nextSubjectSeq([]), 0);
  assert.equal(nextSubjectSeq(undefined), 0);
});

test("today is the students' date, not the server's UTC date", () => {
  const { schoolTodayISO } = require("../src/schedule/normalize");
  const lateEvening = Date.UTC(2026, 11, 20, 22, 30); // 00:30 in Kyiv, 23:30 in Madrid
  assert.equal(schoolTodayISO("uk", lateEvening), "2026-12-21");
  assert.equal(schoolTodayISO("es", lateEvening), "2026-12-20");
});

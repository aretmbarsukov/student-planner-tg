"use strict";

// Reminders on iPhone: local notifications before lessons, task deadlines and
// exams. All of them are off until the person turns them on in the menu.
const assert = require("node:assert/strict");
const test = require("node:test");
const { runScript, choicesFor } = require("./helpers/scriptable");
const { normalizeConfig } = require("../src/schedule/normalize");

// Tuesday 15 December 2026, 10:00.
const NOW = new Date(2026, 11, 15, 10, 0).getTime();
const MIN = 60 * 1000;
const OTHER_SCRIPT = { identifier: "other-script:water", title: "Drink water", body: "", at: NOW + 60 * MIN };

function preset(extra = {}) {
  const base = normalizeConfig({
    schedule: {
      // 1 = Monday ... 5 = Friday.
      timetable: { 2: ["Математика", "Фізика", "Хімія", "Біологія"], 3: ["Історія"], 4: ["Англійська"] },
      startTime: "08:30",
      lessonDuration: 45,
      breakDuration: 10
    }
  }, "uk");
  return { ...base, ...extra, settings: { ...base.settings, ...(extra.settings || {}) } };
}

const at = (day, hh, mm) => new Date(2026, 11, day, hh, mm).getTime();
const ours = list => list.filter(item => item.identifier !== OTHER_SCRIPT.identifier);

function storeOf(result) {
  const name = Object.keys(result.files).find(file => /^student-planner-.*\.json$/.test(file) && !file.endsWith("-update.json"));
  return JSON.parse(result.files[name]);
}

test("reminders are off until the person turns them on", async () => {
  const result = await runScript({ preset: preset(), now: NOW, notifications: [OTHER_SCRIPT] });
  assert.equal(result.error, null);
  assert.deepEqual(result.notifications, [OTHER_SCRIPT]);
  assert.equal(result.scheduled, 0);
});

test("lesson reminders come N minutes before each lesson that has not started", async () => {
  const withLessons = preset({ settings: { reminders: { lessons: 10 } } });
  const result = await runScript({ preset: withLessons, now: NOW, notifications: [OTHER_SCRIPT] });
  assert.equal(result.error, null, result.error && result.error.stack);
  assert.deepEqual(result.issues, []);
  const store = storeOf(result);
  const starts = store.schedule.slots.map(slot => slot.start);
  const expected = [];
  // Today: only the lessons that start more than 10 minutes from now.
  for (const [day, count] of [[15, 4], [16, 1], [17, 1]]) {
    for (const start of starts.slice(0, count)) {
      const [hh, mm] = start.split(":").map(Number);
      const time = at(day, hh, mm) - 10 * MIN;
      if (time > NOW) expected.push(time);
    }
  }
  const lessons = ours(result.notifications);
  assert.deepEqual(lessons.map(item => item.at), expected);
  assert.ok(lessons.every(item => /через 10 хв/.test(item.title)), lessons.map(item => item.title).join(" | "));
  assert.ok(lessons.some(item => item.title.startsWith("Історія")));
  assert.ok(result.notifications.some(item => item.identifier === OTHER_SCRIPT.identifier), "another script's notification stays");
});

test("tasks remind an hour before the deadline or the evening before; exams the evening before", async () => {
  const data = preset({
    settings: { reminders: { tasks: true, exams: true } },
    tasks: [
      { id: "t1", title: "Реферат", subject: "Історія", dateISO: "2026-12-16", dueTime: "14:00" },
      { id: "t2", title: "Задачі 1-5", subject: "Математика", dateISO: "2026-12-17" },
      { id: "t3", title: "Вже здано", dateISO: "2026-12-16", dueTime: "12:00", done: true },
      { id: "t4", title: "Минуле", dateISO: "2026-12-14", dueTime: "12:00" },
      { id: "t5", title: "Далеко", dateISO: "2027-03-01", dueTime: "12:00" }
    ],
    exams: [
      { id: "e1", subject: "Хімія", dateISO: "2026-12-18", topic: "Кислоти", grade: "" },
      { id: "e2", subject: "Фізика", dateISO: "2026-12-17", topic: "", grade: "9" }
    ]
  });
  const result = await runScript({ preset: data, now: NOW });
  assert.equal(result.error, null, result.error && result.error.stack);
  assert.deepEqual(result.issues, []);
  const list = result.notifications.map(item => [new Date(item.at).toISOString(), item.title, item.body]);
  assert.deepEqual(result.notifications.map(item => item.at), [at(16, 13, 0), at(16, 19, 0), at(17, 19, 0)], JSON.stringify(list));
  assert.match(result.notifications[0].title, /Реферат/);
  assert.match(result.notifications[1].title, /Задачі 1-5/);
  assert.match(result.notifications[2].title, /Хімія/);
  assert.match(result.notifications[2].body, /Кислоти/);
});

test("the menu turns reminders on and off without touching other scripts", async () => {
  const first = await runScript({ preset: preset(), now: NOW });
  const options = { preset: preset(), now: NOW, files: first.files, runsInWidget: false, notifications: [OTHER_SCRIPT] };
  const lessonsRow = await choicesFor(options, ["Нагадування", "Перед уроком"]);

  // 0 off, 1 five, 2 ten, 3 fifteen minutes.
  const on = await runScript({ ...options, choices: [...lessonsRow, 2] });
  assert.equal(on.error, null, on.error && on.error.stack);
  assert.deepEqual(on.issues, []);
  assert.deepEqual(storeOf(on).settings.reminders, { lessons: 10, tasks: false, exams: false });
  assert.ok(ours(on.notifications).length > 0);

  const offOptions = { ...options, files: on.files, notifications: on.notifications };
  const off = await runScript({ ...offOptions, choices: [...lessonsRow, 0] });
  assert.equal(off.error, null, off.error && off.error.stack);
  assert.deepEqual(storeOf(off).settings.reminders, { lessons: 0, tasks: false, exams: false });
  assert.deepEqual(off.notifications, [OTHER_SCRIPT]);
});

test("a widget run keeps reminders in step with the data and never doubles them", async () => {
  const data = preset({
    settings: { reminders: { lessons: 5, tasks: true } },
    tasks: [{ id: "t1", title: "Реферат", dateISO: "2026-12-16", dueTime: "14:00" }]
  });
  const first = await runScript({ preset: data, now: NOW });
  const later = NOW + 30 * MIN;
  const stillWaiting = first.notifications.filter(item => item.at > later);
  assert.ok(stillWaiting.length < first.notifications.length, "one reminder was shown in between");
  const again = await runScript({ preset: data, now: later, files: first.files, notifications: first.notifications });
  assert.equal(again.error, null);
  assert.equal(again.scheduled, 0, "nothing changed, nothing is scheduled again");
  assert.deepEqual(again.notifications, stillWaiting);

  // The task is done now: its reminder goes, the lesson reminders stay.
  const store = storeOf(first);
  store.tasks[0].done = true;
  const files = { ...first.files };
  const name = Object.keys(files).find(file => /^student-planner-.*\.json$/.test(file) && !file.endsWith("-update.json"));
  files[name] = JSON.stringify(store);
  const done = await runScript({ preset: data, now: later, files, notifications: first.notifications });
  assert.equal(done.notifications.length, stillWaiting.length - 1);
  assert.ok(!done.notifications.some(item => /Реферат/.test(item.title)));
});

test("never more than 30 reminders, the nearest first", async () => {
  const tasks = Array.from({ length: 60 }, (_, index) => ({
    id: `t${index}`, title: `Завдання ${index}`, dateISO: "2026-12-17", dueTime: `${String(8 + Math.floor(index / 6)).padStart(2, "0")}:${String((index % 6) * 10).padStart(2, "0")}`
  }));
  const result = await runScript({ preset: preset({ settings: { reminders: { lessons: 15, tasks: true, exams: true } }, tasks }), now: NOW });
  assert.equal(result.error, null);
  assert.equal(result.notifications.length, 30);
  const times = result.notifications.map(item => item.at);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});

test("a phone that refuses notifications still shows the widget", async () => {
  const result = await runScript({ preset: preset({ settings: { reminders: { lessons: 10 } } }), now: NOW, notificationsBroken: true });
  assert.equal(result.error, null);
  assert.ok(result.widget, "the widget is set");
  assert.equal(result.completed, true);
});

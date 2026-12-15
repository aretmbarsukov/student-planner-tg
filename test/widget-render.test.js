"use strict";

// Runs the whole iPhone script (template.js) in the Scriptable stand-ins of
// test/helpers/scriptable.js: every widget size, setting, theme and language,
// the menus, moving data with a file, and damaged saved data. A failure here is
// an error a person would otherwise see on their iPhone.
const assert = require("node:assert/strict");
const test = require("node:test");
const { runScript, choicesFor } = require("./helpers/scriptable");
const { normalizeConfig } = require("../src/schedule/normalize");

// The bot gives every script its own file name; presets made here have none.
const STATE = "student-planner-state.json";

const TIMETABLE = {
  1: ["Математика", "Фізика", "Українська мова", "Історія", "Англійська мова", "Біологія"],
  2: ["Хімія", "Математика", "Географія", "Фізкультура", "Література"],
  3: ["Інформатика", "Математика", "Фізика", "Історія"],
  4: ["Англійська мова", "Хімія", "Біологія", "Математика", "Мистецтво", "Право"],
  5: ["Література", "Фізкультура", "Географія"]
};

function preset(settings = {}, schedule = {}, lang = "uk") {
  return normalizeConfig({
    profile: { name: "Ада", group: "10-А", institution: "Ліцей" },
    schedule: { timetable: TIMETABLE, startTime: "08:30", lessonDuration: 45, breakDuration: 10, extraBreaks: [{ afterSlot: 3, minutes: 20 }], ...schedule },
    exams: [
      { subject: "Математика", dateISO: "2026-12-16", topic: "Алгебра" },
      { subject: "Фізика", dateISO: "2026-12-01", grade: "8" }
    ],
    settings
  }, lang);
}

// December 2026: the 14th is a Monday.
const at = (day, hour, minute = 0, month = 12, year = 2026) => new Date(year, month - 1, day, hour, minute).getTime();

const FAMILIES = ["small", "medium", "large", "extraLarge", "accessoryCircular", "accessoryRectangular", "accessoryInline"];
const HOME_FAMILIES = ["small", "medium", "large"];
const TILES = ["tasks", "exams", "load", "streak", "lessons_left", "gpa", "attendance"];
const BLOCKS = ["timeline", "tasks", "exams", "next_day", "free_windows"];
const THEMES = ["system", "minimal_light", "minimal_dark", "oled", "aurora", "sunset", "mint", "paper", "nord", "cyber",
  "latte", "swiss_grid", "sakura", "matrix", "rgb_gamer", "ocean", "solaris", "light", "dark", "graphite"];

function assertClean(result, label) {
  assert.equal(result.error, null, `${label}: ${result.error && result.error.stack}`);
  assert.ok(result.widget, `${label}: no widget`);
  assert.deepEqual(result.issues, [], label);
}

// The saved data of a script that has run once, with what people add on the phone.
async function savedStore(base = preset(), now = at(14, 10)) {
  const first = await runScript({ preset: base, now });
  return JSON.parse(first.files[STATE]);
}

test("every widget size draws at every time of the day and week", async () => {
  const times = {
    "before lessons": at(14, 7), "in a lesson": at(14, 8, 40), "in a break": at(14, 9, 17), "after lessons": at(14, 15, 30),
    night: at(14, 22, 30), "early morning": at(15, 3), saturday: at(19, 12), "sunday evening": at(20, 20),
    "new year's eve": at(31, 23, 59), "summer time starts": at(29, 2, 30, 3), "summer time ends": at(25, 2, 30, 10),
    "leap day": at(29, 9, 0, 2, 2028)
  };
  const base = preset();
  for (const [name, now] of Object.entries(times)) {
    for (const family of FAMILIES) assertClean(await runScript({ preset: base, now, family }), `${family}, ${name}`);
  }
});

test("every stat tile, block and main block mode draws", async () => {
  const blockSets = [
    [["timeline"], ["tasks", "exams"]],
    [["next_day", "free_windows"], ["timeline"]],
    [[], BLOCKS],
    [BLOCKS, []],
    [["exams"], ["free_windows", "next_day", "tasks"]]
  ];
  let index = 0;
  for (const heroMode of ["ring", "compact", "minimal_text", "hidden"]) {
    for (const [leftBlocks, rightBlocks] of blockSets) {
      const statTiles = [0, 1, 2].map(offset => TILES[(index + offset) % TILES.length]);
      const layout = {
        heroMode, statTiles, leftBlocks, rightBlocks,
        showBreaks: index % 2 === 0, showRooms: index % 3 !== 0, showTeachers: index % 2 === 1, showFooter: index % 4 !== 0,
        lessonsPerDay: [-1, 0, 1, 2][index % 4], maxBlocksPerColumn: (index % 4) + 1,
        widgetSize: ["auto", "2x2", "4x2", "4x4", "4x6"][index % 5]
      };
      index++;
      const base = preset({ layout });
      for (const family of HOME_FAMILIES) {
        for (const now of [at(14, 8, 40), at(14, 22, 30)]) {
          assertClean(await runScript({ preset: base, now, family }), `${family}, ${JSON.stringify(layout)}`);
        }
      }
    }
  }
});

test("every theme, language, clock and night setting draws", async () => {
  const langs = ["uk", "ru", "en", "es"];
  for (const [index, theme] of THEMES.entries()) {
    const settings = {
      theme, accent: ["blue", "indigo", "emerald", "amber", "rose", "teal"][index % 6], bgStyle: index % 2 ? "clean" : "glow",
      cardRadius: ["sharp", "rounded", "pill"][index % 3], use12Hour: index % 3 === 0, showBattery: index % 2 === 0,
      nightModeTrigger: index % 2 ? "fixed_hour" : "after_classes", nightStartHour: 17 + (index % 7), morningEndHour: 4 + (index % 7),
      weekendStats: ["auto", "always", "off"][index % 3], useBgImage: index % 4 === 0
    };
    const base = preset(settings, {}, langs[index % langs.length]);
    for (const family of HOME_FAMILIES) {
      assertClean(await runScript({ preset: base, now: at(14, 12), family, dark: index % 2 === 0, images: index % 8 === 0 ? ["student-planner-bg.jpg"] : [] }), `${theme}, ${family}`);
    }
  }
});

test("an empty, long, weekend or two-week timetable draws", async () => {
  const long = "Дуже довга назва предмета, яка не влазить у віджет і має обрізатися без помилок";
  const schedules = {
    empty: { timetable: {} },
    "one lesson": { timetable: { 1: ["Математика"] } },
    "twelve lessons": { timetable: { 1: Array.from({ length: 12 }, (_, index) => `Предмет ${index + 1}`) }, startTime: "07:00", lessonDuration: 40, breakDuration: 5 },
    weekends: { timetable: { 0: ["Недільна школа"], 6: ["Гурток", "Музика"], 1: ["Математика"] }, activeDays: [0, 1, 6] },
    "long names": { timetable: { 1: [long, "😀 Емодзі 🎉", long] } },
    gaps: { timetable: { 1: [null, "Математика", null, "Фізика"], 3: [null, null, "Історія"] } },
    "late evening": { timetable: { 1: ["Пара 1", "Пара 2", "Пара 3"] }, startTime: "21:30", lessonDuration: 90 },
    "two weeks": { timetableB: { 1: ["Тиждень Б"], 2: ["Б2"], 5: ["Б5"] }, alternatingWeeks: true }
  };
  for (const [name, schedule] of Object.entries(schedules)) {
    const base = preset({ debugState: "" }, schedule);
    for (const family of FAMILIES) {
      for (const now of [at(14, 9), at(14, 23, 30), at(19, 12)]) assertClean(await runScript({ preset: base, now, family }), `${name}, ${family}`);
    }
  }
});

test("tasks, grades, attendance, changed days and browsing other days draw", async () => {
  const saved = await savedStore();
  saved.tasks = [
    { id: "t1", title: "Домашка з математики", dateISO: "2026-12-14", dueTime: "18:00", done: false },
    { id: "t2", title: "Прострочене", dateISO: "2026-12-11", dueTime: "08:00", done: false },
    { id: "t3", title: "Готово", dateISO: "2026-12-13", dueTime: "12:00", done: true, doneAt: "2026-12-13T12:00:00.000Z" }
  ];
  saved.attendance = Object.fromEntries(saved.schedule.subjects.slice(0, 3).map((subject, index) => [subject.id, { present: 5, absent: index * 2 }]));
  saved.schedule.overrides = { "2026-12-15": { isDayOff: true, slots: {} }, "2026-12-16": { isDayOff: false, slots: { 0: saved.schedule.subjects[1].id } } };
  for (const offset of [-7, -1, 0, 1, 2, 30]) {
    const store = { ...saved, calendar: { ...saved.calendar, offset } };
    for (const family of FAMILIES) {
      assertClean(await runScript({ preset: preset(), now: at(14, 10), family, files: { [STATE]: JSON.stringify(store) } }), `offset ${offset}, ${family}`);
    }
  }
});

test("the widget buttons for other days, today, stats and a done task work", async () => {
  const saved = await savedStore();
  saved.tasks = [{ id: "t1", title: "Есе", dateISO: "2026-12-14", dueTime: "18:00", done: false }];
  for (const action of ["prev", "next", "today", "recap", "done:t1", "done:missing"]) {
    for (const runsInWidget of [true, false]) {
      const result = await runScript({ preset: preset(), now: at(14, 10), runsInWidget, query: { action }, files: { [STATE]: JSON.stringify(saved) } });
      assert.equal(result.error, null, `${action}: ${result.error && result.error.stack}`);
      assert.deepEqual(result.issues, [], action);
    }
  }
});

test("the menus open without errors two taps deep", async () => {
  const options = { preset: preset(), now: at(14, 10), runsInWidget: false };
  const queue = [[]];
  let runs = 0;
  while (queue.length) {
    const choices = queue.shift();
    const result = await runScript({ ...options, choices });
    runs++;
    assert.equal(result.error, null, `choices ${JSON.stringify(choices)}: ${result.error && result.error.stack}`);
    assert.deepEqual(result.issues, [], `choices ${JSON.stringify(choices)}`);
    if (result.frontier && choices.length < 2) {
      for (const option of result.frontier.options) queue.push([...choices, option]);
    }
  }
  assert.ok(runs > 30, `${runs} menu paths`);
});

test("the setup wizard of an empty script finishes or can be left", async () => {
  for (const choices of [[], [0], [0, 0], [-1], [0, -1], [1, 0, 0]]) {
    const result = await runScript({ preset: null, now: at(14, 10), runsInWidget: false, choices });
    assert.equal(result.error, null, `wizard ${JSON.stringify(choices)}: ${result.error && result.error.stack}`);
    assert.deepEqual(result.issues, [], `wizard ${JSON.stringify(choices)}`);
  }
  assertClean(await runScript({ preset: null, now: at(14, 10), family: "medium" }), "empty widget");
});

test("a file saved on one iPhone brings tasks and grades to a new script", async () => {
  const saved = await savedStore();
  saved.tasks = [{ id: "t1", title: "Реферат з історії", dateISO: "2026-12-16", dueTime: "18:00", done: false }];
  saved.exams.push({ id: "e9", subject: "Фізика", dateISO: "2026-12-10", topic: "", grade: "9" });
  // What «Зберегти файл конфігурації (.json)» writes.
  const exported = JSON.stringify(saved, null, 2);

  const options = { preset: preset(), now: at(15, 10), runsInWidget: false, documents: { "student-planner-export.json": exported, "photo.json": "не JSON" } };
  const toButton = await choicesFor(options, ["Дані та резервні копії", "Відкрити файл конфігурації (.json)"]);

  const imported = await runScript({ ...options, choices: [...toButton, 0] });
  assert.equal(imported.error, null);
  assert.ok(imported.shown.includes("Налаштування успішно імпортовано."));
  const store = JSON.parse(imported.files[STATE]);
  assert.deepEqual(store.tasks.map(task => task.title), ["Реферат з історії"]);
  assert.ok(store.exams.some(exam => exam.grade === "9"));

  const wrongFile = await runScript({ ...options, choices: [...toButton, 1] });
  assert.ok(wrongFile.shown.includes("Не вдалося прочитати дані. Перевір формат JSON."));
  assert.deepEqual(JSON.parse(wrongFile.files[STATE]).tasks, [], "a wrong file changes nothing");

  const closed = await runScript({ ...options, choices: [...toButton, -1] });
  assert.equal(closed.error, null);
  assert.ok(!closed.shown.includes("Не вдалося прочитати дані. Перевір формат JSON."), "closing the picker is not an error");
});

test("damaged entries in the saved data do not wipe the timetable", async () => {
  const saved = await savedStore();
  saved.tasks = [null, { id: "t1", title: "Есе з літератури", dateISO: "2026-12-14", dueTime: "18:00" }, 5];
  saved.exams.push(null, "exam");
  saved.schedule.subjects.push(null);
  saved.schedule.subjects[0].color = "red";
  saved.schedule.slots.push(null);
  saved.schedule.breaks = [null, 3];
  const result = await runScript({ preset: preset(), now: at(14, 10), family: "large", files: { [STATE]: JSON.stringify(saved) } });
  assertClean(result, "damaged entries");
  assert.ok(result.shown.some(text => text.includes("Математика")), "the timetable is still there");
  assert.ok(result.shown.some(text => text.includes("Есе з літератури")), "the good task is kept");
});

test("importing text that is not saved data changes nothing", async () => {
  const saved = await savedStore();
  saved.tasks = [{ id: "t1", title: "Есе з літератури", dateISO: "2026-12-14", dueTime: "18:00", done: false }];
  const options = { preset: preset(), now: at(14, 10), runsInWidget: false, files: { [STATE]: JSON.stringify(saved) } };
  const toButton = await choicesFor(options, ["Дані та резервні копії", "Імпортувати налаштування з буфера"]);
  for (const clipboard of [null, "", "null", "123", "[]", "{}", "{\"a\":1}", "не JSON"]) {
    const result = await runScript({ ...options, clipboard, choices: toButton });
    assert.equal(result.error, null, String(clipboard));
    assert.ok(result.shown.includes("Не вдалося прочитати дані. Перевір формат JSON."), `«${clipboard}» was taken as data`);
    assert.deepEqual(JSON.parse(result.files[STATE]).tasks.map(task => task.title), ["Есе з літератури"], `«${clipboard}» wiped the tasks`);
  }
  const good = await runScript({ ...options, clipboard: JSON.stringify(saved), choices: toButton });
  assert.ok(good.shown.includes("Налаштування успішно імпортовано."));
});

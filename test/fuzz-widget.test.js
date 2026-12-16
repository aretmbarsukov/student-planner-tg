"use strict";

// Random timetables, holidays, dated changes and settings, at random moments
// from 2026 to 2028: the iPhone widget must draw every one of them without an
// error and without "undefined" or "NaN" on screen. The seed is fixed, so a
// failure can be replayed; SP_FUZZ_SEED and SP_FUZZ_RUNS try other ones.
const assert = require("node:assert/strict");
const test = require("node:test");
const { runScript } = require("./helpers/scriptable");
const { normalizeConfig } = require("../src/schedule/normalize");

const SEED = Number(process.env.SP_FUZZ_SEED) || 20261216;
const RUNS = Number(process.env.SP_FUZZ_RUNS) || 40;

const SUBJECTS = [
  "Математика", "Фізика", "Українська мова", "Історія", "Англійська мова", "Біологія", "Хімія",
  "Інформатика", "Фізкультура", "Література", "🎨 Мистецтво", "A", "Algebra", "Física", "Химия",
  "Дуже довга назва предмета, яка точно не влазить у рядок віджета на телефоні"
];
const THEMES = ["system", "minimal_light", "minimal_dark", "oled", "aurora", "sunset", "mint", "paper", "nord", "cyber",
  "latte", "swiss_grid", "sakura", "matrix", "rgb_gamer", "ocean", "solaris", "light", "dark", "graphite"];
const FAMILIES = ["small", "medium", "large", "extraLarge", "accessoryCircular", "accessoryRectangular", "accessoryInline"];
const BLOCKS = ["timeline", "tasks", "exams", "next_day", "free_windows"];
const TILES = ["tasks", "exams", "load", "streak", "lessons_left", "gpa", "attendance"];

// Small seeded generator (mulberry32).
function generator(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  return {
    int,
    chance: p => next() < p,
    pick: list => list[Math.floor(next() * list.length)],
    some: list => list.filter(() => next() < 0.5)
  };
}

const START = new Date(2026, 0, 1).getTime();
const SPAN_DAYS = 3 * 366;
const pad = value => String(value).padStart(2, "0");
const iso = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dayAt = offset => new Date(START + offset * 86400000);

function randomMoment(r) {
  const date = dayAt(r.int(0, SPAN_DAYS - 1));
  date.setHours(r.int(0, 23), r.pick([0, 1, 14, 15, 29, 30, 44, 45, 59]), 0, 0);
  return date.getTime();
}

function randomWeek(r, days) {
  return Object.fromEntries(days.map(day => [day,
    Array.from({ length: r.int(0, 9) }, () => (r.chance(0.08) ? "" : r.pick(SUBJECTS)))]));
}

function randomVacations(r) {
  return Array.from({ length: r.int(0, 3) }, () => {
    const from = r.int(0, SPAN_DAYS - 1);
    const vacation = { from: iso(dayAt(from)), to: iso(dayAt(from + r.int(0, r.chance(0.2) ? 90 : 14))) };
    if (r.chance(0.6)) vacation.name = r.pick(["Зимові", "Весняні", "Осінні", "Літо", "", "🎄", "x".repeat(60)]);
    // Broken entries the server must drop.
    if (r.chance(0.1)) vacation.to = r.pick(["2026-02-30", "soon", ""]);
    return vacation;
  });
}

function randomConfig(r) {
  const days = [0, 1, 2, 3, 4, 5, 6].filter(day => (day === 0 || day === 6 ? r.chance(0.2) : r.chance(0.9)));
  const alternatingWeeks = r.chance(0.35);
  return normalizeConfig({
    profile: { name: r.pick(["Ада", "", "Олександра-Вікторія"]), group: r.pick(["10-А", "", "Група ІПЗ-21"]) },
    schedule: {
      timetable: randomWeek(r, days),
      ...(alternatingWeeks ? { timetableB: randomWeek(r, days), alternatingWeeks: true } : {}),
      ...(r.chance(0.3) ? { weekAnchor: iso(dayAt(r.int(-400, SPAN_DAYS))) } : {}),
      startTime: `${pad(r.int(6, 13))}:${pad(r.pick([0, 5, 30, 45]))}`,
      lessonDuration: r.pick([30, 35, 40, 45, 50, 80, 90]),
      breakDuration: r.pick([0, 5, 10, 15, 20]),
      extraBreaks: r.chance(0.5) ? [{ afterSlot: r.int(1, 5), minutes: r.pick([15, 20, 30]) }] : [],
      vacations: randomVacations(r)
    },
    exams: Array.from({ length: r.int(0, 4) }, () => ({
      subject: r.pick(SUBJECTS),
      dateISO: iso(dayAt(r.int(0, SPAN_DAYS))),
      topic: r.pick(["", "Алгебра", "Контрольна"]),
      ...(r.chance(0.3) ? { grade: String(r.int(1, 12)) } : {})
    })),
    settings: {
      theme: r.pick(THEMES),
      gradeScale: r.pick([5, 10, 12, 100]),
      use12Hour: r.chance(0.3),
      nightModeTrigger: r.pick(["after_classes", "fixed_hour"]),
      nightStartHour: r.int(17, 23),
      morningEndHour: r.int(4, 10),
      weekendStats: r.pick(["auto", "always", "off"]),
      layout: {
        heroMode: r.pick(["ring", "compact", "minimal_text", "hidden"]),
        showStatsRow: r.chance(0.8),
        statTiles: r.some(TILES),
        leftBlocks: r.some(BLOCKS),
        rightBlocks: r.some(BLOCKS),
        lessonsPerDay: r.pick([-1, 0, 1, 2]),
        maxBlocksPerColumn: r.int(1, 4),
        widgetSize: r.pick(["auto", "2x2", "4x2", "4x4", "4x6"])
      }
    }
  }, r.pick(["uk", "ru", "en", "es"]));
}

function storeName(files) {
  return Object.keys(files).find(file => /^student-planner-.*\.json$/.test(file) && !file.endsWith("-update.json"));
}

// What people add on the phone: dated changes, tasks and days off.
function addPhoneEdits(r, files) {
  const name = storeName(files);
  if (!name) return files;
  const store = JSON.parse(files[name]);
  store.schedule.overrides = store.schedule.overrides || {};
  for (let i = r.int(0, 4); i > 0; i--) {
    const date = iso(dayAt(r.int(0, SPAN_DAYS - 1)));
    store.schedule.overrides[date] = r.chance(0.3)
      ? { isDayOff: true, slots: {} }
      : { isDayOff: false, slots: { [r.int(1, 7)]: r.chance(0.2) ? { cancelled: true } : { subject: r.pick(SUBJECTS), room: r.pick(["", "12"]) } } };
  }
  store.tasks = Array.from({ length: r.int(0, 5) }, (_, index) => ({
    id: `task_${index}`,
    title: r.pick(["Конспект", "Задачі 1-10", "Есе"]),
    subject: r.pick(SUBJECTS),
    dateISO: iso(dayAt(r.int(0, SPAN_DAYS - 1))),
    dueTime: r.pick(["08:00", "23:59"]),
    done: r.chance(0.3),
    doneAt: null
  }));
  return { ...files, [name]: JSON.stringify(store) };
}

function assertClean(result, label) {
  assert.equal(result.error, null, `${label}: ${result.error && result.error.stack}`);
  assert.ok(result.widget, `${label}: no widget`);
  assert.deepEqual(result.issues, [], label);
}

test(`fuzz: ${RUNS} random timetables draw cleanly at random moments (seed ${SEED})`, async () => {
  const r = generator(SEED);
  for (let run = 0; run < RUNS; run++) {
    const preset = randomConfig(r);
    const first = { now: randomMoment(r), family: r.pick(FAMILIES) };
    const label = `seed ${SEED}, run ${run}`;
    const opened = await runScript({ preset, ...first });
    assertClean(opened, `${label}, first ${new Date(first.now).toString()} ${first.family}`);
    // The same phone later, with its own changes, in another widget size.
    const later = { now: randomMoment(r), family: r.pick(FAMILIES) };
    const again = await runScript({ preset, ...later, files: addPhoneEdits(r, opened.files) });
    assertClean(again, `${label}, later ${new Date(later.now).toString()} ${later.family}`);
  }
});

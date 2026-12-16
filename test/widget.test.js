"use strict";

// Tests for the pure widget logic that ships inside `template.js` (Scriptable).
// `template.js` cannot be required in Node because it calls ListWidget and
// FileManager at the top level, so the marked `WIDGET_CORE_*` block is extracted
// and evaluated with `node:vm`. This keeps the tests pinned to the exact code
// the generated widget runs.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { execFileSync } = require("node:child_process");

const TEMPLATE_PATH = path.join(__dirname, "..", "template.js");

function readCoreSource() {
  const source = fs.readFileSync(TEMPLATE_PATH, "utf8");
  const start = source.indexOf("// >>> WIDGET_CORE_START");
  const end = source.indexOf("// <<< WIDGET_CORE_END");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("WIDGET_CORE markers are missing from template.js");
  }
  return source.slice(start, end);
}

function loadCore() {
  const sandbox = {};
  const exported = [
    "WIDGET_BLOCK_IDS", "STAT_TILE_IDS", "LOCK_SCREEN_BLOCK_IDS", "LOCK_SCREEN_DEFAULT_BLOCKS",
    "MAX_CUSTOM_TEXT_LENGTH", "defaultLockScreenSettings", "sanitizeLockScreenSettings",
    "composeLockScreenEntries", "defaultCelebrationSettings", "sanitizeCelebrationSettings",
    "daysInMonth", "normalizeBirthdayInput", "parseBirthday", "birthdayInfo",
    "formatCelebrationMessage", "defaultWidgetLayout", "sanitizeWidgetLayout",
    "timelineRowDensity", "startNewQuarter", "GRADE_SCALES", "gradeScaleOf", "convertGrade"
  ];
  const code = `${readCoreSource()}\n;globalThis.__widget = { ${exported.join(", ")} };`;
  vm.runInNewContext(code, sandbox, { filename: "template.js#WIDGET_CORE" });
  return sandbox.__widget;
}

const core = loadCore();

// Objects created inside the vm context have different prototypes, so
// deepStrictEqual would reject identical structures. Normalise them first.
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

describe("widget core: birthday parsing", () => {
  it("accepts the documented formats", () => {
    assert.equal(core.normalizeBirthdayInput("2008-02-29"), "2008-02-29");
    assert.equal(core.normalizeBirthdayInput("29.02.2008"), "2008-02-29");
    assert.equal(core.normalizeBirthdayInput("29/02/2008"), "2008-02-29");
    assert.equal(core.normalizeBirthdayInput("29-02"), "02-29");
    assert.equal(core.normalizeBirthdayInput("29.02"), "02-29");
    assert.equal(core.normalizeBirthdayInput(" 9.5 "), "05-09");
  });

  it("rejects impossible and malformed dates", () => {
    for (const value of [
      "", "   ", null, undefined, 42, "hello",
      "2007-02-29", "31.04", "00.10", "13.13", "2008-2-9",
      "01.01.1800", "01.01.2200", "32.01", "01.00"
    ]) {
      assert.equal(core.normalizeBirthdayInput(value), "");
    }
    assert.equal(core.parseBirthday("nope"), null);
  });

  it("keeps the optional birth year", () => {
    assert.deepEqual(plain(core.parseBirthday("29.02")), { year: null, month: 2, day: 29 });
    assert.deepEqual(plain(core.parseBirthday("2008-02-29")), { year: 2008, month: 2, day: 29 });
  });

  it("round-trips the canonical yearless form", () => {
    assert.equal(core.normalizeBirthdayInput("02-29"), "02-29");
    assert.deepEqual(plain(core.parseBirthday("02-29")), { year: null, month: 2, day: 29 });
    assert.equal(core.normalizeBirthdayInput("29-02"), "02-29");
  });
});

describe("widget core: birthday matching", () => {
  it("matches the birthday in a leap year", () => {
    const info = core.birthdayInfo("29.02", new Date(2028, 1, 29, 9, 0));
    assert.equal(info.active, true);
    assert.equal(info.observedDay, 29);
    assert.equal(info.age, null);
  });

  it("observes Feb 29 on Feb 28 in a common year and not on Mar 1", () => {
    const feb28 = core.birthdayInfo("29.02", new Date(2027, 1, 28, 12, 0));
    const mar1 = core.birthdayInfo("29.02", new Date(2027, 2, 1, 0, 5));
    assert.equal(feb28.active, true);
    assert.equal(feb28.observedDay, 28);
    assert.equal(mar1.active, false);
  });

  it("does not leak into the next day near midnight", () => {
    assert.equal(core.birthdayInfo("08.12", new Date(2026, 11, 8, 23, 59, 59)).active, true);
    assert.equal(core.birthdayInfo("08.12", new Date(2026, 11, 9, 0, 0, 1)).active, false);
  });

  it("computes age only when the birth year is known", () => {
    const withYear = core.birthdayInfo("2000-12-08", new Date(2026, 11, 8, 10, 0));
    const withoutYear = core.birthdayInfo("12-08", new Date(2026, 11, 8, 10, 0));
    assert.equal(withYear.active, true);
    assert.equal(withYear.age, 26);
    assert.equal(withoutYear.active, true);
    assert.equal(withoutYear.age, null);
  });

  it("returns an inactive result for invalid input", () => {
    const info = core.birthdayInfo("31.02", new Date(2026, 11, 8));
    assert.equal(info.active, false);
    assert.equal(info.age, null);
  });

  it("follows the device time zone, not UTC", () => {
    // 2026-02-28T12:00:00Z is still Feb 28 in Los Angeles but already Mar 1 in
    // Kiritimati (UTC+14). A UTC-based check would greet on the wrong day.
    const script = [
      "const fs = require('fs');",
      "const vm = require('vm');",
      `const src = fs.readFileSync(${JSON.stringify(TEMPLATE_PATH)}, 'utf8');`,
      "const start = src.indexOf('// >>> WIDGET_CORE_START');",
      "const end = src.indexOf('// <<< WIDGET_CORE_END');",
      "const sandbox = {};",
      "vm.runInNewContext(src.slice(start, end) + ';globalThis.__info = birthdayInfo(\"02-28\", new Date(\"2026-02-28T12:00:00Z\"));', sandbox);",
      "process.stdout.write(JSON.stringify(sandbox.__info));"
    ].join("\n");

    const run = tz => JSON.parse(execFileSync(process.execPath, ["-e", script], {
      env: { ...process.env, TZ: tz },
      encoding: "utf8"
    }));

    assert.equal(run("America/Los_Angeles").active, true);
    assert.equal(run("Pacific/Kiritimati").active, false);
  });
});

describe("widget core: celebration settings", () => {
  it("defaults are enabled and safe", () => {
    assert.deepEqual(plain(core.defaultCelebrationSettings()), { enabled: true, showAge: true, message: "" });
    assert.deepEqual(plain(core.sanitizeCelebrationSettings(null)), { enabled: true, showAge: true, message: "" });
  });

  it("honours explicit toggles and bounds the message", () => {
    const settings = core.sanitizeCelebrationSettings({
      enabled: false,
      showAge: false,
      message: `  Hello\n   world  ${"x".repeat(500)}  `
    });
    assert.equal(settings.enabled, false);
    assert.equal(settings.showAge, false);
    assert.ok(settings.message.startsWith("Hello world"));
    assert.equal(settings.message.length, core.MAX_CUSTOM_TEXT_LENGTH);
  });

  it("replaces {name} and {age} placeholders", () => {
    assert.equal(
      core.formatCelebrationMessage("З Днем народження, {name}! {age}", "Олена", 26),
      "З Днем народження, Олена! 26"
    );
    assert.equal(core.formatCelebrationMessage("{NAME}", "Ada", null), "Ada");
    assert.equal(core.formatCelebrationMessage("", "Ada", 3), "");
    assert.equal(core.formatCelebrationMessage(null, "Ada", 3), "");
    assert.equal(core.formatCelebrationMessage("{name}", "x".repeat(200), 3).length, core.MAX_CUSTOM_TEXT_LENGTH);
  });
});

describe("widget core: lock screen settings", () => {
  it("defaults to the three data-driven blocks", () => {
    assert.deepEqual(plain(core.defaultLockScreenSettings()), {
      blocks: ["next_lesson", "timer", "day_schedule"],
      customText: ""
    });
    assert.deepEqual(plain(core.sanitizeLockScreenSettings(undefined)), plain(core.defaultLockScreenSettings()));
  });

  it("drops unknown ids, duplicates, and allows an empty list", () => {
    assert.deepEqual(
      plain(core.sanitizeLockScreenSettings({ blocks: ["timer", "bogus", "timer", "date", 42] }).blocks),
      ["timer", "date"]
    );
    assert.deepEqual(plain(core.sanitizeLockScreenSettings({ blocks: [] }).blocks), []);
    assert.deepEqual(plain(core.sanitizeLockScreenSettings({ blocks: "timer" }).blocks), plain(core.LOCK_SCREEN_DEFAULT_BLOCKS));
  });

  it("trims and bounds the custom text", () => {
    const settings = core.sanitizeLockScreenSettings({ customText: `  a\n b  ${"y".repeat(300)}` });
    assert.ok(settings.customText.startsWith("a b"));
    assert.equal(settings.customText.length, core.MAX_CUSTOM_TEXT_LENGTH);
  });

  it("composes entries by user priority and skips empty blocks", () => {
    const settings = core.sanitizeLockScreenSettings({
      blocks: ["custom_text", "day_schedule", "timer", "next_lesson", "date"],
      customText: "Take the notebook"
    });
    const entries = core.composeLockScreenEntries(settings, {
      next_lesson: "Math · 08:30",
      timer: "",
      day_schedule: "08:30 Math · 09:25 Physics",
      date: "Mon · 8 Dec"
    });
    assert.deepEqual(plain(entries.map(entry => entry.id)), ["custom_text", "day_schedule", "next_lesson", "date"]);
    assert.equal(entries[0].text, "Take the notebook");
  });

  it("renders nothing when every block is turned off", () => {
    const settings = core.sanitizeLockScreenSettings({ blocks: [], customText: "hi" });
    const entries = core.composeLockScreenEntries(settings, {
      next_lesson: "Math",
      timer: "5 min",
      day_schedule: "08:30 Math",
      date: "Mon"
    });
    assert.deepEqual(plain(entries), []);
  });

  it("caps a single entry length", () => {
    const entries = core.composeLockScreenEntries(
      { blocks: ["next_lesson"], customText: "" },
      { next_lesson: "z".repeat(400) }
    );
    assert.equal(entries.length, 1);
    assert.equal(entries[0].text.length, 140);
  });
});

describe("generated widget", () => {
  it("carries the birthday and lock-screen settings into the script", async () => {
    const { code, normalized } = await require("../src/schedule/generator").buildScript({
      profile: { name: "Ada", birthday: "29.02" },
      settings: {
        celebration: { enabled: true, showAge: false, message: "Hi {name}" },
        lockScreen: { blocks: ["timer", "custom_text"], customText: "take notes" },
        layout: { maxBlocksPerColumn: 2 }
      }
    }, "en");

    assert.equal(normalized.profile.birthday, "02-29");
    assert.ok(code.includes('"lockScreen"'));
    assert.ok(code.includes('"celebration"'));
    assert.ok(code.includes('"maxBlocksPerColumn":2'));
    assert.ok(code.includes("take notes"));
  });
});

describe("widget core: home screen layout", () => {
  it("default layout is stable and valid", () => {
    const layout = core.defaultWidgetLayout();
    assert.equal(layout.maxBlocksPerColumn, 3);
    assert.deepEqual(plain(core.sanitizeWidgetLayout(layout)), plain(layout));
  });

  it("keeps a block in only one column and drops unknown blocks", () => {
    const layout = core.sanitizeWidgetLayout({
      leftBlocks: ["timeline", "timeline", "nope", "tasks"],
      rightBlocks: ["tasks", "exams", "ghost"]
    });
    assert.deepEqual(plain(layout.leftBlocks), ["timeline", "tasks"]);
    assert.deepEqual(plain(layout.rightBlocks), ["exams"]);
  });

  it("clamps the per-column card cap", () => {
    assert.equal(core.sanitizeWidgetLayout({ maxBlocksPerColumn: 4 }).maxBlocksPerColumn, 4);
    assert.equal(core.sanitizeWidgetLayout({ maxBlocksPerColumn: 1 }).maxBlocksPerColumn, 1);
    for (const value of [0, 5, -1, "3", null, 2.5]) {
      assert.equal(core.sanitizeWidgetLayout({ maxBlocksPerColumn: value }).maxBlocksPerColumn, 3);
    }
  });

  it("always fills three unique stat tiles", () => {
    const tiles = core.sanitizeWidgetLayout({ statTiles: ["gpa", "gpa", "bogus"] }).statTiles;
    assert.equal(tiles.length, 3);
    assert.equal(new Set(tiles).size, 3);
    assert.equal(tiles[0], "gpa");
  });

  it("falls back to safe defaults for unknown options", () => {
    const layout = core.sanitizeWidgetLayout({
      heroMode: "explode",
      widgetSize: "12x12",
      lessonsPerDay: 99
    });
    assert.equal(layout.heroMode, "ring");
    assert.equal(layout.widgetSize, "auto");
    assert.equal(layout.lessonsPerDay, -1);
  });
});

describe("widget core: timeline density", () => {
  it("keeps a short day airy without growing the card forever", () => {
    const short = core.timelineRowDensity(2, { comfortRows: 5, rowSize: 8.5, rowPadV: 2.5 });
    assert.equal(short.rowSize, 8.5);
    assert.ok(short.rowPadV > 2.5);
    assert.ok(short.rowPadV <= 6.5);

    const empty = core.timelineRowDensity(0, { comfortRows: 5 });
    assert.ok(empty.rowPadV <= 6.5);
  });

  it("shrinks a busy day to a readable floor", () => {
    const busy = core.timelineRowDensity(12, { comfortRows: 5, rowSize: 8.5, rowPadV: 2.5 });
    assert.ok(busy.rowSize >= 6.5);
    assert.ok(busy.rowSize < 8.5);
    assert.ok(busy.rowPadV >= 0.5);
    assert.ok(busy.rowPadV < 2.5);
    assert.ok(busy.breakPadV < 1.5);
  });

  it("clamps hostile row counts and keeps 10 lessons above the floor", () => {
    for (const value of [-5, 0, 1, 10, 999, "7", null, undefined, NaN]) {
      const density = core.timelineRowDensity(value, { comfortRows: 5 });
      assert.ok(Number.isFinite(density.rowSize) && density.rowSize >= 6.5);
      assert.ok(density.rowPadV >= 0.5);
    }
    const ten = core.timelineRowDensity(10, { comfortRows: 5, rowSize: 8.5 });
    assert.ok(ten.rowSize >= 6.5);
  });
});

describe("widget core: new quarter", () => {
  function store() {
    return {
      schedule: { subjects: [{ id: "s1", name: "Математика" }], timetable: { "1": [{ slot: 1, subjectId: "s1" }] } },
      tasks: [{ id: "t1", title: "Вправа 5", dateISO: "2026-12-01", done: false }],
      exams: [
        { id: "past", subject: "Математика", dateISO: "2026-12-10", topic: "", grade: "" },
        { id: "graded", subject: "Фізика", dateISO: "2026-12-20", topic: "", grade: "9" },
        { id: "today", subject: "Хімія", dateISO: "2026-12-15", topic: "", grade: "" },
        { id: "next", subject: "Історія", dateISO: "2027-01-20", topic: "Козаччина", grade: " " }
      ],
      attendance: { s1: { present: 12, absent: 4 } },
      settings: { language: "uk", attendanceLimit: 5, theme: "ocean" }
    };
  }

  it("resets absences and grades and keeps subjects, timetable, tasks and settings", () => {
    const before = store();
    const after = plain(core.startNewQuarter(store(), "2026-12-15"));
    assert.deepEqual(after.attendance, {});
    assert.deepEqual(after.exams.map(exam => exam.id), ["today", "next"]);
    assert.deepEqual(after.schedule, before.schedule);
    assert.deepEqual(after.tasks, before.tasks);
    assert.deepEqual(after.settings, before.settings);
  });

  it("copes with a store without exams or attendance", () => {
    const after = plain(core.startNewQuarter({ schedule: { subjects: [] }, settings: {} }, "2026-12-15"));
    assert.deepEqual([after.exams, after.attendance], [[], {}]);
  });

  it("has its texts in every language", () => {
    const source = fs.readFileSync(TEMPLATE_PATH, "utf8");
    for (const key of ["newQuarter", "newQuarterConfirm", "newQuarterAction", "newQuarterDone"]) {
      assert.equal(source.match(new RegExp(`^    ${key}: `, "gm"))?.length, 4, key);
    }
  });
});

// The home screen widgets pass one shared `blockCtx` object to the stat tiles.
// Each tile reads its fields from that object, so the tiles are run here with the
// context exactly as the three widget sizes build it.
describe("home screen stat tiles", () => {
  const source = fs.readFileSync(TEMPLATE_PATH, "utf8");

  function functionSource(name) {
    const start = source.indexOf(`\nfunction ${name}(`);
    assert.notEqual(start, -1, `${name} is missing from template.js`);
    const end = source.indexOf("\nfunction ", start + 1);
    return source.slice(start, end);
  }

  function blockContextKeys() {
    const literals = [...source.matchAll(/const blockCtx = \{([^}]*)\};/g)].map(match => match[1]);
    assert.equal(literals.length, 3, "small, medium and large widgets each build blockCtx");
    const keySets = literals.map(body => body.split(",").map(key => key.trim()).filter(Boolean));
    keySets.forEach(keys => assert.deepEqual(keys, keySets[0]));
    return keySets[0];
  }

  function loadStatTiles() {
    const sandbox = {
      addStatTile: (parent, C, opts) => opts,
      t: (lang, key) => key,
      getLoadColor: () => "load",
      gradeScaleOf: loadCore().gradeScaleOf,
      toMinutes: hhmm => {
        const [h, m] = String(hhmm).split(":").map(Number);
        return h * 60 + m;
      }
    };
    vm.runInNewContext(`${functionSource("addStatTileFor")}\n;globalThis.__tile = addStatTileFor;`, sandbox);
    return sandbox.__tile;
  }

  const fixtures = {
    C: { accent: "accent", warning: "warning", night: "night", success: "success", danger: "danger" },
    lang: "uk",
    store: { exams: [{ grade: 9 }], attendance: {}, settings: { gpaTarget: 10 } },
    display: { lessons: [{ end: "09:45" }, { end: "10:45" }, { end: "11:45" }] },
    state: {},
    isNight: false,
    isViewingToday: true,
    use12h: false,
    tasks: [],
    examSummary: {},
    stats: { weekExams: [], weekAvg: 0, loadPercent: 40, loadLabel: "", streak: 2, momentum: 1, doneThisWeek: [], taskGoal: 5 },
    now: new Date(2026, 11, 15, 10, 0)
  };

  it("draws every stat tile with the context the widgets pass", () => {
    const ctx = Object.fromEntries(blockContextKeys().map(key => [key, fixtures[key]]));
    const addStatTileFor = loadStatTiles();
    for (const tileId of core.STAT_TILE_IDS) {
      assert.doesNotThrow(() => addStatTileFor({}, fixtures.C, "uk", tileId, ctx), tileId);
    }
  });

  it("counts only the lessons that have not ended yet today", () => {
    const ctx = Object.fromEntries(blockContextKeys().map(key => [key, fixtures[key]]));
    const tile = loadStatTiles()({}, fixtures.C, "uk", "lessons_left", ctx);
    assert.equal(tile.value, "2");
  });
});

describe("widget core: grade scales", () => {
  it("keeps one of four scales and moves grades in proportion", () => {
    const core = loadCore();
    assert.deepEqual([...core.GRADE_SCALES], [10, 12, 5, 100]);
    assert.equal(core.gradeScaleOf({ gradeScale: 12 }), 12);
    assert.equal(core.gradeScaleOf({ gradeScale: "100" }), 100);
    for (const bad of [undefined, null, {}, { gradeScale: 7 }, { gradeScale: "abc" }, { gradeScale: -10 }]) {
      assert.equal(core.gradeScaleOf(bad), 10, JSON.stringify(bad));
    }
    assert.equal(core.convertGrade("9", 12, 10), "7.5");
    assert.equal(core.convertGrade("8,5", 10, 100), "85");
    assert.equal(core.convertGrade("5", 5, 12), "12");
    assert.equal(core.convertGrade("15", 12, 10), "10", "never above the new maximum");
    assert.equal(core.convertGrade("", 10, 12), "", "no grade stays empty");
    assert.equal(core.convertGrade("зарах", 10, 12), "зарах", "text stays as it is");
    assert.equal(core.convertGrade("7", 10, 10), "7");
  });
});

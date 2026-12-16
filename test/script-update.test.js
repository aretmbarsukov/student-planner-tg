"use strict";

// The iPhone script updates itself from the bot's server: the server gives the
// build of the newest script, the phone downloads it, puts its own timetable in
// and replaces its file. Tasks, grades and settings live in other files.
const ORIGIN = "https://planner.test";
process.env.WEBAPP_URL = ORIGIN;

const assert = require("node:assert/strict");
const test = require("node:test");
const { runScript, choicesFor } = require("./helpers/scriptable");
const { normalizeConfig } = require("../src/schedule/normalize");
const { buildScript, latestScript } = require("../src/schedule/generator");
const { createApp } = require("../src/app");

const OLD_BUILD = "0123456789abcdef";
const SCRIPT_FILE = "StudentPlanner.js";
const VERSION_URL = `${ORIGIN}/script/version`;
const LATEST_URL = `${ORIGIN}/script/latest.js`;
const HOUR = 60 * 60 * 1000;
const NOW = new Date(2026, 11, 16, 10, 0).getTime();

// A preset as the bot embeds it, with text that must stay inside the string.
const PRESET = {
  ...normalizeConfig({
    profile: { name: "Ада", group: "10-А", institution: "Ліцей" },
    schedule: {
      timetable: { 1: ["Математика", "Фізика"], 3: ["Хімія </script> & <b>", "Історія\u2028нова"] },
      startTime: "08:30",
      lessonDuration: 45,
      breakDuration: 10
    }
  }, "uk"),
  presetId: "1765000000000"
};
const STATE = `student-planner-${PRESET.presetId}.json`;
const UPDATE_STATE = `student-planner-${PRESET.presetId}-update.json`;

async function network() {
  const { build, code } = await latestScript();
  return {
    build,
    code,
    answers: {
      [VERSION_URL]: { body: JSON.stringify({ ok: true, build }) },
      [LATEST_URL]: { body: code }
    }
  };
}

const phone = options => runScript({ preset: PRESET, now: NOW, build: OLD_BUILD, origin: ORIGIN, ...options });

function assertWidget(result, label) {
  assert.equal(result.error, null, `${label}: ${result.error && result.error.stack}`);
  assert.ok(result.widget, `${label}: no widget`);
  assert.equal(result.completed, true, `${label}: the script did not finish`);
}

test("the server gives the build and the newest script with the timetable marker left in", async () => {
  const { build, code } = await latestScript();
  assert.match(build, /^[0-9a-f]{16}$/);
  assert.ok(code.includes(`const SCRIPT_BUILD = "${build}";`));
  assert.ok(code.includes(`const UPDATE_ORIGIN = "${ORIGIN}";`));
  assert.equal(code.split("/*__USER_CONFIG__*/ null").length, 2);
  assert.ok(code.trimEnd().endsWith("// __STUDENT_PLANNER_END__"));

  const server = createApp().listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const version = await fetch(`${base}/script/version`);
    assert.equal(version.status, 200);
    assert.equal(version.headers.get("cache-control"), "no-store");
    assert.deepEqual(await version.json(), { ok: true, build });
    const latest = await fetch(`${base}/script/latest.js`);
    assert.equal(latest.status, 200);
    assert.match(latest.headers.get("content-type"), /^text\/plain/);
    assert.equal(await latest.text(), code);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("a script from the bot carries the build and the server address", async () => {
  const { build } = await latestScript();
  const { code } = await buildScript(PRESET, "uk");
  assert.ok(code.includes(`const SCRIPT_BUILD = "${build}";`));
  assert.ok(code.includes(`const UPDATE_ORIGIN = "${ORIGIN}";`));
  assert.ok(!code.includes("/*__USER_CONFIG__*/"));
});

test("an old script downloads the new one, keeps its timetable, and the new one runs on the same data", async () => {
  const net = await network();
  // First run: the old script saves its data and updates itself.
  const old = await phone({ network: net.answers });
  assertWidget(old, "old script");
  assert.deepEqual(old.requests, [VERSION_URL, LATEST_URL]);
  const saved = old.documents[SCRIPT_FILE];
  assert.ok(saved, "the script file was not replaced");
  assert.ok(saved.includes(`const SCRIPT_BUILD = "${net.build}";`));
  assert.ok(!saved.includes("/*__USER_CONFIG__*/"), "the timetable was not put into the new script");
  assert.ok(saved.includes("\\u003c/script\\u003e"), "the timetable text is not escaped");

  // Tasks made on the phone must survive: add one to the saved data.
  const store = JSON.parse(old.files[STATE]);
  store.tasks.push({ id: "t1", title: "Реферат", subject: "Історія", dateISO: "2026-12-17", dueTime: "", done: false });
  const files = { ...old.files, [STATE]: JSON.stringify(store) };

  // The new script on the widget: no new check for six hours, the task is there.
  const widget = await runScript({ code: saved, now: NOW + 10 * 60 * 1000, files, network: net.answers });
  assertWidget(widget, "new script");
  assert.deepEqual(widget.requests, []);
  assert.ok(widget.shown.some(text => text.includes("Реферат")), "the task is gone after the update");

  // In the app it says once that it updated itself.
  const app = await runScript({ code: saved, now: NOW + 20 * 60 * 1000, files: widget.files, runsInWidget: false, network: net.answers });
  assert.equal(app.error, null, app.error && app.error.stack);
  assert.ok(app.shown.some(text => text.includes("Скрипт оновився сам")));
  const again = await runScript({ code: saved, now: NOW + 30 * 60 * 1000, files: app.files, runsInWidget: false, network: net.answers });
  assert.ok(!again.shown.some(text => text.includes("Скрипт оновився сам")), "the notice came twice");

  // The timetable inside the new script is the same object, special text included.
  const embedded = saved.match(/const EMBEDDED_PRESET = (.*);\r?\n/)[1];
  assert.deepEqual(JSON.parse(embedded), JSON.parse(JSON.stringify(PRESET)));
});

test("the same build means no download", async () => {
  const net = await network();
  const current = await runScript({ preset: PRESET, now: NOW, build: net.build, origin: ORIGIN, network: net.answers });
  assertWidget(current, "current");
  assert.deepEqual(current.requests, [VERSION_URL]);
  assert.equal(current.documents[SCRIPT_FILE], undefined);
});

test("a cut-off or foreign download is never written", async () => {
  const net = await network();
  const broken = {
    "cut off": net.code.slice(0, -200),
    "not this planner": "<html>Service unavailable</html>",
    "the same build again": net.code.replace(`const SCRIPT_BUILD = "${net.build}";`, `const SCRIPT_BUILD = "${OLD_BUILD}";`),
    "two timetable markers": `${net.code}\n/*__USER_CONFIG__*/ null\n// __STUDENT_PLANNER_END__`
  };
  for (const [label, body] of Object.entries(broken)) {
    const answers = { ...net.answers, [LATEST_URL]: { body } };
    const result = await phone({ network: answers });
    assertWidget(result, label);
    assert.equal(result.documents[SCRIPT_FILE], undefined, `${label}: the file was replaced`);
    assert.equal(JSON.parse(result.files[UPDATE_STATE]).failedAt, NOW, `${label}: no retry planned`);
  }
});

test("no internet or a server error keeps the widget working", async () => {
  const cases = {
    offline: {},
    "server error": { [VERSION_URL]: { status: 502, body: "Bad gateway" } },
    "strange answer": { [VERSION_URL]: { body: "{\"build\":\"../../etc\"}" } }
  };
  for (const [label, answers] of Object.entries(cases)) {
    const result = await phone({ network: answers });
    assertWidget(result, label);
    assert.equal(result.documents[SCRIPT_FILE], undefined, label);
  }
});

test("checks at most every six hours, an hour after a failure", async () => {
  const net = await network();
  const runs = {
    "checked an hour ago": [{ checkedAt: NOW - HOUR }, 0],
    "checked seven hours ago": [{ checkedAt: NOW - 7 * HOUR }, 2],
    "failed half an hour ago": [{ checkedAt: NOW - 7 * HOUR, failedAt: NOW - HOUR / 2 }, 0],
    "failed two hours ago": [{ checkedAt: NOW - 7 * HOUR, failedAt: NOW - 2 * HOUR }, 2],
    "clock moved back": [{ checkedAt: NOW + 24 * HOUR }, 2],
    "damaged file": ["{not json", 2]
  };
  for (const [label, [state, requests]] of Object.entries(runs)) {
    const text = typeof state === "string" ? state : JSON.stringify(state);
    const result = await phone({ network: net.answers, files: { [UPDATE_STATE]: text } });
    assertWidget(result, label);
    assert.equal(result.requests.length, requests, label);
  }
});

test("a script made without the bot never asks a server", async () => {
  const result = await runScript({ preset: PRESET, now: NOW, network: (await network()).answers });
  assertWidget(result, "dev build");
  assert.deepEqual(result.requests, []);
});

test("the update button reports each outcome in the person's language", async () => {
  const net = await network();
  const base = { preset: PRESET, now: NOW, build: OLD_BUILD, origin: ORIGIN, runsInWidget: false };
  // The check while the menu is open is not due, so only the button asks the server.
  const files = { [UPDATE_STATE]: JSON.stringify({ checkedAt: NOW - HOUR }) };
  const choices = await choicesFor({ ...base, files, network: net.answers }, ["Дані", "Оновити скрипт"]);
  const outcomes = {
    "Скрипт оновлено": { ...base, network: net.answers },
    "У тебе найновіша версія": { ...base, build: net.build, network: net.answers },
    "Не вдалося перевірити оновлення": { ...base, network: {} },
    "не оновлюється сам": { ...base, build: "dev", origin: "", network: net.answers }
  };
  for (const [text, options] of Object.entries(outcomes)) {
    const result = await runScript({ ...options, files, choices: [...choices, 0] });
    assert.equal(result.error, null, `${text}: ${result.error && result.error.stack}`);
    assert.ok(result.shown.some(shown => shown.includes(text)), `${text} was not shown`);
  }
});

"use strict";

// The iPhone script takes the look picked in the bot without touching the
// timetable, keeps the car pictures offline and draws all 6 cars in every size.
const ORIGIN = "https://planner.test";
process.env.WEBAPP_URL = ORIGIN;

const assert = require("node:assert/strict");
const test = require("node:test");
const { runScript } = require("./helpers/scriptable");
const { normalizeConfig } = require("../src/schedule/normalize");

const TOKEN = "Abcdefghijklmnopqrstuv";
const STYLE_URL = `${ORIGIN}/api/widget-style/${TOKEN}`;
const NOW = new Date(2026, 11, 16, 10, 0).getTime();
const LATER = NOW + 31 * 60 * 1000;
const CARS = ["bmw_m5", "porsche_gt3", "amg_g63", "audi_rs6", "nissan_gtr", "lambo_huracan"];

const PRESET = {
  ...normalizeConfig({
    profile: { group: "10-А" },
    schedule: { timetable: { 3: ["Математика", "Фізика", "Хімія"] }, startTime: "08:30", lessonDuration: 45, breakDuration: 10 },
    settings: { theme: "aurora", styleSync: { token: TOKEN, server: ORIGIN } }
  }, "uk"),
  presetId: "1765000000001"
};
const STATE = `student-planner-${PRESET.presetId}.json`;
const BACKUP = `student-planner-${PRESET.presetId}-before-style-split.json`;

const answer = (style, updatedAt = NOW - 1000) => ({ body: JSON.stringify({ ok: true, style, updatedAt }) });
const CAR_STYLE = { theme: "auto_blueprint", tweaks: { bgPreset: "porsche_gt3", bgDim: "high" } };

const phone = options => runScript({ preset: PRESET, now: NOW, origin: ORIGIN, build: "0123456789abcdef", ...options });
const saved = result => JSON.parse(result.files[STATE]);

function assertWidget(result, label) {
  assert.equal(result.error, null, `${label}: ${result.error && result.error.stack}`);
  assert.ok(result.widget, `${label}: no widget`);
  assert.deepEqual(result.issues, [], label);
}

test("the widget takes the bot's style and keeps the timetable", async () => {
  const before = await phone({ network: {} });
  assertWidget(before, "first run");
  const timetable = JSON.stringify(saved(before).schedule);

  const result = await phone({
    files: before.files,
    now: LATER,
    network: { [STYLE_URL]: answer(CAR_STYLE), [`${ORIGIN}/bg/porsche_gt3.jpg`]: { bytes: 120000 } }
  });
  assertWidget(result, "after the bot's style");
  const state = saved(result);
  assert.equal(state.settings.theme, "auto_blueprint");
  assert.equal(state.settings.styleTweaks.bgPreset, "porsche_gt3");
  assert.equal(state.settings.styleTweaks.bgDim, "high");
  assert.equal(JSON.stringify(state.schedule), timetable, "the timetable is untouched");
  assert.ok(result.images.some(name => name.includes("student-planner-bg-cache/porsche_gt3")), "the car picture is cached");
});

test("a style picked on the phone later is not overwritten by an older one", async () => {
  const first = await phone({ network: {} });
  const state = saved(first);
  state.settings.theme = "nord";
  state.settings.styleSync.localAt = NOW - 10;
  const result = await phone({
    files: { ...first.files, [STATE]: JSON.stringify(state) },
    now: LATER,
    network: { [STYLE_URL]: answer(CAR_STYLE, NOW - 1000) }
  });
  assertWidget(result, "older bot style");
  assert.ok(result.requests.includes(STYLE_URL), "the server was asked");
  assert.equal(saved(result).settings.theme, "nord");
});

test("a bad answer, a 404 or no network leave the style as it is", async () => {
  const first = await phone({ network: {} });
  for (const [label, net] of [
    ["offline", {}],
    ["404", { [STYLE_URL]: { status: 404, body: "{}" } }],
    ["not JSON", { [STYLE_URL]: { body: "<html>" } }],
    ["unknown theme", { [STYLE_URL]: answer({ theme: "rocket", tweaks: {} }) }],
    ["no time", { [STYLE_URL]: { body: JSON.stringify({ ok: true, style: CAR_STYLE }) } }]
  ]) {
    const result = await phone({ files: first.files, network: net, now: NOW + 3600 * 1000 });
    assertWidget(result, label);
    if (label !== "offline") assert.ok(result.requests.includes(STYLE_URL), label);
    assert.equal(saved(result).settings.theme, "aurora", label);
  }
});

test("the widget asks for the style at most every 30 minutes", async () => {
  const first = await phone({ network: { [STYLE_URL]: answer({ theme: "nord", tweaks: {} }) } });
  assert.equal(first.requests.filter(url => url === STYLE_URL).length, 1);
  const soon = await phone({ files: first.files, network: {}, now: NOW + 10 * 60 * 1000 });
  assert.equal(soon.requests.filter(url => url === STYLE_URL).length, 0);
  const later = await phone({ files: first.files, network: {}, now: NOW + 31 * 60 * 1000 });
  assert.equal(later.requests.filter(url => url === STYLE_URL).length, 1);
});

test("a downloaded car picture is used offline without asking again", async () => {
  const first = await phone({
    network: { [STYLE_URL]: answer(CAR_STYLE), [`${ORIGIN}/bg/porsche_gt3.jpg`]: { bytes: 120000 } }
  });
  const offline = await phone({ files: first.files, images: first.images, network: {}, now: NOW + 3600 * 1000 });
  assertWidget(offline, "offline");
  assert.ok(!offline.requests.some(url => url.endsWith(".jpg")), "no new download");
});

test("a broken or huge picture is not cached", async () => {
  for (const bytes of [10, 5 * 1024 * 1024]) {
    const result = await phone({ network: { [STYLE_URL]: answer(CAR_STYLE), [`${ORIGIN}/bg/porsche_gt3.jpg`]: { bytes } } });
    assertWidget(result, `${bytes} bytes`);
    assert.ok(!result.images.some(name => name.includes("bg-cache")), `${bytes} bytes`);
  }
});

test("a copy of the old data is kept once before the first style sync", async () => {
  const first = await phone({ network: {} });
  assert.ok(first.files[BACKUP] === undefined, "nothing to back up on a fresh phone");
  const second = await phone({ files: first.files, network: {} });
  assert.equal(second.files[BACKUP], first.files[STATE]);
  const state = saved(second);
  state.settings.theme = "nord";
  const third = await phone({ files: { ...second.files, [STATE]: JSON.stringify(state) }, network: {} });
  assert.equal(third.files[BACKUP], first.files[STATE], "the first copy is never replaced");
});

test("the bot's link opens the script and links it to the style", async () => {
  const plain = { ...PRESET, settings: { ...PRESET.settings } };
  delete plain.settings.styleSync;
  const result = await runScript({
    preset: plain,
    now: NOW,
    origin: ORIGIN,
    build: "0123456789abcdef",
    runsInWidget: false,
    query: { styleToken: TOKEN },
    network: { [STYLE_URL]: answer({ theme: "nord", tweaks: {} }) },
    choices: [0]
  });
  assert.equal(result.error, null, result.error && result.error.stack);
  const state = JSON.parse(result.files[STATE]);
  assert.equal(state.settings.styleSync.token, TOKEN);
  assert.equal(state.settings.theme, "nord");
  for (const bad of ["short", "<b>", "A".repeat(80)]) {
    const other = await runScript({ preset: plain, now: NOW, origin: ORIGIN, runsInWidget: false, query: { styleToken: bad }, choices: [0] });
    assert.equal(JSON.parse(other.files[STATE]).settings.styleSync, null, bad);
  }
});

test("all 6 cars draw in every size and both layouts, with and without the picture", async () => {
  for (const car of CARS) {
    for (const layout of ["card", "full"]) {
      const preset = {
        ...PRESET,
        settings: { ...PRESET.settings, theme: "auto_blueprint", styleTweaks: { bgPreset: car, layout, bgDim: "low" } }
      };
      for (const family of ["small", "medium", "large"]) {
        for (const cached of [false, true]) {
          const result = await runScript({
            preset,
            now: NOW,
            family,
            images: cached ? [`student-planner-bg-cache/${car}.jpg`] : []
          });
          assertWidget(result, `${car} ${layout} ${family} ${cached ? "with" : "without"} picture`);
        }
      }
    }
  }
});

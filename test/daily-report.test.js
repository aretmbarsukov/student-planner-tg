"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

// Point the store at a temporary folder before any module reads the paths.
const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-report-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");

const users = require("../src/data/users");
const { createDailyReport, lastReportDue, reportText } = require("../src/services/dailyReport");

const OWNER_ID = 777;
const HOUR = 60 * 60 * 1000;
const at = iso => Date.parse(iso);

test.beforeEach(() => {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
});
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

function person(id, lastSeen, firstSeen = "2026-01-01T00:00:00.000Z") {
  return { id: String(id), username: "", firstName: "", lastName: "", lang: "uk", platform: "ios", firstSeen, lastSeen, configsGenerated: 0, visits: 1 };
}

function setup(nowIso, { ready = true, fail = 0 } = {}) {
  const state = { now: at(nowIso), ready, fail, messages: [], attempts: 0, saved: 0, logs: [] };
  const log = (...parts) => state.logs.push(parts.join(" "));
  const report = createDailyReport({
    api: {
      sendMessage: async (chatId, text) => {
        state.attempts += 1;
        if (state.fail > 0) {
          state.fail -= 1;
          throw new Error("Network request failed");
        }
        assert.equal(chatId, OWNER_ID);
        state.messages.push(text);
      }
    },
    ownerId: OWNER_ID,
    isReady: () => state.ready,
    onSent: async () => { state.saved += 1; },
    now: () => state.now,
    logger: { log, warn: log, error: log }
  });
  return { state, report };
}

test("the report is due at 22:00 Madrid time in winter and in summer", () => {
  assert.equal(lastReportDue(at("2026-12-14T21:00:00Z")).due, at("2026-12-14T21:00:00Z"));
  assert.equal(lastReportDue(at("2026-12-14T20:59:59Z")).due, at("2026-12-13T21:00:00Z"));
  assert.equal(lastReportDue(at("2026-07-14T20:00:00Z")).due, at("2026-07-14T20:00:00Z"));
  assert.equal(lastReportDue(at("2026-07-14T19:59:59Z")).due, at("2026-07-13T20:00:00Z"));
});

test("a clock change makes the reported day 23 or 25 hours long", () => {
  const spring = lastReportDue(at("2027-03-28T20:30:00Z"));
  assert.equal(spring.due - spring.since, 23 * HOUR);
  const autumn = lastReportDue(at("2026-10-25T21:30:00Z"));
  assert.equal(autumn.due - autumn.since, 25 * HOUR);
});

test("the report counts each person of the last day once, without the owner", () => {
  const since = at("2026-12-13T21:00:00Z");
  const text = reportText([
    person(1, "2026-12-14T12:00:00Z"),
    person(2, "2026-12-13T21:00:00Z", "2026-12-13T21:00:00Z"),
    person(3, "2026-12-13T20:59:59Z"),
    person(OWNER_ID, "2026-12-14T12:00:00Z", "2026-12-14T12:00:00Z")
  ], since, OWNER_ID);

  assert.match(text, /За добу: 2 людини/);
  assert.match(text, /Нових: 1/);
  assert.match(text, /Усього в списку: 4/);
});

test("a report sent late leaves visits after its 22:00 to the next report", () => {
  const since = at("2026-12-13T21:00:00Z");
  const due = at("2026-12-14T21:00:00Z");
  const users = [person(1, "2026-12-14T12:00:00Z"), person(2, "2026-12-14T21:30:00Z")];
  assert.match(reportText(users, since, OWNER_ID, due), /За добу: 1 людина/);
  assert.match(reportText(users, due, OWNER_ID, due + 24 * HOUR), /За добу: 1 людина/);
});

test("a day without visitors says so", () => {
  assert.match(reportText([], 0, OWNER_ID), /За добу ніхто не заходив/);
});

test("the number of people is declined correctly", () => {
  const people = count => Array.from({ length: count }, (_, i) => person(i + 1, "2026-12-14T12:00:00Z"));
  for (const [count, expected] of [[1, "1 людина"], [3, "3 людини"], [5, "5 людей"], [11, "11 людей"], [21, "21 людина"]]) {
    assert.ok(reportText(people(count), 0, OWNER_ID).includes(expected), expected);
  }
});

test("the first start sends nothing and the next 22:00 sends one report", async () => {
  const { state, report } = setup("2026-12-14T18:00:00Z");
  await report.check();
  assert.equal(state.messages.length, 0);

  state.now = at("2026-12-14T21:00:05Z");
  await report.check();
  await report.check();
  assert.equal(state.messages.length, 1);
  assert.equal(state.saved, 1, "the report time is saved at once");
});

test("a server that slept through 22:00 reports after waking up", async () => {
  users.setLastReportAt(at("2026-12-13T21:00:00Z"));
  const { state, report } = setup("2026-12-15T07:00:00Z");
  await report.check();
  assert.equal(state.messages.length, 1);
});

test("a restart after the report does not send it again", async () => {
  users.setLastReportAt(at("2026-12-14T21:00:00Z"));
  const { state, report } = setup("2026-12-14T21:10:00Z");
  await report.check();
  assert.equal(state.messages.length, 0);
});

test("no report is sent until the saved list is loaded", async () => {
  users.setLastReportAt(at("2026-12-13T21:00:00Z"));
  const { state, report } = setup("2026-12-14T21:00:00Z", { ready: false });
  await report.check();
  assert.equal(state.attempts, 0);

  state.ready = true;
  await report.check();
  assert.equal(state.messages.length, 1);
});

test("a failed report is retried with growing pauses", async () => {
  users.setLastReportAt(at("2026-12-13T21:00:00Z"));
  const { state, report } = setup("2026-12-14T21:00:00Z", { fail: 2 });
  await report.check();
  await report.check();
  assert.equal(state.attempts, 1, "no immediate second attempt");

  for (let i = 0; i < 10; i++) {
    state.now += 60 * 1000;
    await report.check();
  }
  assert.equal(state.attempts, 3);
  assert.equal(state.messages.length, 1);
});

test("a report that keeps failing is given up until the next evening", async () => {
  users.setLastReportAt(at("2026-12-13T21:00:00Z"));
  const { state, report } = setup("2026-12-14T21:00:00Z", { fail: Infinity });
  for (let i = 0; i < 20 * 60; i++) {
    state.now += 60 * 1000;
    await report.check();
  }
  assert.equal(state.attempts, 6);

  state.fail = 0;
  state.now = at("2026-12-15T21:00:00Z");
  await report.check();
  assert.equal(state.messages.length, 1);
});

test("overlapping checks send one report", async () => {
  users.setLastReportAt(at("2026-12-13T21:00:00Z"));
  const { state, report } = setup("2026-12-14T21:00:00Z");
  await Promise.all([report.check(), report.check()]);
  assert.equal(state.messages.length, 1);
});

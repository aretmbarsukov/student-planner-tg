"use strict";

// POST /api/admin/test: the admin's own timetable and design from the builder,
// sent to the iPhone and the Android app in one go. Runs in its own process
// (node --test isolates files), so the env set here only affects it.
const TEST_BOT_TOKEN = "123456:TEST-TOKEN-ADMIN-TEST";
process.env.BOT_TOKEN = TEST_BOT_TOKEN;
process.env.ADMIN_IDS = "42";
process.env.ADMIN_USERNAME = "";
process.env.WEBHOOK_SECRET = "test-webhook-secret-admin-test";
process.env.WEBAPP_URL = "";
process.env.RENDER_EXTERNAL_URL = "";
process.env.RAILWAY_PUBLIC_DOMAIN = "";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

// Users, counters and share links go to a throwaway folder, never the repo's data/.
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-admin-test-"));
process.env.DATA_DIR = tempDir;
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
const { createApp } = require("../src/app");

function signedInitData(user) {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify(user),
    query_id: "AAH"
  });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TEST_BOT_TOKEN).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  return params.toString();
}

const ADMIN = { id: 42, first_name: "Admin" };

// A made-up timetable: tests never hold anyone's real school data.
function sampleConfig() {
  return {
    schemaVersion: 3,
    isConfigured: true,
    profile: { group: "Test-9B", defaultRoom: "12" },
    schedule: {
      activeDays: [1, 2, 3, 4, 5],
      slots: [
        { start: "09:00", end: "09:45" },
        { start: "09:55", end: "10:40" },
        { start: "11:00", end: "11:45" }
      ],
      breaks: [{ afterSlot: 2, start: "10:40", end: "11:00", label: "Lunch" }],
      subjects: [
        { id: "subj_1", name: "Physics", room: "12", color: "#3b82f6" },
        { id: "subj_2", name: "Biology", room: "7", color: "#22c55e" }
      ],
      timetable: { 1: ["subj_1", "subj_2", "subj_1"], 2: ["subj_2", "subj_1", null] }
    },
    settings: { theme: "sunset", accent: "pink" }
  };
}

function fakeBot({ failIos = false, gate = null } = {}) {
  const calls = [];
  const api = {
    sendMessage: async (_chat, text) => {
      calls.push({ type: "message", text });
      return { message_id: calls.length };
    },
    sendChatAction: async () => {},
    sendDocument: async (_chat, file) => {
      if (gate) await gate;
      const name = file && file.filename;
      if (failIos && name === "StudentPlanner.js") throw new Error("Telegram refused the file");
      calls.push({ type: "document", name, text: file && file.fileData ? file.fileData.toString("utf8") : "" });
      return { document: { file_id: `file-${calls.length}` } };
    }
  };
  return { api, calls };
}

function documentNamed(calls, name) {
  return calls.find(call => call.type === "document" && call.name === name);
}

// The APK lookup goes to GitHub: answer "not found" so no test touches the network.
function quietNetwork(t) {
  t.mock.method(globalThis, "fetch", async () => new Response("", { status: 404 }));
  for (const method of ["warn", "error", "log"]) t.mock.method(console, method, () => {});
}

function withServer(bot, run) {
  return new Promise((resolve, reject) => {
    const server = createApp({ bot }).listen(0, "127.0.0.1", async () => {
      try {
        await run(`http://127.0.0.1:${server.address().port}`);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

test("admin test: only a signed admin may send one", async t => {
  const realFetch = globalThis.fetch;
  quietNetwork(t);
  const bot = fakeBot();
  await withServer(bot, async origin => {
    const unsigned = await realFetch(`${origin}/api/admin/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: 42, initData: "", state: "in_lesson" })
    });
    assert.equal(unsigned.status, 401);
    const stranger = await realFetch(`${origin}/api/admin/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: 7, initData: signedInitData({ id: 7 }), state: "in_lesson", platforms: ["ios", "android"] })
    });
    assert.equal(stranger.status, 404);
  });
  assert.equal(bot.calls.length, 0, "nothing reaches Telegram");
});

test("admin test: an unknown state, phone or timetable is refused", async t => {
  const realFetch = globalThis.fetch;
  quietNetwork(t);
  const bot = fakeBot();
  const post = (origin, body) => realFetch(`${origin}/api/admin/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId: ADMIN.id, initData: signedInitData(ADMIN), ...body })
  });
  await withServer(bot, async origin => {
    assert.equal((await post(origin, { state: "party" })).status, 400);
    assert.equal((await post(origin, { state: "in_lesson", platforms: ["ios", "blackberry"] })).status, 400);
    assert.equal((await post(origin, { state: "in_lesson", platforms: [] })).status, 400);
    assert.equal((await post(origin, { state: "in_lesson", platforms: "ios" })).status, 400);
    assert.equal((await post(origin, { state: "in_lesson", config: { foo: 1 } })).status, 400);
    assert.equal((await post(origin, { state: "in_lesson", config: { schedule: { slots: [] } } })).status, 400);
    assert.equal((await post(origin, { state: "in_lesson", config: "SP1:abc" })).status, 400);
  });
  assert.equal(bot.calls.length, 0);
});

test("admin test: the builder's timetable and design go to both phones", async t => {
  const realFetch = globalThis.fetch;
  quietNetwork(t);
  const bot = fakeBot();
  await withServer(bot, async origin => {
    const response = await realFetch(`${origin}/api/admin/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: ADMIN.id,
        initData: signedInitData(ADMIN),
        lang: "en",
        state: "big_break",
        platforms: ["ios", "android"],
        config: sampleConfig()
      })
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.ok, true);
    assert.equal(data.state, "big_break");
    assert.deepEqual(data.results.map(item => [item.platform, item.ok]), [["ios", true], ["android", true]]);
  });

  const script = documentNamed(bot.calls, "StudentPlanner.js");
  assert.ok(script, "the iPhone script was sent");
  assert.match(script.text, /Test-9B/);
  assert.match(script.text, /"debugState":"big_break"/);
  assert.match(script.text, /"theme":"sunset"/);

  const android = documentNamed(bot.calls, "StudentPlanner-config.json");
  assert.ok(android, "the Android config was sent");
  const config = JSON.parse(android.text);
  assert.equal(config.profile.group, "Test-9B");
  assert.equal(config.settings.debugState, "big_break");
  assert.equal(config.settings.theme, "sunset");
  assert.deepEqual(config.schedule.subjects.map(subject => subject.name), ["Physics", "Biology"]);
});

test("admin test: \"as now\" forces no widget state", async t => {
  const realFetch = globalThis.fetch;
  quietNetwork(t);
  const bot = fakeBot();
  await withServer(bot, async origin => {
    const response = await realFetch(`${origin}/api/admin/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: ADMIN.id,
        initData: signedInitData(ADMIN),
        state: "live",
        platforms: ["android"],
        config: { ...sampleConfig(), settings: { theme: "sunset", debugState: "exam_tomorrow" } }
      })
    });
    assert.equal(response.status, 200);
  });
  const android = documentNamed(bot.calls, "StudentPlanner-config.json");
  assert.equal(JSON.parse(android.text).settings.debugState, "");
  assert.equal(documentNamed(bot.calls, "StudentPlanner.js"), undefined, "only the phone that was asked for");
});

test("admin test: with an empty builder the sample timetable is sent", async t => {
  const realFetch = globalThis.fetch;
  quietNetwork(t);
  const bot = fakeBot();
  await withServer(bot, async origin => {
    const response = await realFetch(`${origin}/api/admin/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: ADMIN.id, initData: signedInitData(ADMIN), state: "in_lesson", platform: "ios" })
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.deepEqual(data.results.map(item => item.platform), ["ios"]);
  });
  const script = documentNamed(bot.calls, "StudentPlanner.js");
  assert.match(script.text, /Student Planner Test/);
  assert.match(script.text, /"debugState":"in_lesson"/);
});

test("admin test: one phone failing is reported apart from the other", async t => {
  const realFetch = globalThis.fetch;
  quietNetwork(t);
  const bot = fakeBot({ failIos: true });
  await withServer(bot, async origin => {
    const response = await realFetch(`${origin}/api/admin/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: ADMIN.id,
        initData: signedInitData(ADMIN),
        state: "in_lesson",
        platforms: ["ios", "android"],
        config: sampleConfig()
      })
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.ok, true);
    assert.deepEqual(data.results.map(item => [item.platform, item.ok]), [["ios", false], ["android", true]]);
  });
  assert.ok(documentNamed(bot.calls, "StudentPlanner-config.json"), "Android still got its files");
});

test("admin test: nothing delivered is an error", async t => {
  const realFetch = globalThis.fetch;
  quietNetwork(t);
  const bot = fakeBot({ failIos: true });
  await withServer(bot, async origin => {
    const response = await realFetch(`${origin}/api/admin/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: ADMIN.id, initData: signedInitData(ADMIN), state: "in_lesson", platforms: ["ios"] })
    });
    assert.equal(response.status, 502);
    const data = await response.json();
    assert.equal(data.ok, false);
    assert.deepEqual(data.results.map(item => [item.platform, item.ok]), [["ios", false]]);
  });
});

test("admin test: a second tap while the first is still sending is refused", async t => {
  const realFetch = globalThis.fetch;
  quietNetwork(t);
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  const bot = fakeBot({ gate });
  await withServer(bot, async origin => {
    const body = JSON.stringify({
      userId: ADMIN.id,
      initData: signedInitData(ADMIN),
      state: "in_lesson",
      platforms: ["ios", "android"],
      config: sampleConfig()
    });
    const send = () => realFetch(`${origin}/api/admin/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    const first = send();
    // The first request is waiting on Telegram when the second one arrives.
    await new Promise(resolve => setTimeout(resolve, 150));
    let secondStatus;
    try {
      const second = await realFetch(`${origin}/api/admin/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(2000)
      });
      secondStatus = second.status;
    } catch (error) {
      secondStatus = "no answer";
    } finally {
      open();
    }
    assert.equal(secondStatus, 409);
    assert.equal((await first).status, 200);
    // Once it is done, the next test may be sent again.
    assert.equal((await send()).status, 200);
  });
  assert.equal(bot.calls.filter(call => call.name === "StudentPlanner.js").length, 2);
});

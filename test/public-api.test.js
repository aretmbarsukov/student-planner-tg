"use strict";

// The public HTTP routes over a real socket: generation, share links, /import,
// rate limits and the webhook secret. Runs in its own process, so the env set
// here only affects this file.
const TEST_BOT_TOKEN = "123456:TEST-TOKEN-PUBLIC-API";
process.env.BOT_TOKEN = TEST_BOT_TOKEN;
process.env.ADMIN_IDS = "";
process.env.ADMIN_USERNAME = "";
process.env.WEBHOOK_SECRET = "test-webhook-secret-public-api";
process.env.WEBAPP_URL = "";
process.env.RENDER_EXTERNAL_URL = "";
process.env.RAILWAY_PUBLIC_DOMAIN = "";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-public-api-"));
process.env.DATA_DIR = tempDir;
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const { createApp } = require("../src/app");
const { saveSharedPreset } = require("../src/data/presets");

function signedInitData(user) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) });
  const dataCheckString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TEST_BOT_TOKEN).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  return params.toString();
}

const USER = { id: 501, first_name: "Test" };

// Made-up timetable: tests never hold real school data.
function sampleConfig() {
  return {
    profile: { group: "Test-7A" },
    schedule: {
      activeDays: [1, 2],
      slots: [{ start: "09:00", end: "09:45" }, { start: "09:55", end: "10:40" }],
      subjects: [{ id: "subj_1", name: "Maths", color: "#3b82f6" }],
      timetable: { 1: ["subj_1", null], 2: [null, "subj_1"] }
    }
  };
}

function fakeBot({ gate = null } = {}) {
  const calls = [];
  const api = {
    sendMessage: async (_chat, text) => { calls.push({ type: "message", text }); return { message_id: calls.length }; },
    sendChatAction: async () => {},
    sendDocument: async (_chat, file) => {
      calls.push({ type: "upload-started" });
      if (gate) await gate;
      calls.push({ type: "document", name: file && file.filename });
      return { document: { file_id: `file-${calls.length}` } };
    }
  };
  return { api, calls };
}

function quiet(t) {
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

const generate = (origin, body) => fetch(`${origin}/api/generate`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
});

test("generate: unsigned, forged or mismatched users are refused and nothing is sent", async t => {
  quiet(t);
  const bot = fakeBot();
  await withServer(bot, async origin => {
    assert.equal((await generate(origin, { userId: USER.id, initData: "", config: sampleConfig() })).status, 401);
    const forged = signedInitData(USER).replace(/hash=[0-9a-f]{4}/, "hash=0000");
    assert.equal((await generate(origin, { userId: USER.id, initData: forged, config: sampleConfig() })).status, 401);
    const other = await generate(origin, { userId: 999, initData: signedInitData(USER), config: sampleConfig() });
    assert.equal(other.status, 401, "userId must be the signed user");
  });
  assert.equal(bot.calls.length, 0);
});

test("generate: missing, array or empty timetables are a 400", async t => {
  quiet(t);
  const bot = fakeBot();
  await withServer(bot, async origin => {
    const auth = { userId: USER.id, initData: signedInitData(USER) };
    assert.equal((await generate(origin, { ...auth })).status, 400);
    assert.equal((await generate(origin, { ...auth, config: [] })).status, 400);
    assert.equal((await generate(origin, { ...auth, config: {} })).status, 400);
    assert.equal((await generate(origin, { ...auth, config: "x" })).status, 400);
  });
  assert.equal(bot.calls.length, 0);
});

test("generate: a signed user gets the iPhone script once", async t => {
  quiet(t);
  const bot = fakeBot();
  await withServer(bot, async origin => {
    const response = await generate(origin, { userId: USER.id, initData: signedInitData(USER), lang: "en", config: sampleConfig() });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const data = await response.json();
    assert.equal(data.ok, true);
    assert.equal(data.delivered, true);
    assert.equal(data.group, "Test-7A");
  });
  assert.equal(bot.calls.filter(call => call.name === "StudentPlanner.js").length, 1);
});

test("generate: a second tap while the first is still sending is a 409", async t => {
  quiet(t);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const bot = fakeBot({ gate });
  await withServer(bot, async origin => {
    const body = { userId: USER.id, initData: signedInitData(USER), lang: "en", config: sampleConfig() };
    const first = generate(origin, body);
    // Wait until the first request is inside the delivery.
    for (let i = 0; i < 200 && !bot.calls.some(call => call.type === "upload-started"); i++) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const second = await generate(origin, body);
    assert.equal(second.status, 409);
    release();
    assert.equal((await first).status, 200);
    const third = await generate(origin, body);
    assert.equal(third.status, 200, "free again after the first one ends");
  });
});

test("share links: unknown ids are a 404, saved ones are served with no-store and noindex", async t => {
  quiet(t);
  await withServer(null, async origin => {
    assert.equal((await fetch(`${origin}/api/preset/nope-nope-nope`)).status, 404);
    assert.equal((await fetch(`${origin}/api/preset/..%2F..%2Fusers`)).status, 404);
    const id = saveSharedPreset(JSON.stringify({ schedule: { slots: [] } }));
    const response = await fetch(`${origin}/api/preset/${id}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("x-robots-tag"), /noindex/);
  });
});

test("share links: the sweep deletes expired files and keeps fresh ones", () => {
  const { sweepPresets, PRESETS_DIR, PRESET_TTL_MS, loadSharedPreset } = require("../src/data/presets");
  const fresh = saveSharedPreset(JSON.stringify({ schedule: { slots: [] }, n: 1 }));
  const old = saveSharedPreset(JSON.stringify({ schedule: { slots: [] }, n: 2 }));
  const oldFile = path.join(PRESETS_DIR, `${old}.json`);
  const past = (Date.now() - PRESET_TTL_MS - 60000) / 1000;
  fs.utimesSync(oldFile, past, past);
  // A file that is not a share link is never touched.
  const stranger = path.join(PRESETS_DIR, "notes.txt");
  fs.writeFileSync(stranger, "x");
  assert.ok(sweepPresets() >= 1);
  assert.equal(fs.existsSync(oldFile), false);
  assert.equal(fs.existsSync(stranger), true);
  assert.ok(loadSharedPreset(fresh));
});

test("/import: bad data is a 400, a stale id a 404, a good link gets a nonce CSP", async t => {
  quiet(t);
  await withServer(null, async origin => {
    assert.equal((await fetch(`${origin}/import?data=${encodeURIComponent("<script>")}`)).status, 400);
    assert.equal((await fetch(`${origin}/import?id=abcdefgh`)).status, 404);
    const data = Buffer.from('{"schedule":{}}').toString("base64url");
    const response = await fetch(`${origin}/import?data=${data}`);
    assert.equal(response.status, 200);
    const csp = response.headers.get("content-security-policy");
    const nonce = /script-src 'nonce-([^']+)'/.exec(csp)[1];
    assert.ok(nonce.length >= 16);
    assert.match(await response.text(), new RegExp(`nonce="${nonce.replace(/[+/=]/g, "\\$&")}"`));
  });
});

test("rate limit: generation answers 429 after 20 requests a minute", async t => {
  quiet(t);
  await withServer(null, async origin => {
    let last;
    for (let i = 0; i < 21; i++) last = await generate(origin, {});
    assert.equal(last.status, 429);
  });
});

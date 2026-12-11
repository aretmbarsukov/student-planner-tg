"use strict";

// GET /api/admin/diag (server side of the Mini App dev panel). Runs in its own
// process (node --test isolates files), so the env set here only affects it.
// dotenv never overrides variables that are already set.
const TEST_BOT_TOKEN = "123456:TEST-TOKEN-DIAG";
process.env.BOT_TOKEN = TEST_BOT_TOKEN;
process.env.ADMIN_IDS = "42";
process.env.ADMIN_USERNAME = "";
process.env.WEBHOOK_SECRET = "test-webhook-secret-diag";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const test = require("node:test");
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

function withServer(run) {
  return new Promise((resolve, reject) => {
    const server = createApp().listen(0, "127.0.0.1", async () => {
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

test("diag requires a signed initData", () =>
  withServer(async origin => {
    const response = await fetch(`${origin}/api/admin/diag?userId=42`);
    assert.equal(response.status, 401);
  }));

test("diag hides itself from non-admins", () =>
  withServer(async origin => {
    const response = await fetch(`${origin}/api/admin/diag?userId=7`, {
      headers: { "x-telegram-init-data": signedInitData({ id: 7, username: "someone" }) }
    });
    assert.equal(response.status, 404);
  }));

test("diag rejects initData signed for another user id", () =>
  withServer(async origin => {
    const response = await fetch(`${origin}/api/admin/diag?userId=42`, {
      headers: { "x-telegram-init-data": signedInitData({ id: 7, username: "someone" }) }
    });
    assert.equal(response.status, 401);
  }));

test("diag returns non-secret server facts to the admin", () =>
  withServer(async origin => {
    const response = await fetch(`${origin}/api/admin/diag?userId=42`, {
      headers: { "x-telegram-init-data": signedInitData({ id: 42, username: "admin" }) }
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    for (const secret of [TEST_BOT_TOKEN, "test-webhook-secret-diag", "ADMIN_IDS"]) {
      assert.ok(!text.includes(secret), `diag leaks ${secret}`);
    }
    const body = JSON.parse(text);
    assert.equal(body.ok, true);
    assert.equal(typeof body.version, "string");
    assert.match(body.node, /^v\d+/);
    assert.equal(typeof body.uptimeSec, "number");
    assert.equal(typeof body.memoryMb.rss, "number");
    assert.equal(body.botConfigured, false);
    assert.equal(body.mode, "no-bot");
    assert.equal(Array.isArray(body.users), false, "no user records, only counts");
    assert.equal(typeof body.users.total, "number");
  }));

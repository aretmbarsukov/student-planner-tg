"use strict";

// The Mini App admin panel asks the server for user counts. It must get counts
// only, never the names and usernames of the people. Own process: env is local.
const TEST_BOT_TOKEN = "123456:TEST-TOKEN-ADMIN-STATS";
process.env.BOT_TOKEN = TEST_BOT_TOKEN;
process.env.ADMIN_IDS = "601";
process.env.ADMIN_USERNAME = "";
process.env.WEBAPP_URL = "";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-admin-stats-"));
process.env.DATA_DIR = tempDir;
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const { createApp } = require("../src/app");
const { trackUser } = require("../src/data/users");

function signedInitData(user) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user) });
  const dataCheckString = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TEST_BOT_TOKEN).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  return params.toString();
}

function withServer(run) {
  return new Promise((resolve, reject) => {
    const server = createApp({ bot: null }).listen(0, "127.0.0.1", async () => {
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

const stats = (origin, user) => fetch(`${origin}/api/admin/stats?userId=${user.id}`, {
  headers: { "x-telegram-init-data": signedInitData(user) }
});

test("admin stats are counts only", async () => {
  trackUser({ id: 9001, first_name: "Test", username: "test_person_one" }, "en", "ios");
  trackUser({ id: 9002, first_name: "Test", username: "test_person_two" }, "uk", "android");
  await withServer(async origin => {
    const response = await stats(origin, { id: 601, first_name: "Admin" });
    assert.equal(response.status, 200);
    const text = await response.text();
    assert.ok(!text.includes("test_person"), "no usernames leave the server");
    const data = JSON.parse(text);
    assert.equal(data.users, undefined);
    assert.equal(data.total, 2);
    assert.equal(data.ios, 1);
    assert.equal(data.android, 1);
    assert.equal(data.loading, false);
  });
});

test("people who are not admins get a 404", async () => {
  await withServer(async origin => {
    const response = await stats(origin, { id: 602, first_name: "Test" });
    assert.equal(response.status, 404);
  });
});

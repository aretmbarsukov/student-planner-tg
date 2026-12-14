"use strict";

// The owner's inbox: storage of questions and wishes, and the protected API.
const TEST_BOT_TOKEN = "123456:TEST-TOKEN-INBOX";
process.env.BOT_TOKEN = TEST_BOT_TOKEN;
process.env.ADMIN_IDS = "777,42";
process.env.ADMIN_USERNAME = "";
process.env.WEBAPP_URL = "";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-inbox-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");

const inbox = require("../src/data/inbox");
const { trackRestore } = require("../src/data/restore");
const { createApp } = require("../src/app");

const DAY = 24 * 60 * 60 * 1000;

test.beforeEach(() => {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
});
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

function question(id, overrides = {}) {
  return {
    id, userId: id.split("-")[0], name: "Оля", username: "olia", lang: "uk", platform: "android",
    kind: "question", question: "Як встановити?", answer: "Відкрий APK.", answeredBy: "ai", wish: "", open: false,
    ...overrides
  };
}

test("a question is stored once even when Telegram repeats the update", () => {
  assert.ok(inbox.addRecord(question("1-10")));
  assert.equal(inbox.addRecord(question("1-10", { question: "повтор" })), null);
  assert.deepEqual(inbox.listRecords().map(record => record.question), ["Як встановити?"]);
});

test("the newest records come first", () => {
  const now = Date.now();
  inbox.addRecord(question("1-1"), now - 2000);
  inbox.addRecord(question("1-2"), now);
  inbox.addRecord(question("1-3"), now - 1000);
  assert.deepEqual(inbox.listRecords().map(record => record.id), ["1-2", "1-3", "1-1"]);
});

test("long texts and unknown values are cut down before they are saved", () => {
  inbox.addRecord(question("1-10", { question: "я".repeat(9000), name: "n".repeat(900), kind: "evil", answeredBy: "evil", extra: "x" }));
  const [record] = inbox.listRecords();
  assert.ok(record.question.length <= 4096);
  assert.ok(record.name.length <= 256);
  assert.equal(record.kind, "question");
  assert.equal(record.answeredBy, "");
  assert.equal(record.extra, undefined);
});

test("records older than 90 days and beyond the newest 500 are dropped", () => {
  const now = Date.now();
  inbox.addRecord(question("1-1"), now - 91 * DAY);
  for (let i = 0; i < 505; i++) inbox.addRecord(question(`2-${i}`), now - 1000 + i);
  const ids = inbox.listRecords().map(record => record.id);
  assert.equal(ids.length, 500);
  assert.ok(!ids.includes("1-1"));
  assert.ok(!ids.includes("2-0"));
  assert.ok(ids.includes("2-504"));
});

test("long records cannot outgrow the saved copy, which is read up to 10 MB", () => {
  const now = Date.now();
  const text = "\u0001".repeat(4096);
  const records = Array.from({ length: 500 }, (_, i) => ({ ...question(`1-${i}`), question: text, answer: text, at: new Date(now + i).toISOString() }));
  inbox.restoreInbox(records);
  assert.ok(Buffer.byteLength(JSON.stringify(inbox.readInbox(), null, 2)) < 5 * 1024 * 1024);
  const kept = inbox.listRecords();
  assert.ok(kept.length > 50);
  assert.equal(kept[0].id, "1-499", "the newest stay");
});

test("a deleted record keeps no personal data and does not come back from an older copy", () => {
  inbox.addRecord(question("1-10"));
  const copy = inbox.readInbox();
  inbox.deleteRecords(["1-10", "nothing"]);
  assert.deepEqual(inbox.listRecords(), []);
  assert.doesNotMatch(JSON.stringify(inbox.readInbox()), /Оля|olia|встановити/);

  inbox.restoreInbox(copy);
  assert.deepEqual(inbox.listRecords(), []);
});

test("two copies are merged by record and the later change wins", () => {
  const now = Date.now();
  inbox.addRecord(question("1-10", { open: true }), now - 5000);
  const copy = inbox.readInbox();
  inbox.updateRecords(["1-10"], record => { record.open = false; });
  inbox.restoreInbox([...copy, { ...copy[0], id: "2-20", userId: "2" }]);

  const records = inbox.listRecords();
  assert.deepEqual(records.map(record => record.id).sort(), ["1-10", "2-20"]);
  assert.equal(records.find(record => record.id === "1-10").open, false);
});

test("a damaged or missing copy changes nothing", () => {
  inbox.addRecord(question("1-10"));
  for (const bad of [undefined, null, "x", {}, [null, 5, { id: "../../x" }, { id: "1-11", at: "never" }]]) inbox.restoreInbox(bad);
  assert.deepEqual(inbox.listRecords().map(record => record.id), ["1-10"]);
});

test("a change is announced, a restore is not", () => {
  let changes = 0;
  inbox.onInboxChanged(() => { changes += 1; });
  inbox.addRecord(question("1-10"));
  inbox.updateRecords(["1-10"], record => { record.open = true; });
  inbox.deleteRecords(["1-10"]);
  assert.equal(changes, 3);
  inbox.restoreInbox([]);
  inbox.updateRecords(["unknown"], () => {});
  assert.equal(changes, 3);
  inbox.onInboxChanged(null);
});

// --- API --------------------------------------------------------------------

function signedInitData(user) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user), query_id: "AAH" });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TEST_BOT_TOKEN).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  return params.toString();
}

async function withServer(run, { sendMessage } = {}) {
  const sent = [];
  const bot = {
    api: {
      sendMessage: async (chatId, text, options) => {
        if (sendMessage) await sendMessage();
        sent.push({ chatId: String(chatId), text, options });
      }
    }
  };
  const server = await new Promise(resolve => {
    const started = createApp({ bot }).listen(0, "127.0.0.1", () => resolve(started));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const read = (userId = 777) => fetch(`${origin}/api/admin/inbox?userId=${userId}`, {
    headers: { "x-telegram-init-data": signedInitData({ id: userId }) }
  });
  const act = (body, userId = 777) => fetch(`${origin}/api/admin/inbox`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, initData: signedInitData({ id: userId }), ...body })
  });
  try {
    await run({ origin, read, act, sent });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

test("only the owner can read the inbox: strangers and other admins get 404, unsigned requests 401", () =>
  withServer(async ({ origin, read }) => {
    inbox.addRecord(question("1-10"));
    assert.equal((await fetch(`${origin}/api/admin/inbox?userId=777`)).status, 401);
    for (const userId of [7, 42]) {
      const response = await read(userId);
      assert.equal(response.status, 404);
      assert.doesNotMatch(await response.text(), /встановити/);
    }
    const response = await read();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const { items } = await response.json();
    assert.deepEqual(items.map(item => [item.id, item.question, item.answer]), [["1-10", "Як встановити?", "Відкрий APK."]]);
  }));

test("only the owner can change the inbox", () =>
  withServer(async ({ origin, act, sent }) => {
    inbox.addRecord(question("1-10"));
    for (const action of ["reply", "done", "delete"]) {
      assert.equal((await act({ action, ids: ["1-10"], text: "x" }, 7)).status, 404);
      assert.equal((await act({ action, ids: ["1-10"], text: "x" }, 42)).status, 404);
    }
    const unsigned = await fetch(`${origin}/api/admin/inbox`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: 777, action: "delete", ids: ["1-10"] })
    });
    assert.equal(unsigned.status, 401);
    assert.equal(sent.length, 0);
    assert.equal(inbox.listRecords().length, 1);
  }));

test("the owner's reply reaches the person in their language and closes the question", () =>
  withServer(async ({ act, sent }) => {
    inbox.addRecord(question("1-10", { lang: "ru", open: true, question: "Где <кнопка>?" }));
    const response = await act({ action: "reply", ids: ["1-10"], text: "  Внизу & справа  " });
    assert.equal(response.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].chatId, "1");
    assert.match(sent[0].text, /Автор ответил/);
    assert.match(sent[0].text, /Где &lt;кнопка&gt;\?/);
    assert.match(sent[0].text, /Внизу &amp; справа/);
    const [record] = inbox.listRecords();
    assert.equal(record.reply, "Внизу & справа");
    assert.equal(record.open, false);
  }));

test("after a restart the owner does not see an empty list before the saved one is loaded", () =>
  withServer(async ({ read, act }) => {
    let ready = false;
    let finish;
    trackRestore(new Promise(resolve => { finish = resolve; }), () => ready);
    const early = read();
    setTimeout(() => {
      inbox.restoreInbox([{ ...question("1-10"), at: new Date().toISOString() }]);
      ready = true;
      finish("restored");
    }, 50);
    const { items } = await (await early).json();
    assert.deepEqual(items.map(item => item.id), ["1-10"]);

    trackRestore(Promise.resolve("unavailable"), () => false);
    assert.equal((await read()).status, 503);
    assert.equal((await act({ action: "delete", ids: ["1-10"] })).status, 503);
    trackRestore(Promise.resolve("invalid"), () => false);
    assert.equal((await read()).status, 200, "a damaged copy never loads, so the local list is shown");
    trackRestore(null);
  }));

test("a double tap does not send the same reply twice", () =>
  withServer(async ({ act, sent }) => {
    inbox.addRecord(question("1-10", { open: true }));
    const reply = () => act({ action: "reply", ids: ["1-10"], text: "Готово" });
    const statuses = (await Promise.all([reply(), reply()])).map(response => response.status).sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal((await reply()).status, 200);
    assert.equal(sent.length, 1);
  }, { sendMessage: () => new Promise(resolve => setTimeout(resolve, 50)) }));

test("a reply that Telegram refuses is reported and the question stays open", () => {
  const blocked = Object.assign(new Error("Forbidden"), { error_code: 403, description: "Forbidden: bot was blocked by the user" });
  return withServer(async ({ act }) => {
    inbox.addRecord(question("1-10", { open: true }));
    const response = await act({ action: "reply", ids: ["1-10"], text: "Готово" });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { ok: false, error: "blocked" });
    const [record] = inbox.listRecords();
    assert.equal(record.open, true);
    assert.equal(record.reply, "");
  }, { sendMessage: async () => { throw blocked; } });
});

test("done, open and delete work for a whole group of wishes", () =>
  withServer(async ({ act }) => {
    for (const id of ["1-1", "2-2", "3-3"]) inbox.addRecord(question(id, { kind: "wish", wish: "Нагадування", open: true }));
    assert.equal((await act({ action: "done", ids: ["1-1", "2-2"] })).status, 200);
    assert.deepEqual(inbox.listRecords().filter(record => record.open).map(record => record.id), ["3-3"]);
    assert.equal((await act({ action: "open", ids: ["1-1"] })).status, 200);
    assert.equal((await act({ action: "delete", ids: ["1-1", "3-3"] })).status, 200);
    assert.deepEqual(inbox.listRecords().map(record => record.id), ["2-2"]);
  }));

test("malformed changes are rejected without side effects", () =>
  withServer(async ({ act, sent }) => {
    inbox.addRecord(question("1-10", { open: true }));
    const bad = [
      {}, { action: "drop", ids: ["1-10"] }, { action: "done" }, { action: "done", ids: [] }, { action: "done", ids: "1-10" },
      { action: "done", ids: [{ id: "1-10" }] }, { action: "done", ids: ["../x"] }, { action: "delete", ids: Array(501).fill("1-10") },
      { action: "reply", ids: ["1-10"] }, { action: "reply", ids: ["1-10"], text: "   " }, { action: "reply", ids: ["1-10"], text: { a: 1 } },
      { action: "reply", ids: ["1-10"], text: "я".repeat(3001) }, { action: "reply", ids: ["1-10", "1-11"], text: "x" }
    ];
    for (const body of bad) assert.equal((await act(body)).status, 400, JSON.stringify(body).slice(0, 80));
    assert.equal((await act({ action: "reply", ids: ["9-9"], text: "x" })).status, 404);
    assert.equal(sent.length, 0);
    assert.equal(inbox.listRecords()[0].open, true);
  }));

test("the page itself is public but holds no data and no inline scripts", () =>
  withServer(async ({ origin }) => {
    inbox.addRecord(question("1-10"));
    const response = await fetch(`${origin}/inbox.html`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.doesNotMatch(html, /встановити|olia/);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
    assert.doesNotMatch(html, /\son\w+=/);
  }));

"use strict";

// The "12 new styles" broadcast: Telegram limits, blocked people, no second
// delivery, and nothing sent without an admin's confirmation.
process.env.ADMIN_IDS = "77";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-broadcast-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");
config.WEBAPP_URL = "https://planner.example";
fs.writeFileSync(config.USERS_PATH, "[]\n");

const { Bot } = require("grammy");
const { runBroadcast, classifyError, createDeliveryLog, deliveryLogPath } = require("../src/services/broadcast");
const { registerStyleBroadcast, styleMessage, reportText } = require("../src/bot/broadcastStyles");
const { registerHandlers } = require("../src/bot/handlers");

test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const apiError = (code, description, parameters) => Object.assign(new Error(description), { error_code: code, description, parameters });

test("Telegram errors are sorted into retry, blocked and failed", () => {
  assert.deepEqual(classifyError(apiError(429, "Too Many Requests", { retry_after: 3 })), { kind: "retry", waitMs: 3250 });
  assert.deepEqual(classifyError(apiError(429, "Too Many Requests", { retry_after: 9999 })), { kind: "retry", waitMs: 120250 });
  assert.equal(classifyError(apiError(403, "Forbidden: bot was blocked by the user")).kind, "blocked");
  assert.equal(classifyError(apiError(400, "Bad Request: chat not found")).kind, "blocked");
  assert.equal(classifyError(apiError(400, "Bad Request: message is too long")).kind, "failed");
  assert.equal(classifyError(apiError(502, "Bad Gateway")).kind, "retry");
  assert.equal(classifyError(new Error("socket hang up")).kind, "retry");
});

test("a run waits for Telegram, counts blocked people and never sends twice", async () => {
  const sent = [];
  const waits = [];
  const failures = { 2: [apiError(429, "Too Many Requests", { retry_after: 3 })], 5: [new Error("reset"), new Error("reset")] };
  const api = {
    sendMessage: async (chatId, text) => {
      const queue = failures[chatId];
      if (queue && queue.length) throw queue.shift();
      if (chatId === "3") throw apiError(403, "Forbidden: bot was blocked by the user");
      if (chatId === "4") throw apiError(400, "Bad Request: chat not found");
      if (chatId === "6") throw apiError(400, "Bad Request: can't parse entities");
      sent.push([chatId, text]);
      return { message_id: 1 };
    }
  };
  const log = createDeliveryLog(deliveryLogPath(tempDir, "test_run"));
  const recipients = ["1", "2", "3", "4", "5", "6", "1"].map(id => ({ id, lang: "uk" }));
  let clock = 0;
  const report = await runBroadcast({
    api,
    recipients,
    message: record => ({ text: `hi ${record.id}`, options: {} }),
    log,
    delayMs: 50,
    sleep: async ms => { waits.push(ms); clock += ms; },
    now: () => clock
  });
  assert.deepEqual(sent.map(([id]) => id), ["1", "2", "5"]);
  assert.equal(report.total, 7);
  assert.equal(report.sent, 3);
  assert.equal(report.blocked, 2);
  assert.equal(report.failed, 1);
  assert.equal(report.skipped, 1);
  assert.equal(report.retries, 3);
  assert.ok(waits.includes(3250), "waits as long as Telegram asks");
  assert.ok(waits.includes(1000) && waits.includes(2000), "network errors back off");
  assert.equal(waits.filter(ms => ms === 50).length, 6, "a pause after every message");

  // A second run (say, after a restart) reaches only those not reached yet.
  sent.length = 0;
  const again = await runBroadcast({
    api,
    recipients,
    message: record => ({ text: `hi ${record.id}`, options: {} }),
    log: createDeliveryLog(deliveryLogPath(tempDir, "test_run")),
    sleep: async () => {},
    now: () => 0
  });
  assert.deepEqual(sent, []);
  assert.equal(again.skipped, 4);
});

test("a broken delivery log does not stop the run and campaign ids are checked", async () => {
  const file = deliveryLogPath(tempDir, "broken");
  fs.writeFileSync(file, "{not json");
  const log = createDeliveryLog(file);
  assert.equal(log.size(), 0);
  assert.throws(() => deliveryLogPath(tempDir, "../etc"), /Invalid campaign/);
});

test("each person gets their language and the button of their phone", () => {
  const ios = styleMessage({ id: "1", lang: "es", platform: "ios" });
  assert.match(ios.text, /12 estilos nuevos/);
  const iosButtons = ios.options.reply_markup.inline_keyboard.flat();
  assert.equal(iosButtons.length, 1);
  assert.equal(iosButtons[0].web_app.url, "https://planner.example?lang=es&platform=ios&open=styles");

  const android = styleMessage({ id: "2", lang: "xx", platform: "android" });
  assert.match(android.text, /12 new widget styles/);
  const androidButtons = android.options.reply_markup.inline_keyboard.flat();
  assert.equal(androidButtons[0].web_app.url, "https://planner.example?lang=en&platform=android&open=styles");
  assert.equal(androidButtons[1].callback_data, "apk:update");
  assert.match(reportText({ total: 3, sent: 2, skipped: 0, blocked: 1, failed: 0, retries: 0, ms: 4000 }), /Доставлено: 2/);
});

const BOT_INFO = { id: 123, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false };

function fakeBot() {
  const calls = [];
  const bot = new Bot("123:TEST", { botInfo: BOT_INFO });
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method.startsWith("send") ? { message_id: 500 + calls.length } : true };
  });
  return { bot, calls };
}

let updateId = 1000;
const command = (bot, chat, fromId, text) => bot.handleUpdate({
  update_id: ++updateId,
  message: {
    message_id: updateId, date: 1, chat, from: { id: fromId, is_bot: false, first_name: "A", language_code: "uk" }, text,
    entities: [{ type: "bot_command", offset: 0, length: text.length }]
  }
});
const tap = (bot, chatId, fromId, data) => bot.handleUpdate({
  update_id: ++updateId,
  callback_query: {
    id: String(updateId), chat_instance: "1", data, from: { id: fromId, is_bot: false, first_name: "A" },
    message: { message_id: 9, date: 1, chat: { id: chatId, type: "private" }, text: "?" }
  }
});
const toPeople = calls => calls.filter(call => call.method === "sendMessage" && ["1", "2", "3"].includes(String(call.payload.chat_id)));

test("nothing goes out until the admin confirms, and one confirmation runs once", async () => {
  const { bot, calls } = fakeBot();
  const people = [{ id: "1", lang: "uk", platform: "ios" }, { id: "2", lang: "ru", platform: "android" }, { id: "3", lang: "en", platform: "ios" }];
  const runner = registerStyleBroadcast(bot, {
    recipients: () => people,
    makeLog: () => createDeliveryLog(deliveryLogPath(tempDir, "bot_flow")),
    sleep: async () => {},
    delayMs: 0
  });

  // Not an admin, or not a private chat: no preview, no button.
  await command(bot, { id: 55, type: "private" }, 55, "/broadcast_styles");
  await command(bot, { id: -100, type: "supergroup", title: "Class" }, 77, "/broadcast_styles");
  assert.ok(!calls.some(call => JSON.stringify(call.payload).includes("bcast:go")));

  await command(bot, { id: 77, type: "private" }, 77, "/broadcast_styles");
  const confirm = calls.find(call => JSON.stringify(call.payload).includes("bcast:go"));
  assert.ok(confirm, "the admin is asked to confirm");
  assert.match(confirm.payload.text, /<b>3<\/b> людям/);
  assert.equal(toPeople(calls).length, 0, "the preview sends nothing to people");
  const token = JSON.stringify(confirm.payload.reply_markup).match(/bcast:go:([0-9a-f]{12})/)[1];

  // Someone else cannot use the admin's button.
  await tap(bot, 55, 55, `bcast:go:${token}`);
  assert.equal(toPeople(calls).length, 0);

  await tap(bot, 77, 77, `bcast:go:${token}`);
  await runner.waitForRun();
  assert.equal(toPeople(calls).length, 3);
  const report = calls.filter(call => call.method === "sendMessage" && String(call.payload.chat_id) === "77").pop();
  assert.match(report.payload.text, /Доставлено: 3/);

  // A second tap of the same button (or a retried update) starts nothing.
  await tap(bot, 77, 77, `bcast:go:${token}`);
  await runner.waitForRun();
  assert.equal(toPeople(calls).length, 3);
});

test("cancel sends nothing and the button stops working", async () => {
  const { bot, calls } = fakeBot();
  const runner = registerStyleBroadcast(bot, {
    recipients: () => [{ id: "1", lang: "uk" }],
    makeLog: () => createDeliveryLog(deliveryLogPath(tempDir, "cancel_flow")),
    sleep: async () => {},
    delayMs: 0
  });
  await command(bot, { id: 77, type: "private" }, 77, "/broadcast_styles");
  const token = JSON.stringify(calls).match(/bcast:go:([0-9a-f]{12})/)[1];
  await tap(bot, 77, 77, `bcast:cancel:${token}`);
  await tap(bot, 77, 77, `bcast:go:${token}`);
  await runner.waitForRun();
  assert.equal(toPeople(calls).length, 0);
});

test("starting the bot sends no broadcast", async () => {
  fs.writeFileSync(config.USERS_PATH, JSON.stringify([{ id: "1", lang: "uk", lastSeen: new Date().toISOString() }]));
  const { bot, calls } = fakeBot();
  registerHandlers(bot, { assistant: { isEnabled: () => false } });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(calls.map(call => call.method).filter(method => method !== "setMyCommands"), []);
});

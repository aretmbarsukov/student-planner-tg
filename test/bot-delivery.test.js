"use strict";

// Timetables sent to the bot: delivered once, in the background, never twice.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-delivery-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");

const { Bot } = require("grammy");
const { registerHandlers } = require("../src/bot/handlers");
const { makeTestConfig } = require("../src/bot/ui");
const { tr } = require("../src/i18n");

test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const BOT_INFO = { id: 123, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false };

function createTestBot({ sendDelayMs = 0 } = {}) {
  const calls = [];
  const bot = new Bot("123:TEST", { botInfo: BOT_INFO });
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (method === "sendDocument" && sendDelayMs) await new Promise(resolve => setTimeout(resolve, sendDelayMs));
    return { ok: true, result: method === "sendMessage" || method === "sendDocument" ? { message_id: 1000 + calls.length } : true };
  });
  registerHandlers(bot, { assistant: { isEnabled: () => false } });
  const from = { id: 5, is_bot: false, first_name: "Ira", language_code: "en" };
  const chat = { id: 5, type: "private" };
  const update = (updateId, text) => ({ update_id: updateId, message: { message_id: updateId, date: 1, chat, from, text } });
  return { bot, calls, update };
}

async function waitFor(check) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail("condition was not met in time");
}

const scripts = calls => calls.filter(call => call.method === "sendDocument");
const timetable = JSON.stringify(makeTestConfig("in_lesson"));

test("the same update sent twice by Telegram delivers the script once", async () => {
  const { bot, calls, update } = createTestBot();
  await bot.handleUpdate(update(1, timetable));
  await bot.handleUpdate(update(1, timetable));
  await waitFor(() => scripts(calls).length >= 1);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(scripts(calls).length, 1);
});

test("the webhook answers before a slow upload ends", async () => {
  const { bot, calls, update } = createTestBot({ sendDelayMs: 200 });
  const started = Date.now();
  await bot.handleUpdate(update(10, timetable));
  assert.ok(Date.now() - started < 150, "handleUpdate does not wait for the upload");
  await waitFor(() => calls.some(call => call.method === "deleteMessage"));
});

test("a second timetable while the first is still sending gets a short note", async () => {
  const { bot, calls, update } = createTestBot({ sendDelayMs: 150 });
  await bot.handleUpdate(update(20, timetable));
  await bot.handleUpdate(update(21, timetable));
  const busy = tr("en", "deliveryBusy");
  await waitFor(() => calls.some(call => call.method === "sendMessage" && call.payload.text === busy));
  await waitFor(() => calls.some(call => call.method === "deleteMessage"));
  assert.equal(scripts(calls).length, 1);
});

"use strict";

// The user list (names, usernames) goes only to an admin's private chat. A command
// typed in a group the bot sits in must not post it for everyone there.
process.env.ADMIN_IDS = "77";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-admin-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");
fs.writeFileSync(config.USERS_PATH, "[]\n");

const { Bot } = require("grammy");
const { registerHandlers } = require("../src/bot/handlers");

test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const BOT_INFO = { id: 123, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: true, can_read_all_group_messages: false, supports_inline_queries: false };

async function sendCommand(chat, command, updateId) {
  const calls = [];
  const bot = new Bot("123:TEST", { botInfo: BOT_INFO });
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method.startsWith("send") ? { message_id: 500 + calls.length } : true };
  });
  registerHandlers(bot, { assistant: { isEnabled: () => false } });
  const from = { id: 77, is_bot: false, first_name: "Admin", language_code: "en" };
  await bot.handleUpdate({
    update_id: updateId,
    message: {
      message_id: updateId, date: 1, chat, from, text: command,
      entities: [{ type: "bot_command", offset: 0, length: command.length }]
    }
  });
  return calls;
}

const documents = calls => calls.filter(call => call.method === "sendDocument");

test("an admin gets the user export in a private chat", async () => {
  const calls = await sendCommand({ id: 77, type: "private" }, "/export_users", 1);
  assert.equal(documents(calls).length, 1);
});

test("the same command in a group sends no user list", async () => {
  for (const [index, command] of ["/export_users", "/export_csv", "/export_excel", "/admin"].entries()) {
    const calls = await sendCommand({ id: -100500, type: "supergroup", title: "Class" }, command, 10 + index);
    assert.equal(documents(calls).length, 0, command);
    const texts = calls.filter(call => call.method === "sendMessage" || call.method === "editMessageText")
      .map(call => String(call.payload.text));
    assert.ok(texts.every(text => !/users|користувач/i.test(text) || /denied|доступ/i.test(text)), command);
  }
});

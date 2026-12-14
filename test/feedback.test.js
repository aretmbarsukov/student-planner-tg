"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

// Point the store at a temporary folder and set the owner before any module
// reads the configuration.
const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-feedback-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");
config.OWNER_ID = "777";
config.ADMIN_IDS.add("777");

const { Bot } = require("grammy");
const users = require("../src/data/users");
const { registerHandlers } = require("../src/bot/handlers");
const { mainKeyboard, greetingHtml } = require("../src/bot/ui");
const { createFeedbackAsker } = require("../src/services/feedback");

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOON = Date.parse("2026-12-14T11:00:00Z");
const iso = timeMs => new Date(timeMs).toISOString();

test.beforeEach(() => {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
});
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

function person(id, overrides = {}) {
  return {
    id: String(id), username: `user${id}`, firstName: "Name", lastName: "", lang: "ru", platform: "ios",
    firstSeen: iso(NOON), lastSeen: iso(NOON), configsGenerated: 0, visits: 1, ...overrides
  };
}

function telegramError(code) {
  return Object.assign(new Error("Telegram error"), { error_code: code, description: "Telegram error" });
}

function setup({ nowMs = NOON, ready = true, saved = true, error = null } = {}) {
  const state = { now: nowMs, ready, saved, error, sent: [], markedWhenSent: [], pings: 0 };
  const asker = createFeedbackAsker({
    api: {
      sendMessage: async (chatId, text, options) => {
        state.markedWhenSent.push(Boolean(users.readUsers().find(user => user.id === String(chatId)).feedbackAskedAt));
        if (state.error) throw state.error;
        state.sent.push({ chatId: String(chatId), text, options });
      }
    },
    ownerId: "777",
    isReady: () => state.ready,
    save: async () => state.saved,
    keepAwake: async () => { state.pings += 1; },
    now: () => state.now,
    pauseMs: 0,
    logger: { log() {}, warn() {}, error() {} }
  });
  return { state, asker };
}

test("a person without a file is asked one hour after the first start, once", async () => {
  users.writeUsers([person(1)]);
  const { state, asker } = setup({ nowMs: NOON + 59 * MINUTE });
  await asker.check();
  assert.equal(state.sent.length, 0);

  state.now = NOON + HOUR;
  await asker.check();
  state.now = NOON + 5 * HOUR;
  await asker.check();
  assert.equal(state.sent.length, 1);
  assert.match(state.sent[0].text, /Что не так и что доработать/);
});

test("a person who received a file is asked five minutes later", async () => {
  users.writeUsers([person(1, { fileSentAt: iso(NOON + 58 * MINUTE) })]);
  const { state, asker } = setup({ nowMs: NOON + 62 * MINUTE });
  await asker.check();
  assert.equal(state.sent.length, 0, "the hour has passed, but the file is too fresh");

  state.now = NOON + 63 * MINUTE;
  await asker.check();
  assert.equal(state.sent.length, 1);
});

test("delivering a file remembers the time of the first one", () => {
  users.writeUsers([person(1)]);
  users.incrementGeneratedCount(1, NOON);
  users.incrementGeneratedCount(1, NOON + HOUR);
  assert.equal(users.readUsers()[0].fileSentAt, iso(NOON));
  assert.equal(users.readUsers()[0].configsGenerated, 2);
});

test("the owner is never asked", async () => {
  users.writeUsers([person(777)]);
  const { state, asker } = setup({ nowMs: NOON + 2 * HOUR });
  await asker.check();
  assert.equal(state.sent.length, 0);
});

test("nobody is asked at night, except right after receiving a file", async () => {
  const night = Date.parse("2026-12-14T22:30:00Z");
  users.writeUsers([
    person(1, { firstSeen: iso(night - 2 * HOUR) }),
    person(2, { firstSeen: iso(night - 2 * HOUR), fileSentAt: iso(night - 6 * MINUTE) })
  ]);
  const { state, asker } = setup({ nowMs: night });
  await asker.check();
  assert.deepEqual(state.sent.map(message => message.chatId), ["2"]);

  state.now = Date.parse("2026-12-15T09:00:00Z");
  await asker.check();
  assert.deepEqual(state.sent.map(message => message.chatId), ["2", "1"]);
});

test("people are marked as asked before the message goes out", async () => {
  users.writeUsers([person(1)]);
  const { state, asker } = setup({ nowMs: NOON + HOUR });
  await asker.check();
  assert.deepEqual(state.markedWhenSent, [true]);
});

test("nobody is asked when the mark cannot be saved, and they are asked later", async () => {
  users.writeUsers([person(1)]);
  const { state, asker } = setup({ nowMs: NOON + HOUR, saved: false });
  await asker.check();
  assert.equal(state.sent.length, 0);

  state.saved = true;
  await asker.check();
  assert.equal(state.sent.length, 1);
});

test("nobody is asked until the saved list is loaded", async () => {
  users.writeUsers([person(1)]);
  const { state, asker } = setup({ nowMs: NOON + HOUR, ready: false });
  await asker.check();
  assert.equal(state.sent.length, 0);
});

test("a person who blocked the bot is not tried again", async () => {
  users.writeUsers([person(1)]);
  const { state, asker } = setup({ nowMs: NOON + HOUR, error: telegramError(403) });
  await asker.check();
  await asker.check();
  assert.equal(state.markedWhenSent.length, 1);
});

test("a temporary Telegram refusal is retried a limited number of times", async () => {
  users.writeUsers([person(1)]);
  const { state, asker } = setup({ nowMs: NOON + HOUR, error: telegramError(500) });
  for (let i = 0; i < 10; i++) await asker.check();
  assert.equal(state.markedWhenSent.length, 3);
});

test("the server is kept awake only while someone is waiting for the question", async () => {
  users.writeUsers([person(1)]);
  const { state, asker } = setup({ nowMs: NOON + MINUTE });
  await asker.check();
  await asker.check();
  assert.equal(state.pings, 1, "not on every check");
  state.now += 10 * MINUTE;
  await asker.check();
  assert.equal(state.pings, 2);

  state.now = NOON + HOUR;
  await asker.check();
  state.now = NOON + 2 * HOUR;
  await asker.check();
  assert.equal(state.pings, 2);
});

test("the asked mark survives a restart and a merge with an older copy", () => {
  const asked = person(1, { feedbackAskedAt: iso(NOON + HOUR), fileSentAt: iso(NOON), feedbackPending: { kind: "reply", at: iso(NOON + HOUR) } });
  users.restoreUsers([asked]);
  assert.deepEqual(users.readUsers()[0], asked);

  users.restoreUsers([person(1, { lastSeen: iso(NOON + 3 * HOUR) })]);
  assert.equal(users.readUsers()[0].feedbackAskedAt, iso(NOON + HOUR));
  assert.equal(users.readUsers()[0].fileSentAt, iso(NOON));
});

// --- Conversation with the bot ---------------------------------------------

async function createTestBot({ failOwner = false } = {}) {
  const calls = [];
  const bot = new Bot("123:TEST", {
    botInfo: { id: 123, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false }
  });
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    if (failOwner && method === "sendMessage" && String(payload.chat_id) === "777") {
      return { ok: false, error_code: 403, description: "Forbidden" };
    }
    return { ok: true, result: method === "sendMessage" ? { message_id: calls.length } : true };
  });
  // Text that is not feedback goes to the assistant and gets its "hello" reply.
  const assistant = { isEnabled: () => true, ask: async () => ({ type: "hello", text: "", wish: "" }) };
  registerHandlers(bot, { assistant });
  let updateId = 0;
  const from = { id: 1, is_bot: false, first_name: "<b>Оля</b>", username: "olia", language_code: "ru" };
  const chat = { id: 1, type: "private" };
  const message = content => bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 1, chat, from, ...content } });
  return {
    calls,
    text: text => message({ text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.length }] } : {}) }),
    message,
    tap: data => bot.handleUpdate({ update_id: ++updateId, callback_query: { id: String(updateId), from, chat_instance: "1", data, message: { message_id: 50, date: 1, chat, text: "?" } } }),
    toOwner: () => calls.filter(call => call.method === "sendMessage" && String(call.payload.chat_id) === "777").map(call => call.payload.text),
    toUser: () => calls.filter(call => /sendMessage|editMessageText/.test(call.method) && String(call.payload.chat_id) === "1").map(call => call.payload.text)
  };
}

// Questions are answered in the background, after the update has been handled.
async function waitForReply(bot, pattern) {
  for (let i = 0; i < 400; i++) {
    if (pattern.test(bot.toUser().at(-1) || "")) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail(`no reply like ${pattern}`);
}

test("a problem report goes to the owner with the name and platform, safely escaped", async () => {
  const bot = await createTestBot();
  await bot.tap("fb:bad");
  await bot.text("не понял, куда <вставлять> код");

  assert.equal(bot.toOwner().length, 1);
  const [text] = bot.toOwner();
  assert.match(text, /Щось не так/);
  assert.match(text, /&lt;b&gt;Оля&lt;\/b&gt;/);
  assert.match(text, /@olia/);
  assert.match(text, /ios/);
  assert.match(text, /не понял, куда &lt;вставлять&gt; код/);
  assert.match(bot.toUser().at(-1), /Спасибо/);
});

test("only one message becomes feedback", async () => {
  const bot = await createTestBot();
  await bot.tap("fb:idea");
  await bot.text("темная тема");
  await bot.text("привет");
  await waitForReply(bot, /Я тут/);
  assert.equal(bot.toOwner().length, 1);
});

test("answering the question with plain text works without pressing a button", async () => {
  const bot = await createTestBot();
  const now = Date.now();
  users.writeUsers([person(1, { firstSeen: iso(now - HOUR), feedbackAskedAt: iso(now), feedbackPending: { kind: "reply", at: iso(now) } })]);
  await bot.text("всё супер");
  assert.equal(bot.toOwner().length, 1);
});

test("an answer that comes more than a day later is treated as a usual message", async () => {
  const bot = await createTestBot();
  const old = Date.now() - 25 * HOUR;
  users.writeUsers([person(1, { feedbackAskedAt: iso(old), feedbackPending: { kind: "reply", at: iso(old) } })]);
  await bot.text("привет");
  await waitForReply(bot, /Я тут/);
  assert.equal(bot.toOwner().length, 0);
});

test("pressing thumbs up thanks the person and tells the owner", async () => {
  const bot = await createTestBot();
  await bot.tap("fb:ok");
  assert.match(bot.toOwner()[0], /Все ок/);
  assert.match(bot.toUser().at(-1), /Спасибо/);
});

test("a schedule sent instead of feedback is still treated as a schedule", async () => {
  const bot = await createTestBot();
  await bot.tap("fb:write");
  await bot.text("{ broken");
  assert.equal(bot.toOwner().length, 0);
  assert.match(bot.toUser().at(-1), /JSON/);
});

test("going back to the menu cancels writing to the author", async () => {
  const bot = await createTestBot();
  await bot.tap("fb:write");
  await bot.tap("menu:ru");
  await bot.text("привет");
  await waitForReply(bot, /Я тут/);
  assert.equal(bot.toOwner().length, 0);
});

test("a photo instead of text gets a hint and keeps waiting", async () => {
  const bot = await createTestBot();
  await bot.tap("fb:bad");
  await bot.message({ photo: [{ file_id: "p", file_unique_id: "p", width: 1, height: 1 }] });
  assert.match(bot.toUser().at(-1), /текст/i);
  await bot.text("вот так");
  assert.equal(bot.toOwner().length, 1);
});

test("a failed delivery is reported honestly and can be repeated", async () => {
  const bot = await createTestBot({ failOwner: true });
  await bot.tap("fb:bad");
  await bot.text("не работает");
  assert.match(bot.toUser().at(-1), /Не удалось/);
  assert.ok(users.readUsers()[0].feedbackPending, "the next message is still feedback");
});

test("one person cannot flood the owner", async () => {
  const bot = await createTestBot();
  for (let i = 0; i < 8; i++) {
    await bot.tap("fb:write");
    await bot.text(`спам ${i}`);
  }
  assert.equal(bot.toOwner().length, 5);
  assert.match(bot.toUser().at(-1), /позже/);
});

test("the menu offers to write to the author and the greeting mentions Android", () => {
  const buttons = mainKeyboard("ru").inline_keyboard.flat().map(button => button.callback_data);
  assert.ok(buttons.includes("fb:write"));
  for (const lang of ["uk", "ru", "en"]) assert.match(greetingHtml(lang, null), /iPhone.*Android/);
});

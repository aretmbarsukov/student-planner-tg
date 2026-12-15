"use strict";

// Conversation with the bot: what reaches the AI, the person and the owner.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-assistant-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");
config.OWNER_ID = "777";
config.WEBAPP_URL = "https://planner.test";
config.ADMIN_IDS.add("777");
config.ADMIN_IDS.add("42");

const { Bot } = require("grammy");
const users = require("../src/data/users");
const inbox = require("../src/data/inbox");
const { trackRestore } = require("../src/data/restore");
const { tr } = require("../src/i18n");
const { registerHandlers } = require("../src/bot/handlers");
const { createQuestionDesk } = require("../src/bot/assistant");
const { mainKeyboard } = require("../src/bot/ui");
const { STRINGS } = require("../src/i18n");
const { KNOWLEDGE_VERSION } = require("../src/assistant/knowledge");

test.beforeEach(() => {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
});
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const ANSWER = { type: "answer", text: "Відкрий <APK> & встанови.", wish: "" };

async function waitFor(check) {
  for (let i = 0; i < 400; i++) {
    const value = check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  return assert.fail("condition was not met in time");
}

function createTestBot(result = ANSWER, { enabled = true, waitMs = 0 } = {}) {
  const calls = [];
  const asked = [];
  const bot = new Bot("123:TEST", {
    botInfo: { id: 123, is_bot: true, first_name: "Bot", username: "test_bot", can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false }
  });
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload });
    return { ok: true, result: method === "sendMessage" ? { message_id: 1000 + calls.length } : true };
  });
  const assistant = {
    isEnabled: () => enabled,
    ask: async (request, { onWait }) => {
      asked.push(request);
      if (waitMs) onWait(waitMs);
      return typeof result === "function" ? result(request) : result;
    }
  };
  registerHandlers(bot, { assistant });
  let updateId = 0;
  const from = { id: 1, is_bot: false, first_name: "Оля", username: "olia", language_code: "uk" };
  const chat = { id: 1, type: "private" };
  const message = (content, extra = {}) => bot.handleUpdate({ update_id: ++updateId, message: { message_id: updateId, date: 1, chat, from, ...content, ...extra } });
  const toUser = () => calls.filter(call => call.method === "sendMessage" && String(call.payload.chat_id) === "1").map(call => call.payload);
  const toOwner = () => calls.filter(call => call.method === "sendMessage" && String(call.payload.chat_id) === "777").map(call => call.payload);
  return {
    calls, asked, message, toUser, toOwner,
    text: (text, extra) => message({ text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.length }] } : {}) }, extra),
    // Sends a text and waits for the reply, which is produced in the background.
    async say(text) {
      const before = toUser().length;
      await this.text(text);
      await waitFor(() => toUser().length > before);
      return toUser().at(-1);
    },
    tap: data => bot.handleUpdate({ update_id: ++updateId, callback_query: { id: String(updateId), from, chat_instance: "1", data, message: { message_id: 50, date: 1, chat, text: "?" } } }),
    popups: () => calls.filter(call => call.method === "answerCallbackQuery").map(call => call.payload.text)
  };
}

const buttons = payload => (payload.reply_markup?.inline_keyboard || []).flat();

test("a plain question is answered by the AI with a warning and a 'did not help' button", async () => {
  const bot = createTestBot();
  const reply = await bot.say("Як встановити на Android?");
  assert.ok(reply.text.startsWith(ANSWER.text), "the text is sent as is, not as HTML");
  assert.equal(reply.parse_mode, undefined);
  assert.match(reply.text, /Відповідає ШІ, може помилятися/);
  assert.ok(buttons(reply).some(button => button.callback_data === "ai:bad:1"));
  assert.equal(bot.toOwner().length, 0, "answered questions wait in the Mini App");

  const [record] = inbox.listRecords();
  assert.equal(record.id, "1-1");
  assert.deepEqual([record.kind, record.question, record.answer, record.answeredBy, record.open, record.name, record.username],
    ["question", "Як встановити на Android?", ANSWER.text, "ai", false, "Оля", "olia"]);
});

test("the AI gets no name, username or Telegram ID", async () => {
  const bot = createTestBot();
  await bot.say("Як встановити?");
  assert.deepEqual(Object.keys(bot.asked[0]).sort(), ["answers", "history", "lang", "platform", "question", "wishes"]);
  assert.doesNotMatch(JSON.stringify(bot.asked[0]), /Оля|olia/);
});

test("the last two exchanges are remembered for follow-up questions", async () => {
  const bot = createTestBot();
  for (const text of ["перше", "друге", "третє"]) await bot.say(text);
  await bot.say("четверте");
  assert.deepEqual(bot.asked[3].history.map(item => item.question), ["друге", "третє"]);
});

test("a slow AI does not hold the Telegram update", async () => {
  let release;
  const bot = createTestBot(() => new Promise(resolve => { release = () => resolve(ANSWER); }));
  await bot.text("Як встановити?");
  assert.equal(bot.toUser().length, 0);
  await waitFor(() => release);
  release();
  await waitFor(() => bot.toUser().length === 1);
  assert.ok(bot.calls.some(call => call.method === "sendChatAction" && call.payload.action === "typing"));
});

test("a person who has to wait for the AI is told how long", async () => {
  const bot = createTestBot(ANSWER, { waitMs: 46000 });
  await bot.text("Як встановити?");
  await waitFor(() => bot.toUser().length === 2);
  assert.match(bot.toUser()[0].text, /відповім.* 46 с/i);
  assert.ok(bot.toUser()[1].text.startsWith(ANSWER.text));
});

test("a repeated Telegram update is answered once", async () => {
  const bot = createTestBot();
  await bot.text("Як встановити?", { message_id: 5 });
  await bot.text("Як встановити?", { message_id: 5 });
  await waitFor(() => bot.toUser().length === 1);
  await bot.text("Як встановити?", { message_id: 5 });
  await bot.say("інше");
  assert.equal(bot.asked.length, 2);
  assert.equal(bot.toUser().length, 2);
});

test("a missing feature is named missing and saved as a wish", async () => {
  const bot = createTestBot({ type: "not_available", text: "Нагадувань немає.", wish: "Нагадування" });
  const reply = await bot.say("Чи є нагадування?");
  assert.match(reply.text, /Нагадувань немає\.[\s\S]*Записав це як побажання/);
  await waitFor(() => bot.toOwner().length === 1);
  assert.match(bot.toOwner()[0].text, /Побажання/);
  assert.match(bot.toOwner()[0].text, /Чи є нагадування\?/);
  const [record] = inbox.listRecords();
  assert.deepEqual([record.kind, record.wish, record.open], ["wish", "Нагадування", true]);

  await bot.say("ще");
  assert.deepEqual(bot.asked[1].wishes, ["Нагадування"]);
});

test("an unknown answer is admitted, saved as open and goes to the owner at once", async () => {
  for (const type of ["unknown", "unavailable"]) {
    inbox.deleteRecords(inbox.listRecords().map(record => record.id));
    const bot = createTestBot({ type, text: "", wish: "" }, { enabled: type === "unknown" });
    const reply = await bot.say("<b>Складне</b> питання");
    assert.match(reply.text, /Не знаю напевно, тому передав питання автору/);
    assert.doesNotMatch(reply.text, /Відповідає ШІ/);
    await waitFor(() => bot.toOwner().length === 1);
    assert.match(bot.toOwner()[0].text, /Питання без відповіді[\s\S]*&lt;b&gt;Складне/);
    assert.equal(buttons(bot.toOwner()[0])[0].web_app.url, "https://planner.test/inbox.html");
    fs.rmSync(path.join(tempDir, "inbox.json"), { force: true });
  }
});

test("a problem goes to the owner, a question off the topic does not", async () => {
  const broken = createTestBot({ type: "problem", text: "Перевір розмір.", wish: "" });
  assert.match((await broken.say("віджет порожній")).text, /Перевір розмір\.[\s\S]*повідомив автора/);
  await waitFor(() => broken.toOwner().length === 1);
  assert.equal(inbox.listRecords()[0].kind, "problem");

  fs.rmSync(path.join(tempDir, "inbox.json"), { force: true });
  const other = createTestBot({ type: "off_topic", text: "", wish: "" });
  assert.match((await other.say("розв'яжи рівняння")).text, /тільки з розкладом/);
  assert.equal(other.toOwner().length, 0);
  assert.deepEqual([inbox.listRecords()[0].answeredBy, inbox.listRecords()[0].open], ["bot", false]);
});

test("'did not help' passes the question and the answer to the owner once", async () => {
  const bot = createTestBot();
  await bot.say("Як встановити?");
  await bot.tap("ai:bad:1");
  await bot.tap("ai:bad:1");
  await waitFor(() => bot.toOwner().length >= 1);
  assert.equal(bot.toOwner().length, 1);
  assert.match(bot.toOwner()[0].text, /не допомогла[\s\S]*Як встановити\?[\s\S]*Відкрий &lt;APK&gt;/);
  assert.match(bot.popups()[0], /Передав автору/);
  const [record] = inbox.listRecords();
  assert.deepEqual([record.unhelpful, record.open], [true, true]);

  await bot.tap("ai:bad:999");
  assert.equal(bot.toOwner().length, 1);
});

test("'did not help' that wakes a sleeping server waits for the saved questions", async () => {
  const first = createTestBot();
  await first.say("Як встановити?");
  const copy = inbox.readInbox();
  fs.rmSync(path.join(tempDir, "inbox.json"), { force: true });

  let ready = false;
  trackRestore(new Promise(resolve => setTimeout(() => {
    inbox.restoreInbox(copy);
    ready = true;
    resolve("restored");
  }, 50)), () => ready);
  const second = createTestBot();
  await second.tap("ai:bad:1");
  trackRestore(null);
  assert.match(second.popups()[0], /Передав автору/);
  assert.equal(inbox.listRecords()[0].unhelpful, true);
});

test("photos, voice messages, videos and stickers never reach the AI", async () => {
  const bot = createTestBot();
  const file = { file_id: "f", file_unique_id: "f", duration: 1, width: 1, height: 1 };
  await bot.message({ photo: [file], caption: "Що тут?" });
  assert.match(bot.toUser().at(-1).text, /лише текст[\s\S]*Фото \+ AI-промпт/);
  assert.ok(buttons(bot.toUser().at(-1)).some(button => button.callback_data === "prompt:uk"));
  for (const content of [{ voice: file }, { video: file }, { video_note: { ...file, length: 1 } }, { audio: file }, { sticker: { ...file, type: "regular" } }]) {
    await bot.message(content);
    assert.match(bot.toUser().at(-1).text, /лише текст/, Object.keys(content)[0]);
  }
  assert.equal(bot.asked.length, 0);
  assert.deepEqual(inbox.listRecords(), []);
});

test("an album gets one hint, not one for every photo", async () => {
  const bot = createTestBot();
  const photo = [{ file_id: "p", file_unique_id: "p", width: 1, height: 1 }];
  for (let i = 0; i < 4; i++) await bot.message({ photo, media_group_id: "album" });
  assert.equal(bot.toUser().length, 1);
});

test("service messages such as a pinned message are ignored", async () => {
  const bot = createTestBot();
  await bot.message({ pinned_message: { message_id: 3, date: 1, chat: { id: 1, type: "private" } } });
  assert.equal(bot.toUser().length, 0);
});

test("a schedule and commands are handled without the AI", async () => {
  const bot = createTestBot();
  await bot.text("{ broken");
  assert.match(bot.toUser().at(-1).text, /JSON/);
  await bot.text("/start");
  await bot.text("/unknown");
  assert.equal(bot.asked.length, 0);
});

test("a message in a group is not sent to the AI", async () => {
  const bot = createTestBot();
  await bot.text("Як встановити?", { chat: { id: -5, type: "group", title: "Клас" } });
  assert.equal(bot.asked.length, 0);
  assert.deepEqual(inbox.listRecords(), []);
});

test("a very long question is refused without the AI", async () => {
  const bot = createTestBot();
  await bot.text("я".repeat(1001));
  assert.match((await waitFor(() => bot.toUser().at(-1))).text, /1000 символів/);
  assert.equal(bot.asked.length, 0);
});

test("one person cannot spend the quota or flood the owner", async () => {
  const bot = createTestBot({ type: "unknown", text: "", wish: "" });
  for (let i = 0; i < 12; i++) await bot.say(`питання ${i}`);
  assert.equal(bot.asked.length, 10);
  assert.match(bot.toUser().at(-1).text, /Забагато питань/);
  assert.equal(bot.toOwner().length, 5);
  assert.equal(inbox.listRecords().length, 10, "the rest waits in the Mini App");
});

const askedUser = () => users.writeUsers([{
  id: "1", username: "olia", firstName: "Оля", lastName: "", lang: "uk", platform: "ios",
  firstSeen: new Date().toISOString(), lastSeen: new Date().toISOString(), configsGenerated: 0, visits: 1,
  feedbackAskedAt: new Date().toISOString(), feedbackPending: { kind: "reply", at: new Date().toISOString() }
}]);

test("an answer to the feedback question goes to the owner and, if it is a question, is answered too", async () => {
  askedUser();
  const bot = createTestBot(ANSWER, { waitMs: 46000 });
  await bot.text("Все добре, а як додати завдання?");
  await waitFor(() => bot.toUser().length === 2);
  assert.equal(bot.toUser()[0].text, STRINGS.uk.feedbackThanks, "thanked at once, without waiting for the AI");
  assert.ok(bot.toUser()[1].text.startsWith(ANSWER.text));
  assert.equal(bot.toOwner().length, 1);
  assert.match(bot.toOwner()[0].text, /Відповідь на питання/);
  assert.equal(inbox.listRecords().length, 1);
});

test("feedback without a question is thanked once and the owner hears about it once", async () => {
  for (const type of ["hello", "wish", "unknown", "unavailable"]) {
    for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
    askedUser();
    const bot = createTestBot({ type, text: "", wish: "Темна тема" });
    await bot.text("додай темну тему");
    await waitFor(() => inbox.listRecords().length === 1);
    assert.deepEqual(bot.toUser().map(message => message.text), [STRINGS.uk.feedbackThanks], type);
    assert.equal(bot.toOwner().length, 1);
  }
});

test("messages written through the buttons are kept in the inbox without the AI", async () => {
  const bot = createTestBot();
  for (const [button, text] of [["idea", "темна тема"], ["bad", "не працює"], ["write", "привіт"]]) {
    await bot.tap(`fb:${button}`);
    await bot.text(text);
  }
  assert.equal(bot.asked.length, 0);
  assert.equal(bot.toOwner().length, 3);
  assert.deepEqual(inbox.listRecords().map(record => [record.kind, record.question, record.wish, record.open]).sort(), [
    ["problem", "не працює", "", true],
    ["question", "привіт", "", true],
    ["wish", "темна тема", "", true]
  ]);
});

test("words written to the author are never shown to the AI in other people's questions", async () => {
  const bot = createTestBot();
  await bot.tap("fb:idea");
  await bot.text("я Оля з 9-Б, додай темну тему");
  await bot.say("Як встановити?");
  assert.deepEqual(bot.asked[0].wishes, []);
});

// Questions asked while the AI was off, answered later without a new message.
function laterDesk(result, { sendMessage } = {}) {
  const sent = [];
  const asked = [];
  const desk = createQuestionDesk({
    assistant: { isEnabled: () => true, ask: async request => { asked.push(request); return result; } }
  });
  const api = {
    sendMessage: async (chatId, text, options) => {
      if (sendMessage) await sendMessage();
      sent.push({ chatId: String(chatId), text, options });
    }
  };
  return { sent, asked, run: () => desk.answerMissed(api) };
}

test("a question that the AI missed is answered later, once and to the same message", async () => {
  await createTestBot(ANSWER, { enabled: false }).say("Як встановити?");
  assert.equal(inbox.listRecords()[0].answeredBy, "bot");

  const later = laterDesk(ANSWER);
  assert.equal(await later.run(), true);
  assert.equal(await later.run(), true);
  assert.deepEqual(later.asked.map(request => [request.question, request.lang]), [["Як встановити?", "uk"]]);
  assert.equal(later.sent.length, 1);
  const [{ chatId, text, options }] = later.sent;
  assert.equal(chatId, "1");
  assert.ok(text.startsWith(ANSWER.text));
  assert.match(text, /Відповідає ШІ/);
  assert.deepEqual(options.reply_parameters, { message_id: 1, allow_sending_without_reply: true });
  assert.equal(options.disable_notification, true);
  assert.ok(buttons(options).some(button => button.callback_data === "ai:bad:1"));
  const [record] = inbox.listRecords();
  assert.deepEqual([record.answer, record.answeredBy, record.open], [ANSWER.text, "ai", false]);
});

test("messages for the author and questions the owner has handled are not given to the AI", async () => {
  const bot = createTestBot(ANSWER, { enabled: false });
  await bot.tap("fb:write");
  await bot.text("особисте повідомлення автору");
  await bot.say("вже закрите");
  inbox.updateRecords([inbox.listRecords().find(record => record.question === "вже закрите").id], record => { record.open = false; });
  const later = laterDesk(ANSWER);
  await later.run();
  assert.deepEqual([later.asked, later.sent], [[], []]);
});

test("a missed question without an answer stays with the owner and bothers nobody", async () => {
  await createTestBot(ANSWER, { enabled: false }).say("Складне питання");
  const unavailable = laterDesk({ type: "unavailable", text: "", wish: "" });
  assert.equal(await unavailable.run(), false, "to be tried again");

  const unknown = laterDesk({ type: "unknown", text: "", wish: "" });
  assert.equal(await unknown.run(), true);
  await unknown.run();
  assert.equal(unknown.asked.length, 1, "asked once, not after every restart");
  assert.equal(unknown.sent.length, 0);
  assert.equal(inbox.listRecords()[0].open, true);
});

test("a missed greeting is closed without a message", async () => {
  await createTestBot(ANSWER, { enabled: false }).say("привіт");
  const later = laterDesk({ type: "hello", text: "", wish: "" });
  await later.run();
  assert.equal(later.sent.length, 0);
  assert.equal(inbox.listRecords()[0].open, false);
});

test("a late answer that cannot be delivered returns to the owner and is not repeated", async () => {
  await createTestBot(ANSWER, { enabled: false }).say("Як встановити?");
  const later = laterDesk(ANSWER, { sendMessage: async () => { throw Object.assign(new Error("Forbidden"), { error_code: 403 }); } });
  await later.run();
  await later.run();
  assert.equal(later.asked.length, 1);
  assert.equal(inbox.listRecords()[0].open, true);
});

const UNKNOWN = { type: "unknown", text: "", wish: "" };
const DAY = 24 * 60 * 60 * 1000;
const setRecord = (question, change) => inbox.updateRecords([inbox.listRecords().find(record => record.question === question).id], change);

test("a question the AI could not answer is asked again once the answers change", async () => {
  await createTestBot(UNKNOWN).say("Як змінити шрифт віджета?");
  assert.equal(inbox.listRecords()[0].triedWith, KNOWLEDGE_VERSION);
  const same = laterDesk(ANSWER);
  await same.run();
  assert.equal(same.asked.length, 0, "the same answers know nothing new");

  setRecord("Як змінити шрифт віджета?", record => { record.triedWith = "0123456789ab"; });
  const later = laterDesk(ANSWER);
  assert.equal(await later.run(), true);
  await later.run();
  assert.deepEqual(later.asked.map(request => request.question), ["Як змінити шрифт віджета?"]);
  assert.equal(later.sent.length, 1);
  assert.deepEqual(later.sent[0].options.reply_parameters, { message_id: 1, allow_sending_without_reply: true });
  const [record] = inbox.listRecords();
  assert.deepEqual([record.answeredBy, record.open, record.triedWith], ["ai", false, KNOWLEDGE_VERSION]);
});

test("a question that is still unknown after the change waits for the owner without a message", async () => {
  await createTestBot(UNKNOWN).say("Як змінити шрифт віджета?");
  setRecord("Як змінити шрифт віджета?", record => { record.triedWith = ""; });
  const later = laterDesk(UNKNOWN);
  await later.run();
  await later.run();
  assert.equal(later.asked.length, 1);
  assert.equal(later.sent.length, 0);
  assert.deepEqual([inbox.listRecords()[0].open, inbox.listRecords()[0].triedWith], [true, KNOWLEDGE_VERSION]);
});

test("questions the owner answered, old ones and unhelpful answers are not asked again", async () => {
  const bot = createTestBot(request => (request.question === "відповідь не допомогла" ? ANSWER : UNKNOWN));
  for (const question of ["з відповіддю автора", "давнє питання", "свіже питання", "відповідь не допомогла"]) await bot.say(question);
  setRecord("з відповіддю автора", record => { record.reply = "Ось як."; });
  setRecord("давнє питання", record => { record.at = new Date(Date.now() - 8 * DAY).toISOString(); });
  setRecord("відповідь не допомогла", record => Object.assign(record, { unhelpful: true, open: true }));
  for (const record of inbox.listRecords()) inbox.updateRecords([record.id], item => { item.triedWith = ""; });

  const later = laterDesk(ANSWER);
  await later.run();
  assert.deepEqual(later.asked.map(request => request.question), ["свіже питання"]);
});

test("no more than 30 questions are asked again at one start", async () => {
  for (let i = 1; i <= 35; i++) {
    inbox.addRecord({ id: `5-${i}`, lang: "uk", kind: "question", question: `питання ${i}`, answer: "Передав автору.", answeredBy: "bot", open: true });
  }
  const later = laterDesk(UNKNOWN);
  assert.equal(await later.run(), true);
  assert.equal(later.asked.length, 30);
  await later.run();
  assert.equal(later.asked.length, 35, "the rest is asked at the next start");
});

test("the menu after an answer opens as a new message, so the answer stays readable", async () => {
  const bot = createTestBot();
  const reply = await bot.say("Як встановити?");
  const menu = buttons(reply).find(button => /^ai:menu/.test(button.callback_data));
  await bot.tap(menu.callback_data);
  assert.ok(!bot.calls.some(call => call.method === "editMessageText"));
  assert.match(bot.toUser().at(-1).text, /Обери дію/);
});

test("only the owner sees the inbox button", () => {
  const hasInbox = id => mainKeyboard("uk", { from: { id } }).inline_keyboard.flat()
    .some(button => button.web_app?.url === "https://planner.test/inbox.html");
  assert.equal(hasInbox(777), true);
  assert.equal(hasInbox(42), false);
  assert.equal(hasInbox(1), false);
});

test("help honestly says who answers and how long questions are stored", async () => {
  const on = createTestBot();
  await on.text("/help");
  assert.match(on.toUser().at(-1).text, /ШІ[\s\S]*Groq[\s\S]*Pollinations[\s\S]*90 днів[\s\S]*16 років/);
  for (const lang of config.LANGS) assert.match(tr(lang, "helpAi"), /Groq[\s\S]*Pollinations/, lang);
  const off = createTestBot(ANSWER, { enabled: false });
  await off.text("/help");
  assert.doesNotMatch(off.toUser().at(-1).text, /Pollinations|Groq/);
  assert.match(off.toUser().at(-1).text, /автор[\s\S]*90 днів/);
});

test("every assistant text exists in all three languages", () => {
  const keys = Object.keys(STRINGS.uk).filter(key => /^(ai|help|ownerReply)/.test(key));
  assert.ok(keys.length > 10);
  for (const lang of ["ru", "en"]) for (const key of keys) assert.ok(STRINGS[lang][key], `${lang}.${key}`);
});

test("the menu and prompt buttons work in every language", async () => {
  for (const lang of config.LANGS) {
    const bot = createTestBot();
    for (const data of [`menu:${lang}`, `ai:menu:${lang}`, `prompt:${lang}`]) {
      const before = bot.calls.length;
      await bot.tap(data);
      assert.ok(bot.calls.slice(before).some(call => call.method === "answerCallbackQuery"), `${data} is handled`);
    }
  }
});

test("the AI gets the owner's answers and the inbox shows which model answered", async () => {
  const aiAnswers = require("../src/data/answers");
  aiAnswers.addAnswer({ topic: "Honor", text: "Дозволь автозапуск." });
  const bot = createTestBot({ ...ANSWER, model: "Groq · gpt-oss-120b" });
  await bot.say("Віджет на Honor спить");
  assert.deepEqual(bot.asked[0].answers.map(item => item.topic), ["Honor"]);
  assert.equal(inbox.listRecords()[0].model, "Groq · gpt-oss-120b");
});

// Telegram cuts a pasted text longer than 4096 characters into several messages.
test("a long schedule that Telegram cut into two messages still becomes a widget", async () => {
  const names = ["Українська мова", "Українська література", "Зарубіжна література", "Англійська мова", "Алгебра",
    "Геометрія", "Історія України", "Всесвітня історія", "Біологія", "Хімія", "Фізика", "Географія", "Інформатика",
    "Фізична культура", "Мистецтво", "Основи здоров'я", "Правознавство"];
  const schedule = JSON.stringify({
    profile: { group: "10-А", institution: "Ліцей №1" },
    schedule: {
      slots: Array.from({ length: 8 }, (_, index) => ({ start: `${String(8 + index).padStart(2, "0")}:30`, end: `${String(9 + index).padStart(2, "0")}:15` })),
      subjects: names.map((name, index) => ({ name, teacher: "Коваленко Олена Петрівна", room: String(200 + index), color: "#38BDF8" })),
      timetable: Object.fromEntries([1, 2, 3, 4, 5].map(day => [day, names.slice(day, day + 8)]))
    }
  }, null, 2);
  assert.ok(schedule.length > 4096);
  const cut = schedule.lastIndexOf("\n", 4096);

  const bot = createTestBot();
  await bot.text(schedule.slice(0, cut));
  assert.equal(bot.calls.some(call => call.method === "sendDocument"), false, "the first part waits for the rest");
  await bot.text(schedule.slice(cut + 1));
  await waitFor(() => bot.calls.some(call => call.method === "sendDocument"));
  assert.equal(bot.asked.length, 0, "no part goes to the AI");
  assert.equal(bot.toUser().some(payload => payload.text === tr("uk", "invalidJson")), false);
});

test("a schedule whose end never comes gets a hint to send the rest or a file", async () => {
  const { createJsonParts } = require("../src/bot/jsonParts");
  const sent = [];
  const parts = createJsonParts({ waitMs: 10, onTimeout: (chatId, { lang }) => sent.push(tr(lang, "jsonIncomplete")) });
  parts.add(1, 1, `{ "schedule": { "timetable": { "1": [${"\"Алгебра\", ".repeat(400)}`, { lang: "uk" });
  await waitFor(() => sent.length);
  assert.match(sent[0], /\.json/);
  for (const lang of config.LANGS) assert.ok(STRINGS[lang].jsonIncomplete, `${lang} has the hint`);
});

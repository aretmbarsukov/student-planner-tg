"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

// Point the store at a temporary folder before any module reads the paths, so
// the tests never touch the real data/users.json.
const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-users-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");

const users = require("../src/data/users");
const inbox = require("../src/data/inbox");
const aiAnswers = require("../src/data/answers");
const { adminDashboardMessages } = require("../src/bot/ui");
const { buildUsersCsv } = require("../src/export/csv");

const MINUTE = 60 * 1000;
const T0 = Date.parse("2026-12-14T10:00:00.000Z");
const iso = offsetMs => new Date(T0 + offsetMs).toISOString();

test.beforeEach(() => {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
});
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

function savedUser(overrides = {}) {
  return {
    id: "1",
    username: "ivan",
    firstName: "Ivan",
    lastName: "",
    lang: "uk",
    platform: "android",
    firstSeen: iso(-1000 * MINUTE),
    lastSeen: iso(-500 * MINUTE),
    configsGenerated: 3,
    visits: 7,
    ...overrides
  };
}

test("a new Telegram ID is added once with its first visit", () => {
  users.trackUser({ id: 1, username: "ivan" }, "uk", "ios", T0);
  users.trackUser({ id: 2, username: "olia" }, "uk", "ios", T0);

  const list = users.readUsers();
  assert.deepEqual(list.map(user => [user.id, user.visits]), [["1", 1], ["2", 1]]);
});

test("taps within 30 minutes stay one visit but move the last-seen time", () => {
  users.trackUser({ id: 1 }, "uk", "ios", T0);
  users.trackUser({ id: 1 }, "uk", "ios", T0 + 20 * MINUTE);
  users.trackUser({ id: 1 }, "uk", "ios", T0 + 40 * MINUTE);

  const [user] = users.readUsers();
  assert.equal(user.visits, 1);
  assert.equal(user.lastSeen, iso(40 * MINUTE));
});

test("returning after 30 minutes of silence counts as a new visit", () => {
  users.trackUser({ id: 1 }, "uk", "ios", T0);
  users.trackUser({ id: 1 }, "uk", "ios", T0 + 30 * MINUTE);

  assert.equal(users.readUsers()[0].visits, 2);
});

test("a record saved before visits were counted starts from one visit", () => {
  const { visits, ...legacy } = savedUser({ lastSeen: iso(-5 * MINUTE) });
  users.writeUsers([legacy]);
  users.trackUser({ id: 1 }, "uk", "android", T0);

  assert.equal(users.readUsers()[0].visits, 1);
});

test("bots are not recorded as users", () => {
  users.trackUser({ id: 99, is_bot: true, username: "planner_bot" }, "uk", "ios", T0);
  assert.deepEqual(users.readUsers(), []);
});

test("restoring adds visits made while the saved list was loading", () => {
  users.trackUser({ id: 1, username: "ivan_new" }, "uk", "ios", T0);
  users.trackUser({ id: 2, username: "olia" }, "uk", "ios", T0);
  users.restoreUsers([savedUser()]);

  const [ivan, olia] = users.readUsers();
  assert.equal(ivan.visits, 8);
  assert.equal(ivan.configsGenerated, 3);
  assert.equal(ivan.firstSeen, iso(-1000 * MINUTE));
  assert.equal(ivan.lastSeen, iso(0));
  assert.equal(ivan.username, "ivan_new");
  assert.equal(olia.visits, 1);
});

test("a restart in the middle of a visit does not count it twice", () => {
  users.trackUser({ id: 1 }, "uk", "ios", T0);
  users.restoreUsers([savedUser({ lastSeen: iso(-5 * MINUTE) })]);

  assert.equal(users.readUsers()[0].visits, 7);
});

test("restoring over a file that survived the restart does not double the counters", () => {
  users.writeUsers([savedUser({ visits: 8 })]);
  users.restoreUsers([savedUser()]);

  const [user] = users.readUsers();
  assert.equal(user.visits, 8);
  assert.equal(user.configsGenerated, 3);
});

test("restoring keeps Android for a user who was seen before the list loaded", () => {
  users.userPlatforms.set(1, "ios");
  users.trackUser({ id: 1 }, "uk", "ios", T0);
  users.restoreUsers([savedUser()]);

  assert.equal(users.readUsers()[0].platform, "android");
  assert.equal(users.userPlatforms.get(1), "android");
});

test("restoring rejects data that is not a user list", () => {
  assert.throws(() => users.restoreUsers({ id: 1 }), /invalid/i);
});

test("restoring drops entries without a valid Telegram ID", () => {
  users.restoreUsers([null, "x", savedUser({ id: "abc" }), savedUser()]);
  assert.deepEqual(users.readUsers().map(user => user.id), ["1"]);
});

test("the admin list shows the most recent user first with visits and last visit", () => {
  const list = [
    savedUser({ id: "1", username: "old", lastSeen: iso(-26 * 60 * MINUTE), visits: 2 }),
    savedUser({ id: "2", username: "fresh", firstName: "<b>O</b>", lastSeen: iso(-5 * MINUTE), visits: 7 })
  ];
  const text = adminDashboardMessages({ total: 2, activeToday: 1, ios: 0, android: 2, users: list }, T0).join("\n");

  assert.ok(text.indexOf("@fresh") < text.indexOf("@old"));
  assert.match(text, /@fresh · &lt;b&gt;O&lt;\/b&gt; · android · входів: 7 · 5 хв тому/);
  assert.match(text, /@old .* входів: 2 · вчора/);
});

test("the CSV export has a visits column", () => {
  const [header, row] = buildUsersCsv([savedUser()]).trim().split("\r\n");
  assert.ok(header.endsWith(",Visits"));
  assert.ok(row.endsWith(",7"));
});

// --- Backup in the owner's private chat -----------------------------------

const { createUsersBackup, BACKUP_FILE_NAME } = require("../src/services/usersBackup");

const OWNER_ID = 777;
const BOT_ID = 123456;

function telegramError(code, description) {
  return Object.assign(new Error(description), { error_code: code, description });
}

// In-memory owner chat that outlives a "server restart": files, messages, pin.
function fakeTelegram() {
  const telegram = { messages: new Map(), pinnedId: null, files: new Map(), sent: 0, edits: 0, offline: false, pinFails: false };
  const online = () => {
    if (telegram.offline) throw new Error("Network request failed");
  };
  async function store(messageId, inputFile) {
    const fileId = `file-${telegram.files.size + 1}`;
    const bytes = Buffer.from(await inputFile.toRaw());
    telegram.files.set(fileId, bytes);
    telegram.messages.set(messageId, {
      message_id: messageId,
      from: { id: BOT_ID, is_bot: true },
      document: { file_id: fileId, file_unique_id: fileId, file_name: inputFile.filename, file_size: bytes.length }
    });
    return telegram.messages.get(messageId);
  }
  telegram.api = {
    getChat: async () => {
      online();
      return { id: OWNER_ID, pinned_message: telegram.messages.get(telegram.pinnedId) };
    },
    getFile: async fileId => {
      online();
      return { file_path: fileId };
    },
    sendDocument: async (chatId, inputFile) => {
      online();
      assert.equal(chatId, OWNER_ID);
      telegram.sent += 1;
      return store(100 + telegram.sent, inputFile);
    },
    editMessageMedia: async (chatId, messageId, media) => {
      online();
      assert.equal(chatId, OWNER_ID);
      if (!telegram.messages.has(messageId)) throw telegramError(400, "Bad Request: message to edit not found");
      telegram.edits += 1;
      return store(messageId, media.media);
    },
    pinChatMessage: async (_chatId, messageId) => {
      online();
      if (telegram.pinFails) throw telegramError(500, "Internal Server Error");
      telegram.pinnedId = messageId;
      return true;
    }
  };
  telegram.pinRaw = (text, overrides = {}) => {
    telegram.files.set("raw", Buffer.from(text));
    telegram.messages.set(50, {
      message_id: 50,
      from: { id: BOT_ID, is_bot: true },
      document: { file_id: "raw", file_unique_id: "raw", file_name: BACKUP_FILE_NAME, file_size: Buffer.byteLength(text) },
      ...overrides
    });
    telegram.pinnedId = 50;
  };
  telegram.saved = () => {
    const message = telegram.messages.get(telegram.pinnedId);
    return message ? JSON.parse(telegram.files.get(message.document.file_id).toString("utf8")) : null;
  };
  telegram.savedUsers = () => {
    const saved = telegram.saved();
    return saved && (Array.isArray(saved) ? saved : saved.users);
  };
  return telegram;
}

function startServer(telegram, options = {}) {
  const logs = [];
  const log = (...parts) => logs.push(parts.join(" "));
  const backup = createUsersBackup({
    api: telegram.api,
    ownerId: OWNER_ID,
    botId: BOT_ID,
    fetchFile: async filePath => telegram.files.get(filePath),
    debounceMs: 60 * MINUTE,
    retryDelaysMs: [1, 1],
    backgroundRetryMs: 5,
    logger: { log, warn: log, error: log },
    ...options
  });
  return { backup, logs };
}

// What Render's free plan does: the process and its disk are gone.
function wipeDisk() {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
  users.userPlatforms.clear();
}

async function waitFor(check) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail("condition was not met in time");
}

test("the list and the visit counter survive a server restart", async () => {
  const telegram = fakeTelegram();
  const first = startServer(telegram);
  assert.equal(await first.backup.start(), "empty");
  users.trackUser({ id: 1, username: "ivan" }, "uk", "android", T0);
  await first.backup.flush();

  wipeDisk();
  const second = startServer(telegram);
  assert.equal(await second.backup.start(), "restored");
  users.trackUser({ id: 1, username: "ivan" }, "uk", "android", T0 + 60 * MINUTE);
  await second.backup.flush();

  const [saved] = telegram.savedUsers();
  assert.equal(saved.visits, 2);
  assert.equal(saved.firstSeen, iso(0));
  assert.equal(saved.lastSeen, iso(60 * MINUTE));
  assert.deepEqual([telegram.sent, telegram.edits], [1, 1], "one message, edited in place");
});

test("questions and wishes survive a server restart together with the list", async () => {
  const telegram = fakeTelegram();
  const first = startServer(telegram, { debounceMs: 5 });
  await first.backup.start();
  inbox.addRecord({ id: "1-10", userId: "1", kind: "wish", question: "Додай нагадування", wish: "Нагадування", open: true });
  await waitFor(() => telegram.saved()?.inbox?.length === 1);

  wipeDisk();
  assert.deepEqual(inbox.listRecords(), []);
  await startServer(telegram).backup.start();
  assert.deepEqual(inbox.listRecords().map(record => [record.id, record.wish, record.open]), [["1-10", "Нагадування", true]]);
});

test("the owner's answers for the AI survive a server restart", async () => {
  const telegram = fakeTelegram();
  const first = startServer(telegram, { debounceMs: 5 });
  await first.backup.start();
  aiAnswers.addAnswer({ topic: "Honor", text: "Дозволь автозапуск." });
  await waitFor(() => telegram.saved()?.answers?.length === 1);

  wipeDisk();
  assert.deepEqual(aiAnswers.listAnswers(), []);
  await startServer(telegram).backup.start();
  assert.deepEqual(aiAnswers.listAnswers().map(item => [item.topic, item.text]), [["Honor", "Дозволь автозапуск."]]);
});

test("a copy saved before questions existed is restored as before", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify({ users: [savedUser()], lastReportAt: null }));
  assert.equal(await startServer(telegram).backup.start(), "restored");
  assert.equal(users.readUsers().length, 1);
  assert.deepEqual(inbox.listRecords(), []);
});

test("changes are uploaded on their own after the delay", async () => {
  const telegram = fakeTelegram();
  const { backup } = startServer(telegram, { debounceMs: 5 });
  await backup.start();
  users.trackUser({ id: 1 }, "uk", "ios", T0);
  users.trackUser({ id: 2 }, "uk", "ios", T0);

  await waitFor(() => telegram.pinnedId !== null);
  assert.equal(telegram.savedUsers().length, 2);
  assert.equal(telegram.sent, 1);
});

test("nothing is uploaded when nothing changed", async () => {
  const telegram = fakeTelegram();
  const { backup } = startServer(telegram);
  await backup.start();
  await backup.flush();
  assert.equal(telegram.sent, 0);
});

test("a Telegram outage never overwrites the saved list and heals later", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify([savedUser()]));
  telegram.offline = true;
  const { backup } = startServer(telegram);
  assert.equal(await backup.start(), "unavailable");

  users.trackUser({ id: 2, username: "olia" }, "uk", "ios", T0);
  await backup.flush();
  assert.deepEqual(telegram.savedUsers().map(user => user.id), ["1"]);

  telegram.offline = false;
  await waitFor(() => users.readUsers().length === 2);
  await backup.flush();
  assert.deepEqual(telegram.savedUsers().map(user => user.id).sort(), ["1", "2"]);
});

test("a short network failure during startup is retried", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify([savedUser()]));
  const getChat = telegram.api.getChat;
  let calls = 0;
  telegram.api.getChat = async () => {
    calls += 1;
    if (calls < 3) throw new Error("Network request failed");
    return getChat();
  };
  assert.equal(await startServer(telegram).backup.start(), "restored");
  assert.equal(users.readUsers().length, 1);
});

for (const [name, text, overrides] of [
  ["damaged", "{not json", {}],
  ["non-list", "{\"id\":1}", {}],
  ["oversized", "[]", { document: { file_id: "raw", file_name: BACKUP_FILE_NAME, file_size: 50 * 1024 * 1024 } }]
]) {
  test(`a ${name} saved file is left untouched`, async () => {
    const telegram = fakeTelegram();
    telegram.pinRaw(text, overrides);
    const { backup } = startServer(telegram);
    assert.equal(await backup.start(), "invalid");

    users.trackUser({ id: 2 }, "uk", "ios", T0);
    await backup.flush();
    assert.deepEqual([telegram.sent, telegram.edits], [0, 0]);
    assert.equal(telegram.files.get("raw").toString(), text);
  });
}

test("a pinned file that the bot did not send is neither loaded nor edited", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify([savedUser()]), { from: { id: OWNER_ID } });
  const { backup } = startServer(telegram);
  // The real backup may be hidden under this pin: saving a fresh list over it
  // would lose everyone, so saving stays off.
  assert.equal(await backup.start(), "invalid");
  assert.deepEqual(users.readUsers(), []);

  users.trackUser({ id: 2 }, "uk", "ios", T0);
  await backup.flush();
  assert.deepEqual([telegram.sent, telegram.edits], [0, 0]);
});

test("a note pinned over the backup hides it until unpinned, and nobody is lost", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify([savedUser()]));
  telegram.messages.set(300, { message_id: 300, from: { id: OWNER_ID }, text: "note" });
  telegram.pinnedId = 300;
  const { backup } = startServer(telegram, { backgroundRetryMs: 20 });
  assert.equal(await backup.start(), "invalid");
  users.trackUser({ id: 2 }, "uk", "ios", T0);
  await backup.flush();
  assert.equal(telegram.sent, 0, "no new list replaces the hidden one");

  telegram.pinnedId = 50; // the owner unpinned the note
  await waitFor(() => backup.isReady());
  assert.deepEqual(users.readUsers().map(user => user.id).sort(), ["1", "2"]);
});

test("a deleted backup message is replaced with a new pinned one", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify([savedUser()]));
  const { backup } = startServer(telegram);
  await backup.start();
  telegram.messages.delete(50);

  users.trackUser({ id: 2 }, "uk", "ios", T0);
  await backup.flush();
  assert.equal(telegram.pinnedId, 101);
  assert.equal(telegram.savedUsers().length, 2);
});

test("a failed pin is retried without sending a second file", async () => {
  const telegram = fakeTelegram();
  telegram.pinFails = true;
  const { backup } = startServer(telegram);
  await backup.start();
  users.trackUser({ id: 1 }, "uk", "ios", T0);
  await backup.flush();
  assert.equal(telegram.pinnedId, null);

  telegram.pinFails = false;
  await backup.flush();
  assert.equal(telegram.pinnedId, 101);
  assert.equal(telegram.sent, 1);
});

test("an owner who has not opened the bot yet means there is no saved list", async () => {
  const telegram = fakeTelegram();
  telegram.api.getChat = async () => {
    throw telegramError(400, "Bad Request: chat not found");
  };
  assert.equal(await startServer(telegram).backup.start(), "empty");
});

test("logs contain no user data or file links", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify([savedUser({ username: "secret_name" })]));
  const { backup, logs } = startServer(telegram, {
    fetchFile: async () => {
      throw new Error("https://api.telegram.org/file/bot123:TOKEN/documents/file_1.json");
    }
  });
  assert.equal(await backup.start(), "unavailable");
  assert.ok(logs.length > 0);
  assert.doesNotMatch(logs.join("\n"), /secret_name|TOKEN|777/);
});

// --- Nobody is lost while two servers overlap during a deploy -------------

test("people saved by the old server after the new one started are kept", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify([savedUser()]));
  const { backup } = startServer(telegram);
  await backup.start();

  // The old server shuts down last and saves a person the new one never saw.
  telegram.files.set("old", Buffer.from(JSON.stringify([savedUser(), savedUser({ id: "5", username: "late" })])));
  Object.assign(telegram.messages.get(50).document, { file_id: "old", file_unique_id: "old" });

  users.trackUser({ id: 6 }, "uk", "ios", T0);
  await backup.flush();
  assert.deepEqual(telegram.savedUsers().map(user => user.id).sort(), ["1", "5", "6"]);
  assert.equal(users.readUsers().find(user => user.id === "1").visits, 7, "counters are not doubled");
});

test("the saved file is checked again after startup even without new visits", async () => {
  const telegram = fakeTelegram();
  telegram.pinRaw(JSON.stringify([savedUser()]));
  const { backup } = startServer(telegram, { settleMs: 30 });
  await backup.start();
  telegram.files.set("old", Buffer.from(JSON.stringify([savedUser(), savedUser({ id: "5" })])));
  Object.assign(telegram.messages.get(50).document, { file_id: "old", file_unique_id: "old" });

  await waitFor(() => users.readUsers().length === 2);
});

test("switching from Android to iPhone is not undone by an older saved copy", () => {
  users.writeUsers([savedUser({ platform: "ios", lastSeen: iso(0) })]);
  users.restoreUsers([savedUser()]);
  assert.equal(users.readUsers()[0].platform, "ios");
});

test("pinning another message makes the bot pin a fresh copy above it", async () => {
  const telegram = fakeTelegram();
  const { backup } = startServer(telegram);
  await backup.start();
  users.trackUser({ id: 1 }, "uk", "ios", T0);
  await backup.flush();
  telegram.messages.set(300, { message_id: 300, from: { id: OWNER_ID }, text: "note" });
  telegram.pinnedId = 300;

  users.trackUser({ id: 2 }, "uk", "ios", T0);
  await backup.flush();
  assert.equal(telegram.pinnedId, 102);
  assert.equal(telegram.savedUsers().length, 2);
});

test("the last report time is saved and restored with the list", async () => {
  const telegram = fakeTelegram();
  const first = startServer(telegram);
  await first.backup.start();
  assert.equal(first.backup.isReady(), true);
  users.setLastReportAt(T0);
  await first.backup.flush();

  wipeDisk();
  assert.equal(users.getLastReportAt(), null);
  await startServer(telegram).backup.start();
  assert.equal(users.getLastReportAt(), T0);
});

test("the backup is not ready while the saved list is unavailable", async () => {
  const telegram = fakeTelegram();
  telegram.offline = true;
  const { backup } = startServer(telegram, { backgroundRetryMs: 60 * MINUTE });
  await backup.start();
  assert.equal(backup.isReady(), false);
});

test("flush tells whether the list is really saved", async () => {
  const telegram = fakeTelegram();
  const { backup } = startServer(telegram);
  assert.equal(await backup.flush(), false, "not loaded yet");
  await backup.start();
  assert.equal(await backup.flush(), true, "nothing to save");

  telegram.offline = true;
  users.trackUser({ id: 1 }, "uk", "ios", T0);
  assert.equal(await backup.flush(), false);
  telegram.offline = false;
  assert.equal(await backup.flush(), true);
});

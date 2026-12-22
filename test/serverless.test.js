"use strict";

// Before any module reads the paths: the tests must not write into the real data/.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "planner-serverless-"));

// The bot on Telegram Serverless: the packed code of src/ with fake platform services.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { pathToFileURL } = require("node:url");

test.after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

const serverless = file => import(pathToFileURL(path.join(__dirname, "..", "serverless", file)).href);
const ADMIN = 900;
const PERSON = 42;

let sqlite = null;
try {
  sqlite = require("node:sqlite");
} catch {
  // Node 20 has no built-in SQLite: the tests of the SQL are skipped there.
}

let packed = null;
async function loadPacked() {
  if (!packed) {
    const { build } = await serverless("scripts/build.js");
    build();
    const [app, data, template, runtime, store] = await Promise.all([
      serverless("tgcloud/lib/generated/app.js"), serverless("tgcloud/lib/generated/files.js"),
      serverless("tgcloud/lib/generated/template.js"), serverless("tgcloud/lib/runtime.js"), serverless("tgcloud/lib/store.js")
    ]);
    packed = { modules: app.modules, files: { ...data.files, ...template.files }, runtime, store };
  }
  return packed;
}

// The platform answers later, never within the same turn of the event loop.
const later = target => Object.fromEntries(Object.entries(Object.getOwnPropertyDescriptors(target)).map(([name, { value }]) =>
  [name, async (...args) => { await new Promise(setImmediate); return value(...args); }]));

function memoryKv(initial = {}) {
  const values = new Map(Object.entries(initial));
  const copy = value => (value === undefined ? null : JSON.parse(JSON.stringify(value)));
  return {
    get: async key => copy(values.get(key)),
    getMany: async keys => keys.map(key => copy(values.get(key))),
    set: async (key, value) => { values.set(key, copy(value)); },
    add: async (key, value) => !values.has(key) && Boolean(values.set(key, value)),
    delete: async key => { values.delete(key); }
  };
}

// The real store on a fake table: the same rules as SQLite for the few statements.
function memoryStore() {
  const tables = { users: new Map(), styles: new Map(), inbox: new Map(), answers: new Map() };
  const table = name => (tables[name] ||= new Map());
  const isOwn = (id, owner) => id === String(owner) || id.startsWith(`${owner}-`);
  const values = (name, keep = () => true) => [...table(name)].filter(([id]) => keep(id)).map(([, text]) => JSON.parse(text));
  return {
    get lists() {
      return Object.fromEntries(Object.keys(tables).map(name => [name, values(name)]));
    },
    size: name => table(name).size,
    readAll: async name => values(name),
    readOwn: async (name, owner) => values(name, id => isOwn(id, owner)),
    async saveChanges(name, before, after) {
      const old = new Map(before.map(item => [item.id, JSON.stringify(item)]));
      for (const { id } of before) table(name).delete(id);
      for (const item of after) table(name).set(item.id, JSON.stringify(item));
      return after.filter(item => old.get(item.id) !== JSON.stringify(item));
    },
    get: async (name, id) => JSON.parse(table(name).get(id) || "null"),
    put: async (name, id, value) => { table(name).set(id, JSON.stringify(value)); },
    claim: async (name, id, value) => !table(name).has(id) && Boolean(table(name).set(id, JSON.stringify(value))),
    remove: async (name, id) => table(name).delete(id),
    async removeOwn(name, owner) {
      const ids = [...table(name).keys()].filter(id => isOwn(id, owner));
      for (const id of ids) table(name).delete(id);
      return ids.length;
    },
    entries: async name => [...table(name)].map(([id, text]) => ({ id, value: JSON.parse(text) }))
  };
}

class PlatformFile {
  constructor(bytes, name) { Object.assign(this, { bytes, name }); }
}

async function createHost({ env = {}, answers = {}, fetch } = {}) {
  const { modules, files, runtime } = await loadPacked();
  const calls = [];
  let messageId = 100;
  const api = new Proxy({}, {
    get: (_target, method) => method === "then" ? undefined : async payload => {
      await new Promise(setImmediate);
      calls.push({ method, payload });
      if (answers[method]) return answers[method](payload);
      if (method === "getMe") return { id: 1, is_bot: true, first_name: "Test", username: "test_bot" };
      return method === "sendMessage" || method === "sendDocument" ? { message_id: ++messageId, chat: { id: payload.chat_id } } : true;
    }
  });
  const store = memoryStore();
  const { lists: _lists, size: _size, ...slowStore } = Object.getOwnPropertyDescriptors(store);
  const kv = memoryKv({ env: { ADMIN_IDS: String(ADMIN), WEBAPP_URL: "https://app.example", ...env } });
  const queue = [];
  const enqueue = async (task, input, options = {}) => { await new Promise(setImmediate); queue.push({ task, input, delay: options.delay || 0 }); };
  const host = runtime.createRuntime({
    enqueue,
    api, store: later(Object.defineProperties({}, slowStore)), kv: Object.freeze(later(kv)), modules, files, InputFile: PlatformFile,
    fetch: fetch || (async () => { throw new Error("no network in tests"); })
  });
  const named = method => calls.filter(call => call.method === method);
  const work = {
    update: input => host.runUpdateJob(input, enqueue), rescue: host.rescueQuestion, parts: host.runPartsCheck,
    request: host.runRequestJob, broadcast: input => host.runBroadcastBatch(input, enqueue), missed: host.answerMissed,
    sync: host.runPhoneSync, backup: host.saveBackup
  };
  // Runs the queued tasks, those with a delay only when asked to.
  async function drain({ late = false } = {}) {
    for (;;) {
      const index = queue.findIndex(item => late || !item.delay);
      if (index < 0) return;
      const [{ task, input }] = queue.splice(index, 1);
      await work[task](input);
    }
  }
  return { ...host, api, calls, named, store, kv, queue, enqueue, drain, isQuick: runtime.isQuick };
}

let updateId = 1;
const from = id => ({ id, is_bot: false, first_name: "Оля", language_code: "uk" });
const message = (id, text) => ({
  update_id: updateId++,
  message: {
    message_id: updateId, date: 1, from: from(id), chat: { id, type: "private", first_name: "Оля" }, text,
    ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] } : {})
  }
});
const button = (id, data, menuId = 7) => ({
  update_id: updateId++,
  callback_query: {
    id: `q${updateId}`, from: from(id), chat_instance: "1", data,
    message: { message_id: menuId, date: 1, chat: { id, type: "private" }, text: "menu" }
  }
});

test("serverless: /start saves the person and shows the menu in their language", async () => {
  const host = await createHost();
  await host.run(message(PERSON, "/start"));
  const [sent] = host.named("sendMessage");
  assert.match(sent.payload.text, /Оля/);
  const labels = sent.payload.reply_markup.inline_keyboard.flat().map(item => item.text);
  assert.ok(labels.some(label => label.includes("Android")));
  assert.equal(host.store.lists.users.length, 1);
  assert.equal(host.store.lists.users[0].lang, "uk");
  // Only strings and numbers may reach the platform, no class instances.
  assert.deepEqual(sent.payload, JSON.parse(JSON.stringify(sent.payload)));
});

test("serverless: the next /start removes the previous menu", async () => {
  const host = await createHost();
  await host.run(message(PERSON, "/start"));
  await host.run(message(PERSON, "/start"));
  assert.deepEqual(host.named("deleteMessage").map(call => call.payload.message_id), [101]);
  assert.equal(host.store.lists.users.length, 1);
});

test("serverless: the chosen language and platform are kept between runs", async () => {
  const host = await createHost();
  await host.run(message(PERSON, "/start"));
  await host.run(button(PERSON, "lang:es"));
  await host.run(button(PERSON, "platform:android"));
  const [user] = host.store.lists.users;
  assert.equal(user.lang, "es");
  assert.equal(user.platform, "android");
  assert.match(JSON.stringify(host.named("editMessageText").at(-1).payload.reply_markup), /apk:update/);
});

test("serverless: a picked style is saved with one link token", async () => {
  const host = await createHost();
  await host.run(button(PERSON, "ws:t:aurora"));
  await host.run(button(PERSON, "ws:t:nord"));
  assert.equal(host.store.lists.styles.length, 1);
  const [style] = host.store.lists.styles;
  assert.equal(style.style.theme, "nord");
  assert.match(style.token, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(host.named("answerCallbackQuery").length, 2);
});

test("serverless: one person's run never loads or changes another person", async () => {
  const host = await createHost();
  await host.run(message(PERSON, "/start"));
  const before = structuredClone(host.store.lists.users);
  await host.run(message(421, "/start"));
  assert.equal(host.store.lists.users.length, 2);
  assert.deepEqual(host.store.lists.users.find(user => user.id === String(PERSON)), before[0]);
});

test("serverless: a repeated update is handled once, a slow one in the background", async () => {
  const host = await createHost();
  const start = message(PERSON, "/start");
  await host.receive(start, host.enqueue);
  await host.receive(start, host.enqueue);
  assert.equal(host.named("sendMessage").length, 1);
  assert.equal(host.queue.length, 0);

  const excel = button(ADMIN, "admin:export_xlsx");
  await host.receive(excel, host.enqueue);
  await host.receive(excel, host.enqueue);
  assert.equal(host.queue.length, 1);
  assert.deepEqual(Object.keys(host.queue[0].input), ["job"], "the queue takes 32 KB: the update itself is in the database");
  const [{ input }] = host.queue;
  await host.drain();
  await host.runUpdateJob(input, host.enqueue);
  assert.equal(host.named("sendDocument").length, 1);

  await assert.rejects(host.receive(button(ADMIN, "admin:export_xlsx"), async () => { throw new Error("queue is full"); }));
  assert.equal(host.store.size("jobs"), 0);
  await host.receive(button(ADMIN, "admin:export_xlsx"), host.enqueue);
  assert.equal(host.queue.length, 1, "the button is free again");
});

test("serverless: a second tap on a slow button waits for the first", async () => {
  const host = await createHost();
  await host.receive(button(ADMIN, "admin:export_xlsx"), host.enqueue);
  await host.receive(button(ADMIN, "admin:export_xlsx"), host.enqueue);
  assert.equal(host.queue.length, 1);
  assert.equal(host.named("answerCallbackQuery").length, 1);
});

test("serverless: the command list is set by the setup only", async () => {
  const host = await createHost();
  await host.run(message(PERSON, "/start"));
  assert.equal(host.named("setMyCommands").length, 0);
  await host.setCommands();
  assert.ok(host.named("setMyCommands")[0].payload.commands.some(item => item.command === "start"));
});

test("serverless: slow updates go to a background task", async () => {
  const { isQuick } = await createHost();
  assert.equal(isQuick(message(PERSON, "/start")), true);
  assert.equal(isQuick(button(PERSON, "ws:tab:auto")), true);
  assert.equal(isQuick(button(PERSON, "apk:update")), false);
  assert.equal(isQuick(button(ADMIN, "admin:export_xlsx")), false);
  assert.equal(isQuick(message(PERSON, "як додати віджет?")), false);
  assert.equal(isQuick(message(PERSON, "/startle")), false);
});

test("serverless: a refused edit falls back to a new menu", async () => {
  const refuse = () => { throw Object.assign(new Error("x"), { code: 400, description: "Bad Request: message can't be edited" }); };
  const host = await createHost({ answers: { editMessageText: refuse } });
  await host.run(button(PERSON, "menu:uk"));
  assert.equal(host.named("sendMessage").length, 1);
  assert.equal(host.named("deleteMessage")[0].payload.message_id, 7);
});

test("serverless: only an admin sees the list, and the export is a real file", async () => {
  const host = await createHost();
  await host.run(message(PERSON, "/start"));
  await host.run(button(PERSON, "admin:export_xlsx"), { everything: true });
  assert.equal(host.named("sendDocument").length, 0);
  await host.run(button(ADMIN, "admin:export_xlsx"), { everything: true });
  const { document } = host.named("sendDocument")[0].payload;
  assert.ok(document instanceof PlatformFile);
  assert.match(document.name, /\.xlsx$/);
  assert.equal(Buffer.from(document.bytes).subarray(0, 2).toString(), "PK");
});

test("serverless: a sent timetable comes back as the same script as from Render", async () => {
  const host = await createHost();
  const config = {
    profile: { group: "11-А" },
    schedule: {
      activeDays: [1], slots: [{ start: "08:30", end: "09:15" }],
      subjects: [{ name: "Математика" }], timetable: { 1: ["Математика"] }
    }
  };
  await host.run(message(PERSON, JSON.stringify(config)), { everything: true });
  const { document } = host.named("sendDocument")[0].payload;
  assert.equal(document.name, "StudentPlanner.js");
  const code = Buffer.from(document.bytes).toString("utf8");
  assert.match(code, /11-А/);
  // Render has the files with LF line ends, a Windows checkout may have CRLF.
  const { loadThemePack } = require("../src/schedule/themes");
  const template = fs.readFileSync(path.join(__dirname, "..", "template.js"), "utf8").replace(/\r\n/g, "\n");
  const build = crypto.createHash("sha256").update(template).update("\n").update(loadThemePack().json).digest("hex").slice(0, 16);
  assert.ok(code.includes(`"${build}"`), "the build hash must be the same on both hosts");
  assert.equal(host.store.lists.users[0].configsGenerated, 1);
});

// --- AI, parts of a timetable, broadcast, schedule --------------------------

const aiReply = reply => ({
  ok: true, status: 200, headers: { get: () => null },
  json: async () => ({ choices: [{ message: { content: JSON.stringify(reply) } }] })
});
const HELLO = { type: "hello" };
const groqHost = (fetch, options = {}) => createHost({ env: { GROQ_API_KEY: "test-key" }, fetch, ...options });

test("serverless AI: a question is answered in the background and kept for the owner", async () => {
  const bodies = [];
  const host = await groqHost(async (_url, options) => { bodies.push(JSON.parse(options.body)); return aiReply(HELLO); });
  await host.receive(message(PERSON, "привіт, бот"), host.enqueue);
  assert.equal(host.named("sendMessage").length, 0);
  await host.drain();
  assert.equal(host.named("sendMessage").length, 1);
  assert.equal(host.store.lists.inbox.length, 1);
  assert.equal(bodies.length, 1);
  await host.drain({ late: true });
  assert.equal(host.named("sendMessage").length, 1, "the rescue has nothing left to do");
});

test("serverless AI: a question whose task was cut off reaches the owner", async () => {
  const host = await groqHost(async () => aiReply(HELLO));
  const lost = message(PERSON, "чому не працює?");
  await host.receive(lost, host.enqueue);
  // The task starts, asks for the rescue and is stopped by the platform.
  const { input } = host.queue.shift();
  const cutOff = async (...args) => { await host.enqueue(...args); throw new Error("stopped"); };
  await assert.rejects(host.runUpdateJob(input, cutOff));
  assert.equal(host.store.lists.inbox.length, 0);
  assert.equal(host.queue[0].task, "rescue");
  host.store.put("jobs", host.queue[0].input.job, { at: Date.now(), input: { update: lost } });
  await host.drain({ late: true });
  assert.deepEqual(host.named("sendMessage").map(call => String(call.payload.chat_id)).sort(), [String(PERSON), String(ADMIN)].sort());
  assert.equal(host.store.lists.inbox[0].open, true);
});

test("serverless AI: the free limit is kept between runs, and nobody waits for it", async () => {
  let requests = 0;
  const host = await createHost({ fetch: async () => { requests += 1; return aiReply(HELLO); } });
  await host.receive(message(PERSON, "привіт"), host.enqueue);
  await host.drain();
  await host.receive(message(421, "вітаю"), host.enqueue);
  await host.drain();
  assert.equal(requests, 1, "45 seconds between two requests");
  assert.equal(host.store.lists.inbox.find(item => item.userId === "421").answeredBy, "bot");
});

test("serverless AI: missed questions are asked again, and a silent AI gets a pause", async () => {
  let works = false;
  const answer = { type: "problem", text: "", sections: [] };
  const host = await groqHost(async () => (works ? aiReply(answer) : { ok: false, status: 500, headers: { get: () => null } }));
  await host.receive(message(PERSON, "не працює віджет"), host.enqueue);
  await host.drain();
  assert.equal(host.store.lists.inbox[0].triedWith, "");
  await host.tick(host.enqueue);
  assert.ok(host.queue.some(item => item.task === "missed"));
  await host.drain();
  await host.tick(host.enqueue);
  assert.equal(host.queue.filter(item => item.task === "missed").length, 0, "paused");
  works = true;
  await host.kv.delete("missed:pause");
  await host.tick(host.enqueue);
  await host.drain();
  assert.equal(host.store.lists.inbox[0].kind, "problem");
  assert.notEqual(host.store.lists.inbox[0].triedWith, "");
  await host.tick(host.enqueue);
  assert.equal(host.queue.filter(item => item.task === "missed").length, 0);
});

test("serverless: a timetable cut into several messages is joined, whatever comes first", async () => {
  const text = JSON.stringify({ ...TIMETABLE, note: "x".repeat(4500) });
  const [first, second] = [message(PERSON, text.slice(0, 4000)), message(PERSON, text.slice(4000))];
  first.message.message_id = 10;
  second.message.message_id = 11;
  const host = await createHost();
  await host.receive(first, host.enqueue);
  assert.equal(host.queue.filter(item => item.task === "update").length, 0);
  await host.receive(second, host.enqueue);
  await host.drain({ late: true });
  assert.equal(host.named("sendDocument").length, 1);
  assert.equal(host.store.size("parts"), 0);
  assert.equal(host.named("sendMessage").filter(call => /JSON/.test(call.payload.text)).length, 0);
});

test("serverless: a timetable without its end is reported once", async t => {
  const host = await createHost();
  await host.receive(message(PERSON, `{"note":"${"x".repeat(3900)}`), host.enqueue);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 9000 });
  const [{ input }] = host.queue;
  await host.drain({ late: true });
  await host.runPartsCheck(input);
  assert.equal(host.named("sendMessage").length, 1);
  assert.equal(host.store.size("parts"), 0);
});

async function confirmBroadcast(host) {
  await host.receive(message(ADMIN, "/broadcast_styles"), host.enqueue);
  await host.drain();
  const go = host.named("sendMessage").flatMap(call => call.payload.reply_markup?.inline_keyboard.flat() || [])
    .find(item => item.callback_data?.startsWith("bcast:go:"));
  const before = host.calls.length;
  await host.receive(button(ADMIN, go.callback_data), host.enqueue);
  return { go, sentTo: () => host.calls.slice(before).filter(call => call.method === "sendMessage").map(call => String(call.payload.chat_id)) };
}
const addPeople = async (host, ids) => {
  for (const id of ids) await host.run(message(id, "/start"));
};

test("serverless broadcast: goes on after a limit, reaches everybody once and reports", async () => {
  let limited = false;
  const answers = {
    sendMessage: payload => {
      if (String(payload.chat_id) === "3" && host.broadcasting) throw Object.assign(new Error("x"), { code: 403, description: "Forbidden: bot was blocked by the user" });
      if (String(payload.chat_id) === "2" && host.broadcasting && !limited) {
        limited = true;
        throw Object.assign(new Error("x"), { code: 429, description: "Too Many Requests", parameters: { retry_after: 30 } });
      }
      return { message_id: 1, chat: { id: payload.chat_id } };
    }
  };
  const host = await createHost({ answers });
  await addPeople(host, [1, 2, 3, 4]);
  const { go, sentTo } = await confirmBroadcast(host);
  host.broadcasting = true;
  await host.drain();
  assert.deepEqual(host.queue.map(item => [item.task, item.delay]), [["broadcast", 31]]);
  await host.drain({ late: true });
  const reached = sentTo();
  // 2 was refused once by the limit; the admin is in the list and also gets the report.
  assert.deepEqual([...reached].sort(), ["1", "2", "2", "3", "4", String(ADMIN), String(ADMIN)].sort());
  const report = host.named("sendMessage").at(-1).payload;
  assert.equal(String(report.chat_id), String(ADMIN));
  assert.match(report.text, /Доставлено: 4/);
  assert.match(report.text, /недоступний: 1/);

  const count = host.calls.length;
  await host.receive(button(ADMIN, go.callback_data), host.enqueue);
  await host.drain({ late: true });
  assert.deepEqual(host.calls.slice(count).map(call => call.method), ["answerCallbackQuery"], "the button works once");
});

test("serverless broadcast: a cut off run is continued by the schedule, nobody else can start one", async t => {
  const host = await createHost();
  await addPeople(host, [1, 2]);
  const { sentTo } = await confirmBroadcast(host);
  await host.runUpdateJob(host.queue.shift().input, host.enqueue);
  const first = host.queue.pop();
  assert.equal(first.task, "broadcast");
  // Person 1 was noted, then the platform stopped the task.
  const { run } = await host.store.get("state", "broadcast");
  await host.store.claim("broadcast", "1", { id: "1", run, status: "sending" });
  await host.tick(host.enqueue);
  assert.equal(host.queue.filter(item => item.task === "broadcast").length, 0, "still fresh");
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 5 * 60 * 1000 });
  await host.tick(host.enqueue);
  await host.drain({ late: true });
  assert.equal(sentTo().filter(id => id === "1").length, 0);
  assert.equal(sentTo().filter(id => id === "2").length, 1);

  await host.receive(message(PERSON, "/broadcast_styles"), host.enqueue);
  await host.drain();
  assert.equal(host.store.size("state"), 0);
});

test("serverless schedule: one report in the evening, one feedback question for each person", async t => {
  const host = await createHost();
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-21T16:00:00Z") });
  await addPeople(host, [PERSON, ADMIN]);
  await host.tick(host.enqueue);
  const to = id => host.named("sendMessage").filter(call => String(call.payload.chat_id) === String(id));
  const [people, owner] = [to(PERSON).length, to(ADMIN).length];

  t.mock.timers.setTime(Date.parse("2026-12-21T17:05:00Z"));
  await host.tick(host.enqueue);
  await host.tick(host.enqueue);
  assert.equal(to(PERSON).length, people + 1, "asked once");
  assert.equal(to(ADMIN).length, owner, "the owner is not asked, and it is not 22:00 yet");
  assert.equal(host.store.lists.users.find(user => user.id === String(PERSON)).feedbackPending.kind, "reply");

  t.mock.timers.setTime(Date.parse("2026-12-21T21:01:00Z"));
  await host.tick(host.enqueue);
  await host.tick(host.enqueue);
  assert.equal(to(ADMIN).length, owner + 1);
  assert.match(to(ADMIN).at(-1).payload.text, /За добу: 1/);
});

test("serverless schedule: leftovers of lost tasks are removed", async () => {
  const host = await createHost();
  await host.store.put("jobs", "old", { at: Date.now() - 2 * 60 * 60 * 1000, input: {} });
  await host.store.put("jobs", "new", { at: Date.now(), input: {} });
  await host.tick(host.enqueue);
  assert.deepEqual((await host.store.entries("jobs")).map(item => item.id), ["new"]);
});

// --- The server for the phones and the saved copy ----------------------------

const SYNC_SECRET = "test-secret-".padEnd(40, "x");
const withPhones = { PHONES_URL: "https://phones.example", INTERNAL_SYNC_SECRET: SYNC_SECRET };

async function withPhoneServer(work) {
  const { createApp } = require("../src/app");
  const server = createApp({ botHost: "serverless", miniAppUrl: "https://app1.tgcloud.ai", syncSecret: SYNC_SECRET }).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    await work(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}

test("serverless phones: a style and an import link made there are served by the server", async () => {
  await withPhoneServer(async origin => {
    const host = await createHost({ env: withPhones, fetch: (url, options) => fetch(url.replace("https://phones.example", origin), options) });
    await host.receiveRequest(post("/api/generate", { config: TIMETABLE, platform: "android" }), from(PERSON), host.enqueue);
    await host.drain({ late: true });
    const link = host.named("sendMessage").map(call => /https:\/\/phones\.example\/import\?id=([\w-]+)/.exec(call.payload.text)).find(Boolean);
    const preset = await fetch(`${origin}/api/preset/${link[1]}`);
    assert.equal((await preset.json()).profile.group, "11-А");

    const [{ token }] = host.store.lists.styles;
    const style = async () => (await fetch(`${origin}/api/widget-style/${token}`)).json();
    await host.receive(button(PERSON, "ws:t:nord"), host.enqueue);
    await host.drain({ late: true });
    assert.equal((await style()).style.theme, "nord");
    assert.equal(host.store.size("jobs"), 0);
  });
});

test("serverless phones: a sleeping server is asked again, but not forever", async () => {
  let asked = 0;
  const host = await createHost({ env: withPhones, fetch: async () => { asked += 1; return { ok: false, status: 503 }; } });
  await host.receive(button(PERSON, "ws:t:nord"), host.enqueue);
  assert.deepEqual(host.queue.map(item => item.task), ["sync"]);
  await host.drain();
  assert.deepEqual(host.queue.map(item => [item.task, item.delay]), [["sync", 45]]);
  await host.drain({ late: true });
  assert.equal(asked, 7);
  assert.equal(host.store.size("jobs"), 0);
});

test("server for phones: only signed and fresh data is taken, the Mini App moves on", async () => {
  const { signSync } = require("../src/security/syncSignature");
  await withPhoneServer(async origin => {
    const send = (body, { time = String(Date.now()), secret = SYNC_SECRET, signature } = {}) => fetch(`${origin}/internal/sync`, {
      method: "POST", body, headers: { "x-sync-time": time, "x-sync-signature": signature || signSync({ secret, time, body }) }
    });
    const id = "p".repeat(22);
    const good = JSON.stringify({ presets: [{ id, json: "{\"a\":1}" }, { id: "../x", json: "{}" }, null, { id: "q".repeat(22), json: "[]" }] });
    assert.equal((await send(good, { secret: "y".repeat(40) })).status, 401);
    assert.equal((await send(good, { time: String(Date.now() - 6 * 60 * 1000) })).status, 401);
    assert.equal((await send(good, { signature: "0".repeat(64) })).status, 401);
    assert.equal((await fetch(`${origin}/internal/sync`, { method: "POST", body: good })).status, 401);
    assert.equal((await fetch(`${origin}/api/preset/${id}`)).status, 404);
    assert.equal((await send("not json")).status, 400);
    assert.equal((await send(JSON.stringify({ styles: {} }))).status, 400);
    assert.equal((await send("null")).status, 200);
    assert.equal((await send(good)).status, 200);
    assert.equal((await fetch(`${origin}/api/preset/${id}`)).status, 200);
    assert.equal((await fetch(`${origin}/api/preset/${"q".repeat(22)}`)).status, 404);

    const page = await fetch(`${origin}/?lang=uk&platform=ios`, { redirect: "manual" });
    assert.equal(page.headers.get("location"), "https://app1.tgcloud.ai/?lang=uk&platform=ios");
    assert.equal((await fetch(`${origin}/api/generate`, { method: "POST" })).status, 410);
    assert.equal((await fetch(`${origin}/api/admin/stats`)).status, 410);
    for (const path of ["/script/version", "/health", "/js/widget-themes.js"]) assert.equal((await fetch(origin + path)).status, 200, path);
  });
});

test("server as before: without BOT_HOST=serverless there is no sync address and no redirect", async () => {
  const { createApp } = require("../src/app");
  const server = createApp({ syncSecret: SYNC_SECRET, miniAppUrl: "https://app1.tgcloud.ai" }).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${origin}/internal/sync`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${origin}/`, { redirect: "manual" })).status, 200);
  } finally {
    server.close();
  }
});

test("serverless backup: takes over the pinned copy, then keeps it up to date", async () => {
  const saved = {
    users: [{ id: "77", firstName: "Стара", lang: "uk", platform: "android", firstSeen: "2026-10-01T10:00:00.000Z", lastSeen: "2026-10-02T10:00:00.000Z", visits: 5, configsGenerated: 2 }],
    lastReportAt: 1797800400000, inbox: [], answers: [],
    widgetStyles: [{ id: "77", token: "t".repeat(22), style: null, updatedAt: "2026-10-02T10:00:00.000Z" }]
  };
  const uploads = [];
  const pinned = { message_id: 5, from: { id: 1 }, document: { file_id: "F", file_unique_id: "U", file_name: "student-planner-users.json", file_size: 500 } };
  const host = await createHost({
    answers: {
      getChat: () => ({ id: ADMIN, pinned_message: pinned }),
      getFileContent: () => Buffer.from(JSON.stringify(saved)),
      editMessageMedia: payload => { uploads.push(JSON.parse(Buffer.from(payload.media.media.bytes).toString())); return pinned; }
    }
  });
  await host.run(message(PERSON, "/start"));
  await host.tick(host.enqueue);
  await host.drain();
  assert.deepEqual(host.store.lists.users.map(user => user.id).sort(), [String(PERSON), "77"].sort());
  assert.equal(host.store.lists.styles[0].token, "t".repeat(22));
  assert.deepEqual(uploads.at(-1).users.map(user => user.id).sort(), [String(PERSON), "77"].sort());
  assert.ok(uploads.at(-1).lastReportAt >= saved.lastReportAt);
  assert.equal(host.named("sendDocument").length, 0, "the pinned message is edited, not sent again");
});

test("serverless broadcast: people reached before the move are not sent the message again", async () => {
  const host = await createHost();
  await host.run(message(PERSON, "/start"));
  assert.equal(await host.markEveryoneReached(), 1);
  await host.receive(message(ADMIN, "/broadcast_styles"), host.enqueue);
  await host.drain();
  const texts = host.named("sendMessage").map(call => call.payload.text);
  // Only the admin, who has just come, is still waiting.
  assert.ok(texts.some(text => /Надіслати це повідомлення <b>1<\/b>/.test(text)), texts.at(-1));
});

test("serverless backup: an unreadable or foreign pin is left alone", async () => {
  const host = await createHost({ answers: { getChat: () => ({ id: ADMIN, pinned_message: { message_id: 9, from: { id: ADMIN }, text: "note" } }) } });
  await host.run(message(PERSON, "/start"));
  await host.saveBackup();
  assert.equal(host.named("sendDocument").length + host.named("editMessageMedia").length + host.named("pinChatMessage").length, 0);
  assert.equal(await host.kv.get("backup:due"), 1);
});

const TIMETABLE = {
  profile: { group: "11-А" },
  schedule: {
    activeDays: [1], slots: [{ start: "08:30", end: "09:15" }],
    subjects: [{ name: "Математика" }], timetable: { 1: ["Математика"] }
  }
};
const post = (path, body = {}) => ({ method: "POST", path, body });
const noQueue = async () => { throw new Error("must not be queued"); };

test("serverless Mini App: a new widget is made in the background, once", async () => {
  const host = await createHost();
  const user = from(PERSON);
  const queue = [];
  const enqueue = async (_task, job) => { queue.push(JSON.parse(JSON.stringify(job))); };
  // The page cannot act for somebody else: the signed user counts.
  const request = post("/api/generate", { userId: 7, lang: "uk", platform: "ios", config: TIMETABLE });
  const started = await host.receiveRequest(request, user, enqueue);
  assert.equal(started.status, 202);
  assert.equal((await host.receiveRequest(request, user, enqueue)).status, 409);
  assert.equal(queue.length, 1);
  assert.equal((await host.readJob({ id: started.body.job }, user)).status, 202);

  await host.runRequestJob(queue[0]);
  assert.equal((await host.readJob({ id: started.body.job }, from(421))).status, 202, "nobody else reads the answer");
  const answer = await host.readJob({ id: started.body.job }, user);
  assert.equal(answer.status, 200);
  assert.equal(answer.body.delivered, true);
  const documents = host.named("sendDocument");
  assert.equal(documents.length, 1);
  assert.equal(documents[0].payload.chat_id, PERSON);
  assert.equal(host.store.lists.users[0].id, String(PERSON));
  assert.equal((await host.receiveRequest(request, user, enqueue)).status, 202, "free again after the delivery");
});

test("serverless Mini App: a failed job answers and frees the lock", async () => {
  const host = await createHost();
  const queue = [];
  const enqueue = async (_task, job) => { queue.push(job); };
  const { body } = await host.receiveRequest(post("/api/generate", { config: {} }), from(PERSON), enqueue);
  await host.runRequestJob(queue[0]);
  assert.equal((await host.readJob({ id: body.job }, from(PERSON))).status, 400);
  assert.equal((await host.receiveRequest(post("/api/generate", { config: {} }), from(PERSON), enqueue)).status, 202);
  await assert.rejects(host.receiveRequest(post("/api/admin/test"), from(PERSON), noQueue));
  assert.equal((await host.receiveRequest(post("/api/admin/test"), from(PERSON), enqueue)).status, 202);
});

test("serverless Mini App: session, style and limits work without a server", async () => {
  const host = await createHost();
  const user = from(PERSON);
  assert.equal((await host.receiveRequest(post("/api/session", { platform: "android", lang: "es" }), user, noQueue)).status, 200);
  assert.equal(host.store.lists.users[0].platform, "android");
  const styled = await host.receiveRequest(post("/api/widget-style", { style: { theme: "nord" } }), user, noQueue);
  assert.equal(styled.body.style.theme, "nord");
  assert.equal(host.store.lists.styles[0].style.theme, "nord");
  let last = null;
  for (let i = 0; i < 20; i++) last = await host.receiveRequest(post("/api/widget-style", { style: { theme: "nord" } }), user, noQueue);
  assert.equal(last.status, 429);
});

test("serverless Mini App: admin pages stay closed for others, bad requests are refused", async () => {
  const host = await createHost();
  await host.run(message(PERSON, "/start"));
  const get = path => ({ method: "GET", path });
  for (const path of ["/api/admin/stats", "/api/admin/diag", "/api/admin/inbox", "/api/admin/answers", "/nothing"]) {
    assert.equal((await host.receiveRequest(get(path), from(PERSON), noQueue)).status, 404, path);
  }
  assert.equal((await host.receiveRequest(get("/api/admin/stats"), from(ADMIN), noQueue)).body.total, 1);
  assert.equal((await host.receiveRequest(get("/api/admin/diag"), from(ADMIN), noQueue)).status, 200);
  assert.equal((await host.receiveRequest(get("/api/admin/answers"), from(ADMIN), noQueue)).status, 200);
  assert.equal((await host.receiveRequest(get("/health"), from(PERSON), noQueue)).body.ok, true);
  for (const bad of [null, [], {}, { method: "PUT", path: "/api/session" }, { method: "GET", path: 5 }, { method: "POST", path: "/api/session", body: [] }]) {
    assert.equal((await host.receiveRequest(bad, from(PERSON), noQueue)).status, 400);
  }
  assert.equal((await host.readJob({ id: "../x" }, from(PERSON))).status, 400);
});

test("serverless Mini App: phones are sent to their own server, or to none", async () => {
  for (const [PHONES_URL, linked] of [["https://phones.example", true], ["", false]]) {
    const host = await createHost({ env: { PHONES_URL } });
    const queue = [];
    await host.receiveRequest(post("/api/generate", { config: TIMETABLE }), from(PERSON), async (_task, job) => { queue.push(job); });
    await host.runRequestJob(queue[0]);
    const code = Buffer.from(host.named("sendDocument")[0].payload.document.bytes).toString("utf8");
    assert.equal(code.includes("https://phones.example"), linked);
    assert.equal(code.includes("https://app.example"), false);
  }
});

test("serverless Mini App: the site has all files and the headers of the server", async () => {
  await loadPacked();
  const dist = path.join(__dirname, "..", "serverless", "dist");
  for (const file of ["index.html", "inbox.html", "js/api.js", "js/widget-themes.js"]) assert.ok(fs.existsSync(path.join(dist, file)), file);
  const pictures = fs.readdirSync(path.join(__dirname, "..", "shared", "bg"));
  assert.deepEqual(fs.readdirSync(path.join(dist, "bg")), pictures);
  const settings = fs.readFileSync(path.join(__dirname, "..", "serverless", "tgcloud.jsonc"), "utf8");
  const { createApp } = require("../src/app");
  const server = createApp().listen(0, "127.0.0.1");
  try {
    await new Promise(resolve => server.once("listening", resolve));
    const response = await fetch(`http://127.0.0.1:${server.address().port}/health`);
    assert.ok(settings.includes(response.headers.get("content-security-policy")));
  } finally {
    server.close();
  }
});

test("Mini App requests: plain HTTP on the server, SDK calls with polling on Serverless", async () => {
  const calls = [];
  const answers = [
    { status: 202, body: { ok: true, job: "J" } }, new TypeError("offline"), { status: 202, body: { ok: true, job: "J" } }, { status: 200, body: { ok: true, delivered: true } }
  ];
  const call = (name, input, done) => {
    calls.push({ name, input });
    const next = answers.shift();
    if (next instanceof Error) done(Object.assign(next, { status: 0 }));
    else done(null, next);
  };
  global.window = { Telegram: { WebApp: { initData: "x", Serverless: { call } } }, location: { hostname: "app1.tgcloud.ai", origin: "https://app1.tgcloud.ai" } };
  const realFetch = global.fetch;
  try {
    const { apiFetch } = await import(pathToFileURL(path.join(__dirname, "..", "public", "js", "api.js")).href);
    const response = await apiFetch("/api/generate?a=1", { method: "POST", body: JSON.stringify({ initData: "secret", lang: "uk" }) });
    assert.equal((await response.json()).delivered, true);
    assert.deepEqual(calls[0], { name: "app", input: { method: "POST", path: "/api/generate", query: { a: "1" }, body: { lang: "uk" } } });
    assert.deepEqual(calls[1], { name: "job", input: { id: "J" } });
    answers.push(new TypeError("offline"));
    await assert.rejects(apiFetch("/api/session"), TypeError);

    global.window.location.hostname = "planner.example";
    global.fetch = async url => ({ ok: true, url });
    assert.equal((await apiFetch("/api/session")).url, "/api/session");
  } finally {
    global.fetch = realFetch;
    delete global.window;
  }
});

test("serverless shims: hashes, base64 and buffers match Node", async () => {
  const shims = await serverless("tgcloud/lib/node-shims.js");
  const nodeCrypto = require("node:crypto");
  for (const text of ["", "abc", "я".repeat(40), "x".repeat(55), "x".repeat(64), "x".repeat(1000)]) {
    assert.equal(shims.crypto.createHash("sha256").update(text).digest("hex"), nodeCrypto.createHash("sha256").update(text).digest("hex"));
    for (const secret of ["key", "k".repeat(100)]) {
      assert.equal(shims.crypto.createHmac("sha256", secret).update(text).digest("hex"), nodeCrypto.createHmac("sha256", secret).update(text).digest("hex"));
    }
    for (const encoding of ["hex", "base64", "base64url", "utf8"]) {
      const encoded = Buffer.from(text).toString(encoding);
      assert.equal(shims.Buffer.from(text).toString(encoding), encoded);
      assert.equal(shims.Buffer.from(encoded, encoding).toString(), text);
    }
  }
  assert.equal(shims.crypto.randomBytes(16).length, 16);
});

test("serverless: a run that waits for nothing real ends with an error", async () => {
  const { createScheduler } = await serverless("tgcloud/lib/settle.js");
  const scheduler = createScheduler();
  await assert.rejects(scheduler.settle(new Promise(() => {})), /never comes/);
  const order = [];
  const sleep = ms => new Promise(resolve => scheduler.setTimeout(resolve, ms));
  const work = async () => { await sleep(1000); order.push("slept"); };
  scheduler.track(new Promise(resolve => setTimeout(() => { order.push("request"); resolve(); }, 20)));
  await scheduler.settle(work());
  assert.deepEqual(order, ["request", "slept"]);
});

test("serverless store: saves only changes and keeps those of a parallel run", { skip: !sqlite }, async () => {
  const { store: { createStore } } = await loadPacked();
  const database = new sqlite.DatabaseSync(":memory:");
  database.exec("CREATE TABLE records (store TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (store, id))");
  const store = createStore({
    all: async (query, params) => database.prepare(query).all(params),
    run: async (query, params) => ({ rowsAffected: Number(database.prepare(query).run(params).changes) })
  });
  await store.saveChanges("users", [], [{ id: "42", lang: "uk", visits: 1 }, { id: "421", lang: "en" }]);
  await store.saveChanges("inbox", [], [{ id: "42-5", q: "a" }, { id: "421-6", q: "b" }]);
  assert.deepEqual((await store.readOwn("users", 42)).map(item => item.id), ["42"]);
  assert.deepEqual((await store.readOwn("inbox", 42)).map(item => item.id), ["42-5"]);

  const seen = await store.readOwn("users", 42);
  await store.saveChanges("users", seen, [{ ...seen[0], lang: "es" }]);
  await store.saveChanges("users", seen, [{ ...seen[0], visits: 2 }]);
  assert.deepEqual(await store.readOwn("users", 42), [{ id: "42", lang: "es", visits: 2 }]);
  assert.equal((await store.readAll("users")).length, 2);
  assert.equal(await store.claim("jobs", "j1", { n: 1 }), true);
  assert.equal(await store.claim("jobs", "j1", { n: 2 }), false);
  await store.put("jobs", "j1", { n: 3 });
  assert.deepEqual(await store.get("jobs", "j1"), { n: 3 });
  assert.deepEqual(await store.entries("jobs"), [{ id: "j1", value: { n: 3 } }]);
  assert.equal(await store.remove("jobs", "j1"), true);
  assert.equal(await store.remove("jobs", "j1"), false);
  assert.equal(await store.get("jobs", "j1"), null);
  for (const id of ["-100-1", "-100-2", "-1001-3"]) await store.put("parts", id, { id });
  assert.equal(await store.removeOwn("parts", -100), 2);
  assert.equal((await store.entries("parts")).length, 1);
  await store.saveChanges("users", await store.readOwn("users", 42), []);
  assert.deepEqual((await store.readAll("users")).map(item => item.id), ["421"]);
});

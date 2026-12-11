"use strict";

// Tests for the Mini App developer tools core (public/js/devtools-core.js).
const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const core = require("../public/js/devtools-core.js");

const FAKE_BOT_TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijkl";
const FAKE_HASH = "a".repeat(64);

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get length() { return Object.keys(data).length; },
    key: index => Object.keys(data)[index] ?? null,
    getItem: key => (Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    removeItem: key => { delete data[key]; }
  };
}

function fakeDocument() {
  return { documentElement: { dataset: {} } };
}

function fakeWindow({ fetchImpl } = {}) {
  const listeners = {};
  const calls = { error: [], warn: [] };
  return {
    calls,
    listeners,
    location: { href: "https://app.example/index.html" },
    console: {
      error: (...args) => calls.error.push(args),
      warn: (...args) => calls.warn.push(args)
    },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fetch: fetchImpl || (async () => ({ ok: true, status: 200 }))
  };
}

describe("redaction", () => {
  it("masks bot tokens, initData, hashes and bearer tokens in text", () => {
    const text = core.redactString(
      `token ${FAKE_BOT_TOKEN} url /x?initData=user%3D1&hash=${FAKE_HASH} #tgWebAppData=abc Bearer abcdefghijklmnop123`
    );
    assert.ok(!text.includes(FAKE_BOT_TOKEN));
    assert.ok(!text.includes(FAKE_HASH));
    assert.ok(!text.includes("user%3D1"));
    assert.ok(!text.includes("abcdefghijklmnop123"));
    assert.ok(!text.includes("tgWebAppData=abc"));
  });

  it("drops secret keys and masks personal data deeply", () => {
    const result = core.redact({
      botToken: FAKE_BOT_TOKEN,
      initData: "query_id=1",
      nested: { hash: FAKE_HASH, name: "Olena", birthday: "2008-01-02", keep: 7, list: [{ apiKey: "k" }] }
    });
    assert.equal(result.botToken, "[redacted]");
    assert.equal(result.initData, "[redacted]");
    assert.equal(result.nested.hash, "[redacted]");
    assert.equal(result.nested.name, "[personal]");
    assert.equal(result.nested.birthday, "[personal]");
    assert.equal(result.nested.keep, 7);
    assert.equal(result.nested.list[0].apiKey, "[redacted]");
  });

  it("sanitizeUrl keeps the path, masks query values and drops the fragment", () => {
    const base = "https://app.example/index.html";
    assert.equal(core.sanitizeUrl("/api/admin/stats?userId=42", base), "/api/admin/stats?userId=…");
    assert.equal(core.sanitizeUrl(`/?x=1#tgWebAppData=${FAKE_HASH}`, base), "/?x=…");
    assert.equal(core.sanitizeUrl("https://other.example/a?b=c", base), "https://other.example/a?b=…");
    assert.equal(core.sanitizeUrl(null, base), "/index.html");
  });
});

describe("log store", () => {
  it("keeps a bounded ring buffer and notifies subscribers", () => {
    const store = core.createLogStore({ limit: 3 });
    let notified = 0;
    const unsubscribe = store.subscribe(() => { notified += 1; });
    for (let i = 0; i < 5; i++) store.add({ level: "info", kind: "event", message: `m${i}` });
    assert.deepEqual(store.list().map(entry => entry.message), ["m2", "m3", "m4"]);
    assert.equal(notified, 5);
    unsubscribe();
    store.clear();
    assert.equal(store.size, 0);
    assert.equal(notified, 5);
  });

  it("normalizes unknown levels/kinds and redacts messages", () => {
    const store = core.createLogStore();
    store.add({ level: "boom", kind: "weird", message: `leak ${FAKE_BOT_TOKEN}` });
    const [entry] = store.list();
    assert.equal(entry.level, "info");
    assert.equal(entry.kind, "event");
    assert.ok(!entry.message.includes(FAKE_BOT_TOKEN));
  });

  it("a throwing subscriber does not break logging", () => {
    const store = core.createLogStore();
    store.subscribe(() => { throw new Error("listener"); });
    store.add({ message: "ok" });
    assert.equal(store.size, 1);
  });

  it("filters by level, kind and text", () => {
    const entries = [
      { level: "info", kind: "net", message: "GET /health → 200" },
      { level: "error", kind: "console", message: "Boom" },
      { level: "warn", kind: "net", message: "POST /api/session → 429" }
    ];
    assert.equal(core.filterLogs(entries, { level: "errors" }).length, 2);
    assert.equal(core.filterLogs(entries, { level: "net" }).length, 2);
    assert.equal(core.filterLogs(entries, { text: "boom" }).length, 1);
    assert.equal(core.filterLogs(entries, { level: "net", text: "session" }).length, 1);
    assert.match(core.formatLogs(entries), /ERROR \[console\] Boom/);
  });
});

describe("hooks", () => {
  it("captures console.error/warn and still calls the original", () => {
    const win = fakeWindow();
    const store = core.createLogStore();
    assert.equal(core.install(win, store), true);
    assert.equal(core.install(win, store), false, "install is idempotent");
    win.console.error("Failed", new Error("bad thing"));
    win.console.warn("careful");
    assert.equal(win.calls.error.length, 1);
    assert.equal(win.calls.warn.length, 1);
    const messages = store.list().map(entry => `${entry.level}:${entry.message}`);
    assert.ok(messages.includes("error:Failed Error: bad thing"));
    assert.ok(messages.includes("warn:careful"));
  });

  it("does not recurse when the logger itself triggers console.error", () => {
    const win = fakeWindow();
    const store = core.createLogStore();
    core.install(win, store);
    // A subscriber that logs on every change would loop forever without the guard.
    store.subscribe(() => win.console.error("from listener"));
    win.console.error("first");
    assert.equal(store.size, 1);
    assert.equal(win.calls.error.length, 2, "both calls still reach the real console");
  });

  it("does not recurse when formatting an argument calls console.error", () => {
    const win = fakeWindow();
    const store = core.createLogStore();
    core.install(win, store);
    const tricky = { toJSON() { win.console.error("inside toJSON"); return { ok: true }; } };
    win.console.error(tricky);
    assert.equal(store.size, 1);
  });

  it("logs fetch results without query values, headers or bodies", async () => {
    const win = fakeWindow({ fetchImpl: async () => ({ ok: false, status: 404 }) });
    const store = core.createLogStore();
    core.install(win, store);
    const response = await win.fetch("/api/admin/stats?userId=42", {
      headers: { "x-telegram-init-data": `hash=${FAKE_HASH}` },
      body: JSON.stringify({ initData: "secret" })
    });
    assert.equal(response.status, 404);
    const [entry] = store.list();
    assert.equal(entry.kind, "net");
    assert.equal(entry.level, "warn");
    assert.match(entry.message, /^GET \/api\/admin\/stats\?userId=… → 404/);
    assert.ok(!entry.message.includes("42"));
    assert.ok(!entry.message.includes(FAKE_HASH));
  });

  it("logs network failures and rethrows them", async () => {
    const failure = new TypeError("Failed to fetch");
    const win = fakeWindow({ fetchImpl: async () => { throw failure; } });
    const store = core.createLogStore();
    core.install(win, store);
    await assert.rejects(win.fetch("/health", { method: "post" }), failure);
    assert.match(store.list()[0].message, /^POST \/health ✕ TypeError/);
  });

  it("delays requests when the slow network flag is on", async () => {
    const win = fakeWindow();
    const store = core.createLogStore();
    const waits = [];
    core.install(win, store, { getFlags: () => ({ slowNet: true }), delay: async ms => { waits.push(ms); } });
    await win.fetch("/health");
    assert.deepEqual(waits, [core.SLOW_NET_MS]);
    assert.match(store.list()[0].message, /\(slow\)$/);
  });

  it("records global errors and unhandled rejections", () => {
    const win = fakeWindow();
    const store = core.createLogStore();
    core.install(win, store);
    win.listeners.error({ message: "x is not defined", filename: "https://app.example/js/app.js?v=1", lineno: 9 });
    win.listeners.unhandledrejection({ reason: new Error("nope") });
    const messages = store.list().map(entry => entry.message);
    assert.ok(messages.includes("x is not defined (/js/app.js?v=…:9)"));
    assert.ok(messages.includes("Unhandled rejection: Error: nope"));
  });
});

describe("feature flags", () => {
  it("normalizes, persists and removes the key when all flags are off", () => {
    const storage = memoryStorage();
    assert.deepEqual(core.loadFlags(storage), core.FLAG_DEFAULTS);
    core.saveFlags(storage, { grid: true, outlines: "yes", bogus: true });
    assert.deepEqual(JSON.parse(storage.data[core.FLAGS_KEY]), { grid: true, outlines: false, slowNet: false });
    core.saveFlags(storage, { grid: false });
    assert.equal(storage.data[core.FLAGS_KEY], undefined);
  });

  it("survives corrupt JSON", () => {
    assert.deepEqual(core.loadFlags(memoryStorage({ [core.FLAGS_KEY]: "{oops" })), core.FLAG_DEFAULTS);
  });

  it("sets overlay attributes and the reminder badge only while a flag is on", () => {
    const doc = fakeDocument();
    core.applyFlags({ grid: true, outlines: false, slowNet: true }, doc);
    const ds = doc.documentElement.dataset;
    assert.equal(ds.spDevGrid, "on");
    assert.equal(ds.spDevOutlines, undefined);
    assert.equal(ds.spDevSlowNet, "on");
    assert.match(ds.spDevFlags, /grid · slow net/);
    core.applyFlags(core.FLAG_DEFAULTS, doc);
    assert.equal(ds.spDevGrid, undefined);
    assert.equal(ds.spDevFlags, undefined);
  });
});

describe("storage inspector", () => {
  it("lists keys with sizes and clears only app keys", () => {
    const storage = memoryStorage({ sp_appearance_v1: "{}", sp_devflags_v1: "{}", __telegram__initParams: "x" });
    const list = core.listStorage(storage);
    assert.deepEqual(list.map(item => item.key), ["__telegram__initParams", "sp_appearance_v1", "sp_devflags_v1"]);
    assert.equal(list[1].bytes, ("sp_appearance_v1".length + 2) * 2);
    assert.equal(core.storageBytes(storage), list.reduce((sum, item) => sum + item.bytes, 0));
    assert.equal(core.clearAppKeys(storage), 2);
    assert.deepEqual(Object.keys(storage.data), ["__telegram__initParams"]);
  });

  it("previews values redacted", () => {
    const storage = memoryStorage({
      tg: `tgWebAppData=user&hash=${FAKE_HASH}`,
      json: JSON.stringify({ token: FAKE_BOT_TOKEN, theme: "dark" })
    });
    assert.ok(!core.previewValue(storage, "tg").includes(FAKE_HASH));
    const json = core.previewValue(storage, "json");
    assert.ok(!json.includes(FAKE_BOT_TOKEN));
    assert.match(json, /dark/);
  });

  it("formats byte sizes", () => {
    assert.equal(core.formatBytes(512), "512 B");
    assert.equal(core.formatBytes(2048), "2.0 KB");
    assert.equal(core.formatBytes(3 * 1024 * 1024), "3.0 MB");
  });
});

describe("mock data", () => {
  it("builds a complete schedule that references only existing subjects", () => {
    const mock = core.buildMockState(["#111111", "#222222"]);
    const ids = new Set(mock.subjects.map(subject => subject.id));
    assert.equal(mock.subjects.length, 8);
    for (const week of [1, 2]) {
      for (let day = 0; day <= 6; day++) {
        const list = mock.timetables[week][day];
        assert.equal(list.length, mock.activeDays.includes(day) ? mock.globalCount : 0);
        for (const id of list) assert.ok(ids.has(id));
      }
    }
    assert.equal(mock.subjects[1].color, "#222222");
  });
});

describe("diagnostic report", () => {
  it("contains no secrets or personal data", () => {
    const store = core.createLogStore();
    store.add({ level: "error", kind: "net", message: `GET /x?hash=${FAKE_HASH}` });
    const report = core.buildReport({
      build: { version: "1.0.0" },
      device: { platform: "android", initData: "query_id=1&hash=abc" },
      server: { botConfigured: true, token: FAKE_BOT_TOKEN },
      flags: { grid: true },
      storage: { local: [{ key: "sp_appearance_v1", bytes: 10 }] },
      state: { name: "Olena", birthday: "2008-01-02", group: "10-A", subjects: [{}, {}], activeDays: [1, 2], sameCounts: true, globalCount: 6, timetables: { 1: { 1: ["a", null] } } },
      logs: store.list()
    });
    const text = core.reportText(report);
    for (const secret of [FAKE_BOT_TOKEN, FAKE_HASH, "query_id=1", "Olena", "2008-01-02", "10-A"]) {
      assert.ok(!text.includes(secret), `report leaks ${secret}`);
    }
    assert.equal(report.state.subjects, 2);
    assert.equal(report.state.filledSlots, 1);
    assert.equal(report.state.hasName, true);
    assert.equal(report.flags.grid, true);
    assert.equal(report.logs.length, 1);
  });
});

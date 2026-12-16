"use strict";

// The builder keeps an unfinished timetable as a draft: on this device and in
// the person's Telegram cloud, so it can be continued later or on another phone.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

// The builder scripts are ES modules: a copy marked as such is imported. The
// cleanup is registered here, not inside a test, so it runs after all of them.
const publicCopy = fs.mkdtempSync(path.join(os.tmpdir(), "sp-draft-"));
fs.cpSync(path.join(__dirname, "..", "public", "js"), publicCopy, { recursive: true });
fs.writeFileSync(path.join(publicCopy, "package.json"), JSON.stringify({ type: "module" }));
test.after(() => fs.rmSync(publicCopy, { recursive: true, force: true }));

function importPublic(file) {
  return import(pathToFileURL(path.join(publicCopy, file)).href);
}

const NOW = Date.UTC(2026, 11, 16, 12, 0);

function config(extra = {}) {
  return {
    schemaVersion: 3,
    profile: { group: "10-А", name: "", birthday: "", defaultRoom: "" },
    schedule: {
      activeDays: [1, 2, 3, 4, 5],
      slots: [{ slot: 1, start: "08:30", end: "09:15" }],
      breaks: [],
      subjects: [{ id: "subj_1", name: "Математика", color: "#38BDF8" }],
      timetable: { 1: ["subj_1"] },
      timetableB: {},
      alternatingWeeks: false,
      vacations: [{ from: "2026-12-28", to: "2027-01-11", name: "Зимові" }],
      overrides: {}
    },
    settings: { language: "uk" },
    ...extra
  };
}

function emptyConfig() {
  const value = config();
  value.profile.group = "";
  value.schedule.subjects = [];
  value.schedule.timetable = { 1: [null] };
  value.schedule.vacations = [];
  return value;
}

function memoryStorage() {
  const data = new Map();
  return {
    data,
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key)
  };
}

// The callback API of Telegram.WebApp.CloudStorage (Bot API 6.9+).
function fakeCloud({ failTimes = 0, hang = false } = {}) {
  const data = new Map();
  const calls = [];
  let failures = failTimes;
  const reply = (callback, value) => {
    if (hang) return;
    setImmediate(() => {
      if (failures > 0) {
        failures--;
        callback(new Error("STORAGE_UNAVAILABLE"));
        return;
      }
      callback(null, value());
    });
  };
  return {
    data,
    calls,
    setItem(key, value, callback) {
      calls.push(["setItem", key]);
      assert.match(key, /^[A-Za-z0-9_-]{1,128}$/);
      assert.ok(String(value).length <= 4096, `value for ${key} is ${String(value).length} characters`);
      reply(callback, () => { data.set(key, String(value)); return true; });
    },
    getItem(key, callback) {
      calls.push(["getItem", key]);
      reply(callback, () => (data.has(key) ? data.get(key) : ""));
    },
    getItems(keys, callback) {
      calls.push(["getItems", keys.length]);
      reply(callback, () => Object.fromEntries(keys.map(key => [key, data.has(key) ? data.get(key) : ""])));
    },
    getKeys(callback) {
      calls.push(["getKeys"]);
      reply(callback, () => [...data.keys()]);
    },
    removeItems(keys, callback) {
      calls.push(["removeItems", keys.length]);
      reply(callback, () => { keys.forEach(key => data.delete(key)); return true; });
    }
  };
}

test("draft: a saved draft reads back the same; broken, foreign or old ones are ignored", async () => {
  const { makeDraft, encodeDraft, decodeDraft, MAX_AGE_MS } = await importPublic("draft-core.js");
  const draft = makeDraft(config(), { step: 3, sameCounts: false, globalCount: 6, dayCounts: { 1: 5 }, gradeEntries: "8, 9" }, { savedAt: NOW });
  const text = encodeDraft(draft);
  assert.match(text, /^SP1:[A-Za-z0-9_-]+$/, "plain ASCII, so it fits CloudStorage");
  assert.deepEqual(decodeDraft(text, NOW), draft);
  for (const broken of ["", null, "SP1:%%%", "SP1:e30", encodeDraft({ ...draft, v: 99 }),
    encodeDraft({ ...draft, config: { schedule: { slots: [] } } }), encodeDraft({ ...draft, savedAt: "yesterday" })]) {
    assert.equal(decodeDraft(broken, NOW), null, String(broken).slice(0, 30));
  }
  assert.equal(decodeDraft(text, NOW + MAX_AGE_MS + 1), null, "too old to offer");
});

test("draft: only the step and counts the timetable cannot hold are kept beside it, within limits", async () => {
  const { makeDraft } = await importPublic("draft-core.js");
  const draft = makeDraft(config(), {
    step: 9, sameCounts: "yes", globalCount: 40, dayCounts: { 1: 3, 2: 99, 9: 4, x: 2 }, gradeEntries: "8".repeat(500), lang: "uk"
  }, { savedAt: NOW });
  assert.deepEqual(draft.extras, { step: 5, sameCounts: true, globalCount: 12, dayCounts: { 1: 3, 2: 12 }, gradeEntries: "8".repeat(200) });
});

test("draft: an empty wizard is not worth keeping", async () => {
  const { hasContent } = await importPublic("draft-core.js");
  assert.equal(hasContent(emptyConfig()), false);
  assert.equal(hasContent(config()), true);
  const onlyGroup = emptyConfig();
  onlyGroup.profile.group = "7-Б";
  assert.equal(hasContent(onlyGroup), true);
  assert.equal(hasContent(null), false);
});

test("draft: big drafts are split into CloudStorage-sized parts and checked when joined", async () => {
  const { toCloudItems, fromCloudItems, staleChunkKeys, CHUNK_SIZE, MAX_CHUNKS } = await importPublic("draft-core.js");
  const text = "SP1:" + "a".repeat(CHUNK_SIZE * 2 + 10);
  const items = toCloudItems(text, NOW);
  assert.deepEqual(items.chunks.map(([key]) => key), ["draft_0", "draft_1", "draft_2"]);
  assert.ok(items.chunks.every(([, value]) => value.length <= CHUNK_SIZE));
  const values = Object.fromEntries(items.chunks);
  assert.equal(fromCloudItems(items.meta, values), text);
  assert.equal(fromCloudItems(items.meta, { ...values, draft_1: "b" + values.draft_1.slice(1) }), null, "changed part");
  assert.equal(fromCloudItems(items.meta, { ...values, draft_2: "" }), null, "missing part");
  assert.equal(fromCloudItems("{not json", values), null);
  assert.equal(toCloudItems("SP1:" + "a".repeat(CHUNK_SIZE * MAX_CHUNKS + 1), NOW), null, "too big for the cloud");
  assert.deepEqual(staleChunkKeys(["draft_meta", "draft_0", "draft_1", "draft_7", "other", "draft_x"], 1), ["draft_1", "draft_7"]);
});

test("draft store: saves on the device at once and in the cloud a moment later", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft, LOCAL_KEY } = await importPublic("draft-core.js");
  const storage = memoryStorage();
  const cloud = fakeCloud();
  const store = createDraftStore({ storage, cloud, cloudDelayMs: 0, now: () => NOW });
  const draft = makeDraft(config(), { step: 2 }, { savedAt: NOW });
  assert.equal(store.save(draft), true);
  assert.ok(storage.getItem(LOCAL_KEY), "written on the device right away");
  assert.equal(store.save(draft), false, "the same draft is not written twice");
  await store.flush();
  assert.ok(cloud.data.has("draft_meta") && cloud.data.has("draft_0"));
  // Another phone with an empty device storage gets the cloud copy.
  const other = createDraftStore({ storage: memoryStorage(), cloud, cloudDelayMs: 0, now: () => NOW });
  assert.deepEqual(await other.load(), draft);
});

test("draft store: a shorter draft removes the cloud parts it no longer needs", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft } = await importPublic("draft-core.js");
  const cloud = fakeCloud();
  const store = createDraftStore({ storage: memoryStorage(), cloud, cloudDelayMs: 0, now: () => NOW });
  const big = config();
  big.schedule.subjects = Array.from({ length: 40 }, (_, i) => ({ id: `subj_${i}`, name: `Предмет номер ${i} з довгою назвою`, note: "x".repeat(150) }));
  store.save(makeDraft(big, {}, { savedAt: NOW }));
  await store.flush();
  const parts = [...cloud.data.keys()].filter(key => /^draft_\d+$/.test(key)).length;
  assert.ok(parts > 1, `big draft uses ${parts} parts`);
  store.save(makeDraft(config(), {}, { savedAt: NOW + 1000 }));
  await store.flush();
  assert.deepEqual([...cloud.data.keys()].sort(), ["draft_0", "draft_meta"]);
});

test("draft store: the newest copy wins, wherever it is", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft, encodeDraft, LOCAL_KEY } = await importPublic("draft-core.js");
  const storage = memoryStorage();
  const cloud = fakeCloud();
  const older = makeDraft(config(), { step: 1 }, { savedAt: NOW - 60000 });
  const newer = makeDraft(config(), { step: 4 }, { savedAt: NOW });
  const writer = createDraftStore({ storage: memoryStorage(), cloud, cloudDelayMs: 0, now: () => NOW });
  writer.save(newer);
  await writer.flush();
  storage.setItem(LOCAL_KEY, encodeDraft(older));
  const store = createDraftStore({ storage, cloud, cloudDelayMs: 0, now: () => NOW });
  assert.equal((await store.load()).extras.step, 4);
});

test("draft store: cloud trouble never loses the device copy and is retried a few times", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft } = await importPublic("draft-core.js");
  const storage = memoryStorage();
  const cloud = fakeCloud({ failTimes: 2 });
  const store = createDraftStore({ storage, cloud, cloudDelayMs: 0, retryDelaysMs: [0, 0], now: () => NOW });
  const draft = makeDraft(config(), { step: 2 }, { savedAt: NOW });
  store.save(draft);
  await store.flush();
  assert.ok(cloud.data.has("draft_meta"), "saved after two failed tries");

  const broken = fakeCloud({ failTimes: 100 });
  const local = memoryStorage();
  const offline = createDraftStore({ storage: local, cloud: broken, cloudDelayMs: 0, retryDelaysMs: [0, 0], now: () => NOW });
  offline.save(draft);
  await offline.flush();
  assert.ok(broken.calls.filter(([name]) => name === "setItem").length <= 3, "bounded retries");
  assert.deepEqual(await offline.load(), draft);
});

test("draft store: a cloud that never answers does not block opening the builder", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft, encodeDraft, LOCAL_KEY } = await importPublic("draft-core.js");
  const storage = memoryStorage();
  const draft = makeDraft(config(), { step: 2 }, { savedAt: NOW });
  storage.setItem(LOCAL_KEY, encodeDraft(draft));
  const store = createDraftStore({ storage, cloud: fakeCloud({ hang: true }), timeoutMs: 20, now: () => NOW });
  assert.deepEqual(await store.load(), draft);
  // Without Telegram there is no cloud at all.
  const plain = createDraftStore({ storage, cloud: null, now: () => NOW });
  assert.deepEqual(await plain.load(), draft);
});

test("draft store: starting over removes the draft everywhere", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft, LOCAL_KEY } = await importPublic("draft-core.js");
  const storage = memoryStorage();
  const cloud = fakeCloud();
  cloud.data.set("theme", "dark");
  const store = createDraftStore({ storage, cloud, cloudDelayMs: 0, now: () => NOW });
  store.save(makeDraft(config(), {}, { savedAt: NOW }));
  await store.flush();
  await store.clear();
  assert.equal(storage.getItem(LOCAL_KEY), null);
  assert.deepEqual([...cloud.data.keys()], ["theme"], "other keys stay");
  assert.equal(await store.load(), null);
});

test("draft store: what is typed right after starting over is not removed with the old draft", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft } = await importPublic("draft-core.js");
  const cloud = fakeCloud();
  const store = createDraftStore({ storage: memoryStorage(), cloud, cloudDelayMs: 0, now: () => NOW });
  store.save(makeDraft(config(), {}, { savedAt: NOW - 60000 }));
  const writingOld = store.flush();
  const clearing = store.clear();
  const fresh = config();
  fresh.profile.group = "5-Д";
  store.save(makeDraft(fresh, { step: 1 }, { savedAt: NOW }));
  await Promise.all([writingOld, clearing, store.flush()]);
  const otherPhone = createDraftStore({ storage: memoryStorage(), cloud, cloudDelayMs: 0, now: () => NOW });
  const loaded = await otherPhone.load();
  assert.equal(loaded && loaded.config.profile.group, "5-Д");
});

test("draft store: a device without storage still works", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft } = await importPublic("draft-core.js");
  const throwing = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("QuotaExceededError"); }, removeItem() {} };
  const store = createDraftStore({ storage: throwing, cloud: null, now: () => NOW });
  assert.equal(store.save(makeDraft(config(), {}, { savedAt: NOW })), true);
  assert.equal(await store.load(), null);
  await store.clear();
});

test("my timetable: kept under its own keys, so it and the draft never touch each other", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft, MY_TIMETABLE_KEYS } = await importPublic("draft-core.js");
  const storage = memoryStorage();
  const cloud = fakeCloud();
  const options = { cloud, cloudDelayMs: 0, now: () => NOW };
  const drafts = createDraftStore({ storage, ...options });
  const mine = createDraftStore({ storage, keys: MY_TIMETABLE_KEYS, maxAgeMs: Infinity, ...options });
  // A draft in several cloud parts: saving a short timetable must not take any away.
  const big = config();
  big.schedule.subjects = Array.from({ length: 40 }, (_, i) => ({ id: `subj_${i}`, name: `Предмет номер ${i} з довгою назвою`, note: "x".repeat(150) }));
  drafts.save(makeDraft(big, { step: 4 }, { savedAt: NOW }));
  await drafts.flush();
  const own = config();
  own.profile.group = "Мій-1";
  mine.save(makeDraft(own, { sameCounts: false, dayCounts: { 1: 1 } }, { savedAt: NOW }));
  await mine.flush();

  const otherPhone = keys => createDraftStore({ storage: memoryStorage(), keys, maxAgeMs: Infinity, ...options });
  assert.equal((await otherPhone(undefined).load()).config.schedule.subjects.length, 40, "the draft is whole");
  assert.equal((await otherPhone(MY_TIMETABLE_KEYS).load()).config.profile.group, "Мій-1");

  // Starting the draft over leaves the saved timetable, and forgetting it leaves the draft.
  await drafts.clear();
  assert.equal((await otherPhone(MY_TIMETABLE_KEYS).load()).config.profile.group, "Мій-1");
  assert.equal((await mine.load()).extras.sameCounts, false, "the device copy stays too");
  drafts.save(makeDraft(config(), { step: 3 }, { savedAt: NOW + 1000 }));
  await drafts.flush();
  await mine.clear();
  assert.equal(await mine.load(), null);
  assert.equal(await otherPhone(MY_TIMETABLE_KEYS).load(), null);
  assert.equal((await drafts.load()).extras.step, 3);
});

test("my timetable: does not expire like a draft", async () => {
  const { createDraftStore } = await importPublic("draft.js");
  const { makeDraft, MY_TIMETABLE_KEYS, MAX_AGE_MS } = await importPublic("draft-core.js");
  const yearAgo = NOW - 365 * 24 * 60 * 60 * 1000;
  assert.ok(NOW - yearAgo > MAX_AGE_MS, "a draft this old would be dropped");
  const storage = memoryStorage();
  const mine = createDraftStore({ storage, cloud: null, keys: MY_TIMETABLE_KEYS, maxAgeMs: Infinity, now: () => NOW });
  mine.save(makeDraft(config(), {}, { savedAt: yearAgo }));
  const kept = await mine.load();
  assert.equal(kept && kept.config.profile.group, "10-А");
});

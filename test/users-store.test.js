"use strict";

// The user list kept in memory between reads, fewer writes for repeat messages,
// and the saved language surviving a restart.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-users-store-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");

const users = require("../src/data/users");
const { langForContext } = require("../src/bot/ui");

test.beforeEach(() => {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
  users.userLanguages.clear();
  users.onUsersChanged(null);
});
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const NOW = Date.parse("2027-01-10T10:00:00.000Z");
const person = { id: 501, first_name: "Test", username: "tester" };

test("a repeat message within a minute does not rewrite the list", () => {
  let writes = 0;
  users.onUsersChanged(() => { writes += 1; });
  users.trackUser(person, "uk", "ios", NOW);
  users.trackUser(person, "uk", "ios", NOW + 20 * 1000);
  assert.equal(writes, 1);
  users.trackUser(person, "en", "ios", NOW + 30 * 1000);
  assert.equal(writes, 2, "a changed language is saved at once");
  users.trackUser(person, "en", "ios", NOW + 2 * 60 * 1000);
  assert.equal(writes, 3, "lastSeen moves again after a minute");
  assert.equal(users.readUsers()[0].lastSeen, new Date(NOW + 2 * 60 * 1000).toISOString());
});

test("a brand-new person is always saved", () => {
  users.trackUser({ id: 502 }, "en", "ios", NOW);
  assert.equal(JSON.parse(fs.readFileSync(config.USERS_PATH, "utf8")).length, 1);
});

test("the parsed list is reused until someone else changes the file", () => {
  users.trackUser(person, "uk", "ios", NOW);
  const first = users.readUsers();
  assert.equal(users.readUsers(), first, "same array, no new parse");
  const edited = [{ ...first[0], firstName: "Restored" }, { ...first[0], id: "503" }];
  fs.writeFileSync(config.USERS_PATH, JSON.stringify(edited));
  const again = users.readUsers();
  assert.notEqual(again, first);
  assert.equal(again.length, 2);
  assert.equal(again[0].firstName, "Restored");
});

test("after a restart the saved language wins over the Telegram app language", () => {
  users.trackUser(person, "en", "ios", NOW);
  users.userLanguages.clear(); // what a restart leaves
  const ctx = { from: { id: person.id, language_code: "uk" } };
  assert.equal(langForContext(ctx), "en");
  assert.equal(users.userLanguages.get(person.id), "en", "cached for the next update");
  const stranger = { from: { id: 999, language_code: "ru" } };
  assert.equal(langForContext(stranger), "ru", "a new person gets the app language");
});

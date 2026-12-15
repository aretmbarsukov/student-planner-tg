"use strict";

// The owner's own answers for the AI: storage, the protected API and the backup.
const TEST_BOT_TOKEN = "123456:TEST-TOKEN-ANSWERS";
process.env.BOT_TOKEN = TEST_BOT_TOKEN;
process.env.ADMIN_IDS = "777,42";
process.env.ADMIN_USERNAME = "";
process.env.WEBAPP_URL = "";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-answers-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");

const answers = require("../src/data/answers");
const { createApp } = require("../src/app");

test.beforeEach(() => {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
});
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const add = (topic = "Віджет на Honor не оновлюється", text = "Дозволь автозапуск для Student Planner.") =>
  answers.addAnswer({ topic, text });

// --- Storage ------------------------------------------------------------------

test("an answer is saved with trimmed texts and a stable id", () => {
  const { ok, answer } = add("  Тема  ", "  Відповідь  ");
  assert.equal(ok, true);
  assert.match(answer.id, answers.ANSWER_ID);
  assert.deepEqual(answers.listAnswers().map(item => [item.topic, item.text]), [["Тема", "Відповідь"]]);
});

test("the same answer saved twice, as after a double tap, is stored once", () => {
  const first = add();
  const second = add();
  assert.equal(second.answer.id, first.answer.id);
  assert.equal(answers.listAnswers().length, 1);
});

test("empty, too long or non-text answers are refused", () => {
  for (const bad of [
    { topic: "", text: "x" }, { topic: "x", text: "   " }, { topic: null, text: "x" }, { topic: "x", text: 5 },
    { topic: "я".repeat(answers.MAX_TOPIC_LENGTH + 1), text: "x" }, { topic: "x", text: "я".repeat(answers.MAX_TEXT_LENGTH + 1) }
  ]) {
    assert.deepEqual(answers.addAnswer(bad), { ok: false, error: "invalid" });
  }
  assert.equal(answers.listAnswers().length, 0);
});

test("there is room for a limited number of answers", () => {
  for (let i = 0; i < answers.MAX_ANSWERS; i++) assert.equal(add(`Тема ${i}`).ok, true);
  assert.deepEqual(add("Ще одна"), { ok: false, error: "full" });
  answers.deleteAnswer(answers.listAnswers()[0].id);
  assert.equal(add("Ще одна").ok, true);
});

test("an answer can be changed and deleted; the newest change comes first", () => {
  const first = add("Перша").answer;
  add("Друга");
  assert.equal(answers.editAnswer(first.id, { topic: "Перша", text: "Нова відповідь" }).ok, true);
  assert.deepEqual(answers.listAnswers().map(item => item.text), ["Нова відповідь", "Дозволь автозапуск для Student Planner."]);
  assert.deepEqual(answers.editAnswer("a000000000000", { topic: "x", text: "y" }), { ok: false, error: "not_found" });
  assert.deepEqual(answers.editAnswer(first.id, { topic: "", text: "y" }), { ok: false, error: "invalid" });
  assert.equal(answers.deleteAnswer(first.id), true);
  assert.equal(answers.deleteAnswer(first.id), false);
  assert.deepEqual(answers.listAnswers().map(item => item.topic), ["Друга"]);
});

test("copies are merged by answer, the later change wins and a deletion stays", () => {
  const kept = add("Лишається").answer;
  const removed = add("Видалена").answer;
  const savedBefore = answers.readAnswers();
  answers.editAnswer(kept.id, { topic: "Лишається", text: "Новіша" });
  answers.deleteAnswer(removed.id);
  answers.restoreAnswers(savedBefore);
  assert.deepEqual(answers.listAnswers().map(item => [item.topic, item.text]), [["Лишається", "Новіша"]]);

  answers.restoreAnswers([{ id: "a111111111111", topic: "З копії", text: "Текст", at: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" }]);
  assert.ok(answers.listAnswers().some(item => item.topic === "З копії"));
  for (const damaged of [null, "x", [{ id: "../evil" }], [{ id: "a222222222222", topic: "x" }]]) answers.restoreAnswers(damaged);
  assert.equal(answers.listAnswers().length, 2);
});

test("a change is announced, a restore is not", () => {
  let changes = 0;
  answers.onAnswersChanged(() => { changes += 1; });
  const { answer } = add();
  answers.editAnswer(answer.id, { topic: "x", text: "y" });
  answers.deleteAnswer(answer.id);
  answers.restoreAnswers([]);
  assert.equal(changes, 3);
  answers.onAnswersChanged(null);
});

// --- API ------------------------------------------------------------------------

function signedInitData(user) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify(user), query_id: "AAH" });
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(TEST_BOT_TOKEN).digest();
  params.set("hash", crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex"));
  return params.toString();
}

async function withServer(run) {
  const server = await new Promise(resolve => {
    const started = createApp({ bot: null }).listen(0, "127.0.0.1", () => resolve(started));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const read = (userId = 777) => fetch(`${origin}/api/admin/answers?userId=${userId}`, {
    headers: { "x-telegram-init-data": signedInitData({ id: userId }) }
  });
  const act = (body, userId = 777) => fetch(`${origin}/api/admin/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, initData: signedInitData({ id: userId }), ...body })
  });
  try {
    await run({ origin, read, act });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

test("only the owner can read the answers; the base topics and ready answers come along", () =>
  withServer(async ({ origin, read }) => {
    add();
    assert.equal((await fetch(`${origin}/api/admin/answers?userId=777`)).status, 401);
    for (const userId of [7, 42]) {
      const response = await read(userId);
      assert.equal(response.status, 404);
      assert.doesNotMatch(await response.text(), /Honor/);
    }
    const response = await read();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.deepEqual(body.items.map(item => item.topic), ["Віджет на Honor не оновлюється"]);
    assert.ok(body.topics.some(topic => topic.title === "Проблеми на Android" && topic.phone === "android"));
    assert.ok(body.templates.some(template => /Samsung/.test(template.title) && template.phone === "android"));
    assert.ok(body.templates.every(template => Object.keys(template).sort().join() === "phone,title"), "only the topics");
    assert.deepEqual(body.limits, { answers: answers.MAX_ANSWERS, topic: answers.MAX_TOPIC_LENGTH, text: answers.MAX_TEXT_LENGTH });
  }));

test("the owner adds, changes and deletes answers; others cannot", () =>
  withServer(async ({ act }) => {
    assert.equal((await act({ action: "add", topic: "Тема", text: "Текст" }, 42)).status, 404);
    assert.equal(answers.listAnswers().length, 0);

    const added = await act({ action: "add", topic: "Тема", text: "Текст" });
    assert.equal(added.status, 200);
    const { answer } = await added.json();
    assert.equal((await act({ action: "edit", id: answer.id, topic: "Тема", text: "Інший текст" })).status, 200);
    assert.equal(answers.listAnswers()[0].text, "Інший текст");
    assert.equal((await act({ action: "delete", id: answer.id }, 7)).status, 404);
    assert.equal((await act({ action: "delete", id: answer.id })).status, 200);
    assert.equal(answers.listAnswers().length, 0);
    assert.equal((await act({ action: "delete", id: answer.id })).status, 404);
  }));

test("malformed changes are rejected without side effects", () =>
  withServer(async ({ act }) => {
    for (const body of [
      { action: "drop", topic: "x", text: "y" },
      { action: "add", topic: "", text: "y" },
      { action: "add", topic: { x: 1 }, text: "y" },
      { action: "add", topic: "x", text: "я".repeat(answers.MAX_TEXT_LENGTH + 1) },
      { action: "edit", id: "../../etc", topic: "x", text: "y" },
      { action: "delete", id: 5 }
    ]) {
      assert.equal((await act(body)).status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.equal(answers.listAnswers().length, 0);
  }));

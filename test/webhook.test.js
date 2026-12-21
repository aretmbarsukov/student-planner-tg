"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const express = require("express");
const { Bot } = require("grammy");

const { mountWebhook } = require("../src/app");

const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: "Test",
  username: "test_bot",
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_inline_queries: false
};
const SECRET = "test-secret";
const UPDATE = {
  update_id: 1,
  message: { message_id: 1, date: 0, chat: { id: 1, type: "private" }, from: { id: 1, is_bot: false, first_name: "A" }, text: "hi" }
};

function serve(bot, options) {
  const app = express();
  app.use(express.json());
  mountWebhook(app, bot, { secretToken: SECRET, ...options });
  // Same contract as the last-resort handler in src/app.js.
  // eslint-disable-next-line no-unused-vars
  app.use((_error, _req, res, _next) => res.status(500).json({ ok: false, error: "Internal error" }));
  return new Promise(resolve => {
    const server = app.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function post(port, body = UPDATE, secret = SECRET) {
  return fetch(`http://127.0.0.1:${port}/webhook`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000)
  });
}

test("a slow update answers 200 after the timeout and does not crash the process", async () => {
  let finished = false;
  const bot = new Bot("1:test", { botInfo: BOT_INFO });
  bot.on("message", async () => {
    await new Promise(resolve => setTimeout(resolve, 300));
    finished = true;
  });
  const server = await serve(bot, { timeoutMilliseconds: 50 });
  try {
    const response = await post(server.address().port);
    assert.equal(response.status, 200);
    assert.equal(finished, false, "Telegram gets its answer before the work ends");
    // node:test fails the test on an unhandled rejection; give the old timer time to fire.
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(finished, true, "the update keeps running in the background");
  } finally {
    server.close();
  }
});

test("a failing bot.init becomes a JSON 500 instead of an unhandled rejection", async () => {
  // No botInfo: the first update calls getMe, which a local fake Bot API refuses.
  // 401, not 5xx: grammY retries getMe on server errors.
  const fakeApi = express().use((_req, res) => res.status(401).json({ ok: false, error_code: 401, description: "Unauthorized" }));
  const apiServer = await new Promise(resolve => {
    const server = fakeApi.listen(0, "127.0.0.1", () => resolve(server));
  });
  const bot = new Bot("1:test", { client: { apiRoot: `http://127.0.0.1:${apiServer.address().port}` } });
  const server = await serve(bot, { timeoutMilliseconds: 1000 });
  try {
    const response = await post(server.address().port);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { ok: false, error: "Internal error" });
  } finally {
    server.close();
    apiServer.close();
    apiServer.closeAllConnections();
  }
});

test("a wrong secret token is refused", async () => {
  const bot = new Bot("1:test", { botInfo: BOT_INFO });
  const server = await serve(bot, {});
  try {
    const response = await post(server.address().port, UPDATE, "wrong");
    assert.equal(response.status, 401);
  } finally {
    server.close();
  }
});

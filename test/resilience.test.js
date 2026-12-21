"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createApp } = require("../src/app");
const { BoundedMap } = require("../src/utils/boundedMap");
const { fetchWithRetry } = require("../src/utils/http");

function withServer(run) {
  return new Promise((resolve, reject) => {
    const server = createApp().listen(0, "127.0.0.1", async () => {
      try {
        await run(server.address().port);
        resolve();
      } catch (error) {
        reject(error);
      } finally {
        server.close();
      }
    });
  });
}

test("malformed JSON returns a JSON 400 without a stack trace", () =>
  withServer(async port => {
    const response = await fetch(`http://127.0.0.1:${port}/api/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad"
    });
    assert.equal(response.status, 400);
    assert.match(response.headers.get("content-type"), /application\/json/);
    const text = await response.text();
    assert.deepEqual(JSON.parse(text), { ok: false, error: "Invalid request" });
    assert.ok(!/at .*\(|node_modules/.test(text));
  }));

test("oversized body returns a JSON 413", () =>
  withServer(async port => {
    const response = await fetch(`http://127.0.0.1:${port}/api/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pad: "x".repeat(600 * 1024) })
    });
    assert.equal(response.status, 413);
    assert.equal((await response.json()).ok, false);
  }));

test("BoundedMap evicts the oldest entry and refreshes on get", () => {
  const map = new BoundedMap(2);
  map.set("a", 1);
  map.set("b", 2);
  map.get("a");
  map.set("c", 3);
  assert.deepEqual([...map.keys()], ["a", "c"]);
  assert.throws(() => new BoundedMap(0));
});

test("fetchWithRetry retries transient failures with bounded attempts", async () => {
  let calls = 0;
  const flaky = async () => {
    calls += 1;
    if (calls < 3) return { status: 503 };
    return { status: 200, ok: true };
  };
  const response = await fetchWithRetry("http://x", {}, { retries: 2, baseDelayMs: 1, fetchImpl: flaky });
  assert.equal(response.status, 200);
  assert.equal(calls, 3);

  calls = 0;
  const down = async () => {
    calls += 1;
    throw new Error("network down");
  };
  await assert.rejects(
    fetchWithRetry("http://x", {}, { retries: 1, baseDelayMs: 1, fetchImpl: down }),
    /network down/
  );
  assert.equal(calls, 2);

  calls = 0;
  const notFound = async () => {
    calls += 1;
    return { status: 404 };
  };
  const result = await fetchWithRetry("http://x", {}, { retries: 2, baseDelayMs: 1, fetchImpl: notFound });
  assert.equal(result.status, 404);
  assert.equal(calls, 1);
});

test("a 429 from Telegram is waited out, capped", () => {
  const { retryAfterMs } = require("../src/utils/http");
  assert.equal(retryAfterMs({ error_code: 429, parameters: { retry_after: 7 } }), 7000);
  assert.equal(retryAfterMs({ error_code: 429, parameters: { retry_after: 3600 } }), 60000);
  assert.equal(retryAfterMs({ error_code: 500 }), 0);
  assert.equal(retryAfterMs(null), 0);
});

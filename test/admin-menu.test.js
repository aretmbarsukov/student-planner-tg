"use strict";

// The bot's "🧪 Test mode" menu. Runs in its own process, so the URL set here
// only affects it.
process.env.WEBAPP_URL = "https://planner.example.test";

const assert = require("node:assert/strict");
const test = require("node:test");
const { testKeyboard } = require("../src/bot/ui");

test("the test menu opens the builder on its test panel", () => {
  const buttons = testKeyboard("uk").inline_keyboard.flat();
  const builder = buttons.find(button => button.web_app);
  assert.ok(builder, "a button opens the Mini App");
  const url = new URL(builder.web_app.url);
  assert.equal(url.origin, "https://planner.example.test");
  assert.equal(url.searchParams.get("dev"), "tests");
  assert.equal(url.searchParams.get("lang"), "uk");
  // The old one-tap tests stay.
  assert.ok(buttons.some(button => button.callback_data === "admin:deliver:android"));
});

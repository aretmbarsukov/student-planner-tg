"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { replaceBotMenu, editBotMenuMessage, mainKeyboard } = require("../src/bot/ui");

function fakeApi(overrides = {}) {
  const calls = [];
  const api = {
    calls,
    sendMessage: async (_chatId, text, options) => {
      calls.push({ type: "send", text, options });
      return { message_id: 900 + calls.length };
    },
    editMessageText: async (_chatId, messageId, text, options) => {
      calls.push({ type: "edit", messageId, text, options });
    },
    deleteMessage: async (_chatId, messageId) => {
      calls.push({ type: "delete", messageId });
    },
    ...overrides
  };
  return api;
}

function callbackContext(api, messageId = 42, chatId = 7) {
  return {
    api,
    chat: { id: chatId },
    from: { id: chatId, language_code: "en" },
    callbackQuery: { message: { message_id: messageId } }
  };
}

test("menu navigation edits the message that carried the button", async () => {
  const api = fakeApi();
  const ctx = callbackContext(api);
  await replaceBotMenu(ctx, "Choose an action", { reply_markup: mainKeyboard("en", ctx) });

  assert.equal(api.calls.length, 1);
  assert.equal(api.calls[0].type, "edit");
  assert.equal(api.calls[0].messageId, 42);
});

test("menu navigation sends a new message for commands (no callback)", async () => {
  const api = fakeApi();
  const ctx = { api, chat: { id: 8 }, from: { id: 8, language_code: "en" } };
  await replaceBotMenu(ctx, "Choose an action");

  assert.deepEqual(api.calls.map(call => call.type), ["send"]);
});

test("an uneditable message falls back to delete + send", async () => {
  const api = fakeApi({
    editMessageText: async () => {
      const error = new Error("Bad Request: message can't be edited");
      error.description = "Bad Request: message can't be edited";
      throw error;
    }
  });
  const ctx = callbackContext(api, 55, 9);
  await replaceBotMenu(ctx, "Fallback");

  assert.deepEqual(api.calls.map(call => call.type), ["delete", "send"]);
  assert.equal(api.calls[0].messageId, 55);
});

test("an unchanged message is treated as a successful edit", async () => {
  const api = fakeApi({
    editMessageText: async () => {
      const error = new Error("Bad Request: message is not modified");
      error.description = "Bad Request: message is not modified";
      throw error;
    }
  });
  const ctx = callbackContext(api, 77, 10);
  await replaceBotMenu(ctx, "Same text");

  // No delete, no duplicate send.
  assert.equal(api.calls.length, 0);
});

test("editBotMenuMessage reports failure without throwing", async () => {
  const api = fakeApi({
    editMessageText: async () => {
      throw new Error("Bad Request: message to edit not found");
    }
  });
  const result = await editBotMenuMessage(api, 7, 1, "text", {});
  assert.equal(result, null);
});

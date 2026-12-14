"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { STRINGS, tr } = require("../src/i18n");
const { userPlatforms } = require("../src/data/users");
const { GITHUB_REPO } = require("../src/config");
const { mainKeyboard } = require("../src/bot/ui");

const APK = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), Buffer.alloc(2048)]);
const assetUrl = tag => `https://github.com/${GITHUB_REPO}/releases/download/${tag}/StudentPlanner.apk`;

function release(tag, url = assetUrl(tag)) {
  return { tag_name: tag, assets: [{ name: "StudentPlanner.apk", browser_download_url: url }] };
}

// Fresh module state (release and file_id caches) for every test.
function loadActions() {
  for (const name of ["../src/services/apk", "../src/bot/ui", "../src/bot/actions"]) {
    delete require.cache[require.resolve(name)];
  }
  return { ...require("../src/services/apk"), ...require("../src/bot/actions") };
}

function mockNetwork(t, handlers) {
  const requests = [];
  t.mock.method(globalThis, "fetch", async url => {
    requests.push(String(url));
    const kind = String(url).startsWith("https://api.github.com/") ? "api" : "apk";
    return handlers[kind](String(url));
  });
  for (const method of ["warn", "error"]) t.mock.method(console, method, () => {});
  return requests;
}

const json = data => new Response(JSON.stringify(data), { status: 200 });
const apkFile = () => new Response(APK, { status: 200 });
const notFound = () => new Response("", { status: 404 });

function fakeContext(chatId, overrides = {}) {
  const calls = [];
  const api = {
    sendMessage: async (_chat, text, options) => {
      calls.push({ type: "send", text, options });
      return { message_id: 900 };
    },
    editMessageText: async (_chat, _id, text, options) => calls.push({ type: "edit", text, options }),
    deleteMessage: async () => {},
    sendChatAction: async () => {},
    sendDocument: async (_chat, file, options) => {
      calls.push({ type: "document", file, options });
      return { document: { file_id: `file-${calls.length}` } };
    },
    ...overrides
  };
  return {
    calls,
    api,
    chat: { id: chatId },
    from: { id: chatId, language_code: "uk" },
    callbackQuery: { message: { message_id: 42 } }
  };
}

const buttons = keyboard => keyboard.inline_keyboard.flat();

test("the update button is shown only for Android", () => {
  const ctx = { from: { id: 5001 } };
  const hasUpdate = () => buttons(mainKeyboard("uk", ctx)).some(item => item.callback_data === "apk:update");
  userPlatforms.set(5001, "android");
  assert.equal(hasUpdate(), true);
  userPlatforms.set(5001, "ios");
  assert.equal(hasUpdate(), false);
});

test("update texts exist in every language", () => {
  for (const lang of Object.keys(STRINGS)) {
    for (const key of ["updateApp", "updateBusy", "updateScreen", "updateFailed"]) {
      assert.ok(STRINGS[lang][key], `${lang}.${key}`);
    }
    assert.match(tr(lang, "updateScreen", "1.2.0"), /<b>1\.2\.0<\/b>/);
    assert.doesNotMatch(tr(lang, "updateScreen", null), /null|undefined/);
  }
});

test("only a versioned release with our own APK link is accepted", () => {
  const { parseRelease } = loadActions();
  assert.deepEqual(parseRelease(release("v1.2.0")), { version: "1.2.0", url: assetUrl("v1.2.0") });
  for (const bad of [
    null, {}, [], "text", { tag_name: "v1.2.0" }, { tag_name: "v1.2.0", assets: [null] },
    release("latest-apk"), release("v1.2.0<b>"), release("v1.2.0/../x"),
    release("v1.2.0", "https://evil.com/StudentPlanner.apk"),
    release("v1.2.0", assetUrl("v1.2.0").replace("https:", "http:")),
    release("v1.2.0", "https://github.com/someone/else/releases/download/v1.2.0/StudentPlanner.apk")
  ]) {
    assert.equal(parseRelease(bad), null, JSON.stringify(bad));
  }
});

test("update shows the version, offers the browser link and sends only the APK", async t => {
  const requests = mockNetwork(t, { api: () => json(release("v1.2.0")), apk: apkFile });
  const ctx = fakeContext(6001);
  await loadActions().sendAppUpdate(ctx, "uk");

  assert.deepEqual(ctx.calls.map(call => call.type), ["edit", "document"]);
  assert.match(ctx.calls[0].text, /1\.2\.0/);
  const items = buttons(ctx.calls[0].options.reply_markup);
  assert.equal(items[0].url, assetUrl("v1.2.0"));
  assert.equal(items.at(-1).callback_data, "menu:uk");
  assert.equal(ctx.calls[1].file.filename, "StudentPlanner.apk");
  assert.equal(ctx.calls[1].options.caption, "Student Planner 1.2.0");
  assert.deepEqual(requests.slice(1), [assetUrl("v1.2.0")]);
});

test("an uploaded APK is reused for the same version and replaced after a new release", async t => {
  let tag = "v1.2.0";
  const requests = mockNetwork(t, { api: () => json(release(tag)), apk: apkFile });
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
  const { sendApk } = loadActions();
  const ctx = fakeContext(6002);

  await sendApk(ctx.api, 6002);
  await sendApk(ctx.api, 6002);
  assert.equal(ctx.calls[1].file, "file-1");
  assert.equal(requests.length, 2);

  tag = "v1.2.1";
  t.mock.timers.tick(2 * 60 * 1000);
  await sendApk(ctx.api, 6002);
  assert.equal(ctx.calls[2].file.filename, "StudentPlanner.apk");
  assert.equal(ctx.calls[2].options.caption, "Student Planner 1.2.1");
  assert.equal(requests.at(-1), assetUrl("v1.2.1"));
});

test("a rejected file_id is uploaded again", async t => {
  mockNetwork(t, { api: () => json(release("v1.2.0")), apk: apkFile });
  const { sendApk } = loadActions();
  const ctx = fakeContext(6003);
  await sendApk(ctx.api, 6003);
  const upload = ctx.api.sendDocument;
  ctx.api.sendDocument = async (chat, file, options) => {
    if (typeof file === "string") throw new Error("wrong file identifier");
    return upload(chat, file, options);
  };
  assert.equal(await sendApk(ctx.api, 6003), true);
  assert.equal(ctx.calls.length, 2);
});

test("without release info the rolling build is sent and no version is claimed", async t => {
  const requests = mockNetwork(t, { api: notFound, apk: apkFile });
  const ctx = fakeContext(6004);
  await loadActions().sendAppUpdate(ctx, "en");
  assert.doesNotMatch(ctx.calls[0].text, /Latest version|null/);
  assert.equal(ctx.calls[1].type, "document");
  assert.equal(ctx.calls[1].options.caption, undefined);
  assert.match(requests.at(-1), /\/latest-apk\//);
});

test("a failed download ends with a message, a browser link and a way back", async t => {
  mockNetwork(t, { api: () => json(release("v1.2.0")), apk: () => new Response("<html>", { status: 200 }) });
  const { sendAppUpdate, isApkUpdateRunning } = loadActions();
  const ctx = fakeContext(6005);
  await sendAppUpdate(ctx, "uk");
  const last = ctx.calls.at(-1);
  assert.equal(last.text, tr("uk", "updateFailed"));
  assert.equal(buttons(last.options.reply_markup).length, 2);
  assert.equal(isApkUpdateRunning(6005), false);
});

test("a Telegram upload error is reported to the user", async t => {
  mockNetwork(t, { api: () => json(release("v1.2.0")), apk: apkFile });
  const ctx = fakeContext(6006, { sendDocument: async () => { throw new Error("upload failed"); } });
  await loadActions().sendAppUpdate(ctx, "ru");
  assert.equal(ctx.calls.at(-1).text, tr("ru", "updateFailed"));
});

test("repeated taps send one APK", async t => {
  mockNetwork(t, { api: () => json(release("v1.2.0")), apk: apkFile });
  const { sendAppUpdate } = loadActions();
  const ctx = fakeContext(6007);
  await Promise.all([sendAppUpdate(ctx, "uk"), sendAppUpdate(ctx, "uk")]);
  assert.equal(ctx.calls.filter(call => call.type === "document").length, 1);
});

test("tapping the button answers at once and starts the update", async t => {
  mockNetwork(t, { api: () => json(release("v1.2.0")), apk: apkFile });
  const callbacks = new Map();
  const bot = {
    use() {}, command() {}, on() {}, catch() {},
    callbackQuery: (trigger, handler) => callbacks.set(trigger, handler),
    api: { setMyCommands: async () => {} }
  };
  require("../src/bot/handlers").registerHandlers(bot, { assistant: { isEnabled: () => false } });
  const answers = [];
  const finished = new Promise(resolve => {
    const ctx = fakeContext(6008, { sendDocument: async () => resolve(true) });
    ctx.answerCallbackQuery = async options => answers.push(options);
    const tap = callbacks.get("apk:update");
    tap(ctx).then(() => tap(ctx));
  });
  assert.equal(await finished, true);
  assert.deepEqual(answers, [undefined, { text: tr("uk", "updateBusy") }]);
});

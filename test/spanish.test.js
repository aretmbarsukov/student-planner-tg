"use strict";

// Spanish support in the bot and the Mini App: every text exists and the
// language is picked up from Telegram.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

const { STRINGS, tr, detectLang } = require("../src/i18n");
const { LANGS } = require("../src/config");
const { mainKeyboard } = require("../src/bot/ui");
const { androidInstallText } = require("../src/services/apk");

// The Mini App files are browser ES modules; a copy next to a "type": "module"
// package.json lets Node load them without a module-type warning.
let publicCopy = null;
function importPublic(file) {
  if (!publicCopy) {
    publicCopy = fs.mkdtempSync(path.join(os.tmpdir(), "sp-public-"));
    fs.cpSync(path.join(__dirname, "..", "public", "js"), publicCopy, { recursive: true });
    fs.writeFileSync(path.join(publicCopy, "package.json"), JSON.stringify({ type: "module" }));
    test.after(() => fs.rmSync(publicCopy, { recursive: true, force: true }));
  }
  return import(pathToFileURL(path.join(publicCopy, file)).href);
}

function sameShape(target, source, label) {
  for (const [key, value] of Object.entries(source)) {
    assert.ok(key in target, `${label}: missing ${key}`);
    assert.equal(typeof target[key], typeof value, `${label}: ${key} has the wrong type`);
    if (Array.isArray(value)) assert.equal(target[key].length, value.length, `${label}: ${key} length`);
    else if (value && typeof value === "object") sameShape(target[key], value, `${label}.${key}`);
  }
}

test("Spanish is a supported language and Telegram codes map to it", () => {
  assert.ok(LANGS.includes("es"));
  for (const code of ["es", "es-MX", "ES_es"]) assert.equal(detectLang(code), "es");
  assert.equal(detectLang("pt-BR"), "en");
});

test("the bot has every text in Spanish", () => {
  sameShape(STRINGS.es, STRINGS.en, "bot es");
  assert.match(tr("es", "greeting", "Ana"), /Ana/);
  assert.notEqual(tr("es", "menu"), tr("en", "menu"));
});

test("the main menu offers the Spanish language button", () => {
  const data = mainKeyboard("es").inline_keyboard.flat().map(button => button.callback_data);
  assert.ok(data.includes("lang:es"));
});

test("the Android install text is in Spanish", () => {
  const text = androidInstallText("es", "https://example.com/import?id=1");
  assert.notEqual(text, androidInstallText("en", "https://example.com/import?id=1"));
  assert.match(text, /example\.com/);
});

test("the Mini App has every text in Spanish and detects it", async () => {
  const { T } = await importPublic("i18n.js");
  const { pickLang } = await importPublic("util.js");
  sameShape(T.es, T.en, "miniapp es");
  assert.equal(pickLang("es-AR"), "es");
});

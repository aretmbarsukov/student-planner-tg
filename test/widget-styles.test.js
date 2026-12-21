"use strict";

// user_widget_style: the look kept apart from the timetable. Storage, the API the
// widgets read, the bot's «🎨 Widget look» menu and the saved copy in Telegram.
const TEST_BOT_TOKEN = "123456:TEST-TOKEN-STYLES";
const ORIGIN = "https://planner.test";
process.env.BOT_TOKEN = TEST_BOT_TOKEN;
process.env.WEBAPP_URL = ORIGIN;
process.env.ADMIN_IDS = "";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const config = require("../src/config");
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "planner-styles-"));
config.DATA_DIR = tempDir;
config.USERS_PATH = path.join(tempDir, "users.json");

const styles = require("../src/data/widgetStyles");
const { normalizeConfig } = require("../src/schedule/normalize");
const { nextStyle, describeStyle, tabKeyboard, homeKeyboard, styleLinkUrl } = require("../src/bot/widgetStyle");
const { styleLinks } = require("../src/web/styleLinkPage");
const { createApp } = require("../src/app");

test.beforeEach(() => {
  for (const name of fs.readdirSync(tempDir)) fs.rmSync(path.join(tempDir, name), { force: true });
});
test.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

const CAR = { theme: "auto_blueprint", tweaks: { bgPreset: "porsche_gt3", bgDim: "high" } };

// --- Storage -----------------------------------------------------------------

test("a person's link token is 128-bit, made once and kept", () => {
  const token = styles.ensureStyleToken(42);
  assert.match(token, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(styles.ensureStyleToken("42"), token);
  assert.notEqual(styles.ensureStyleToken(43), token);
  assert.equal(styles.ensureStyleToken("not a user"), null);
});

test("only a known style is saved, with the tweaks cleaned", () => {
  for (const bad of [null, "x", [], { theme: "nope" }, { theme: 5 }, { tweaks: {} }]) {
    assert.deepEqual(styles.saveWidgetStyle(42, bad), { ok: false, error: "invalid_style" });
  }
  assert.deepEqual(styles.saveWidgetStyle("bad", CAR), { ok: false, error: "invalid_user" });
  const saved = styles.saveWidgetStyle(42, { theme: "auto_blueprint", tweaks: { bgPreset: "rocket", bgDim: "max", layout: "x" } });
  assert.equal(saved.ok, true);
  assert.equal(saved.record.style.tweaks.bgPreset, "bmw_m5");
  assert.equal(saved.record.style.tweaks.bgDim, "medium");
  assert.equal(saved.record.style.tweaks.layout, "card");
});

test("saving the same style again, as after a double tap, changes nothing", () => {
  const first = styles.saveWidgetStyle(42, CAR);
  const second = styles.saveWidgetStyle(42, CAR);
  assert.equal(first.changed, true);
  assert.equal(second.changed, false);
  assert.equal(second.record.updatedAt, first.record.updatedAt);
  const third = styles.saveWidgetStyle(42, { ...CAR, tweaks: { ...CAR.tweaks, bgPreset: "amg_g63" } });
  assert.equal(third.changed, true);
  assert.ok(Date.parse(third.record.updatedAt) > Date.parse(first.record.updatedAt));
  assert.equal(third.record.token, first.record.token, "a new style keeps the widget's link");
});

test("a token finds only its own style", () => {
  styles.saveWidgetStyle(42, CAR);
  styles.saveWidgetStyle(43, { theme: "aurora" });
  const token = styles.getWidgetStyle(42).token;
  assert.equal(styles.styleByToken(token).style.tweaks.bgPreset, "porsche_gt3");
  assert.equal(styles.styleByToken(`${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`), null);
  assert.equal(styles.styleByToken("short"), null);
  assert.equal(styles.styleByToken(undefined), null);
});

test("a saved copy is merged: the later change of each person wins", () => {
  styles.saveWidgetStyle(42, CAR);
  const local = styles.getWidgetStyle(42);
  const older = { ...local, style: { theme: "aurora", tweaks: {} }, updatedAt: "2020-01-01T00:00:00.000Z" };
  const other = { id: "44", token: "B".repeat(22), style: { theme: "nord", tweaks: {} }, updatedAt: "2026-01-01T00:00:00.000Z" };
  styles.restoreWidgetStyles([older, other, { id: "x", token: "bad" }, null]);
  assert.equal(styles.getWidgetStyle(42).style.theme, "auto_blueprint");
  assert.equal(styles.getWidgetStyle(44).style.theme, "nord");
  styles.restoreWidgetStyles("not a list");
  assert.equal(styles.readWidgetStyles().length, 2);
});

// --- Config link ----------------------------------------------------------------

test("a timetable carries the style link only with a valid token and an https server", () => {
  const base = { schedule: { timetable: { 1: ["Математика"] } } };
  const withLink = sync => normalizeConfig({ ...base, settings: { styleSync: sync } }, "uk").settings.styleSync;
  assert.deepEqual(withLink({ token: "A".repeat(22), server: ORIGIN }), { token: "A".repeat(22), server: ORIGIN });
  assert.equal(withLink({ token: "A".repeat(22), server: "http://planner.test" }), undefined);
  assert.equal(withLink({ token: "bad", server: ORIGIN }), undefined);
  assert.equal(withLink("x"), undefined);
  assert.equal(normalizeConfig(base, "uk").settings.styleSync, undefined);
});

// --- Bot menu ------------------------------------------------------------------

test("a car button picks the car style with that car and keeps the other tweaks", () => {
  const before = { theme: "aurora", tweaks: { ...styles.sanitizeStyle({ theme: "aurora" }).tweaks, layout: "full" } };
  const next = nextStyle(before, "car", "nissan_gtr");
  assert.equal(next.theme, "auto_blueprint");
  assert.equal(next.tweaks.bgPreset, "nissan_gtr");
  assert.equal(next.tweaks.layout, "full");
  assert.equal(nextStyle(before, "car", "rocket"), null);
  assert.equal(nextStyle(before, "t", "no_such_theme"), null);
  assert.equal(nextStyle(before, "dim", "max"), null);
  assert.deepEqual(nextStyle(null, "dim", "high"), { pickFirst: true });
  assert.equal(nextStyle(next, "dim", "low").tweaks.bgDim, "low");
  assert.equal(nextStyle(next, "acc", "teal").tweaks.accent, "teal");
  assert.equal(nextStyle(next, "lay", "card").tweaks.layout, "card");
});

test("the car tab shows the 12 cars two per row and marks the chosen one", () => {
  const style = styles.sanitizeStyle(CAR);
  const rows = tabKeyboard("uk", "auto", style).inline_keyboard;
  const cars = rows.slice(0, 6).map(row => row.map(button => button.text));
  assert.deepEqual(cars.map(row => row.length), [2, 2, 2, 2, 2, 2]);
  assert.deepEqual(cars.flat().filter(text => text.startsWith("✅")), ["✅ 🏁 Porsche 911 GT3"]);
  assert.ok(rows.flat().every(button => !button.callback_data || Buffer.byteLength(button.callback_data) <= 64));
  assert.match(describeStyle("uk", style), /Porsche 911 GT3 · Затемнення фону: Високе/);
});

test("every tab of the menu fits Telegram's callback limit and leads back", () => {
  for (const lang of ["uk", "ru", "en", "es"]) {
    for (const tab of ["new", "classic", "auto", "layout", "dim", "accent"]) {
      const buttons = tabKeyboard(lang, tab, null).inline_keyboard.flat();
      assert.ok(buttons.some(button => button.callback_data === "ws:home"), `${lang}/${tab}`);
      assert.ok(buttons.every(button => Buffer.byteLength(button.callback_data || "") <= 64));
    }
    const home = homeKeyboard(lang).inline_keyboard.flat().map(button => button.callback_data);
    for (const tab of ["new", "classic", "auto", "layout", "dim", "accent"]) assert.ok(home.includes(`ws:tab:${tab}`));
  }
  assert.equal(tabKeyboard("uk", "new", null).inline_keyboard.flat().length, 12 + 2);
  assert.equal(tabKeyboard("uk", "classic", null).inline_keyboard.flat().length, 20 + 2);
});

test("the link page hands the token to Scriptable and to the Android app", () => {
  const token = "A".repeat(22);
  assert.equal(styleLinkUrl(token, "uk"), `${ORIGIN}/style-link?t=${token}&lang=uk`);
  assert.deepEqual(styleLinks(token, ORIGIN), {
    ios: `scriptable:///run/StudentPlanner?styleToken=${token}`,
    android: `studentplanner://style?t=${token}&server=${encodeURIComponent(ORIGIN)}`
  });
});

// --- HTTP ----------------------------------------------------------------------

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
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test("a widget reads only the look by its token; unknown tokens get 404", async () => {
  await withServer(async origin => {
    const token = styles.ensureStyleToken(42);
    let response = await fetch(`${origin}/api/widget-style/${token}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { ok: true, style: null, updatedAt: 0 });

    styles.saveWidgetStyle(42, CAR);
    response = await fetch(`${origin}/api/widget-style/${token}`);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ["ok", "style", "updatedAt"]);
    assert.equal(body.style.tweaks.bgPreset, "porsche_gt3");
    assert.equal(body.updatedAt, Date.parse(styles.getWidgetStyle(42).updatedAt));

    for (const bad of ["B".repeat(22), "short", "%3Cscript%3E"]) {
      assert.equal((await fetch(`${origin}/api/widget-style/${bad}`)).status, 404, bad);
    }
  });
});

test("the builder saves a style only for the signed person", async () => {
  await withServer(async origin => {
    const post = body => fetch(`${origin}/api/widget-style`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    assert.equal((await post({ userId: 42, initData: "forged", style: CAR })).status, 401);
    assert.equal((await post({ userId: 43, initData: signedInitData({ id: 42 }), style: CAR })).status, 401);
    assert.equal((await post({ userId: 42, initData: signedInitData({ id: 42 }), style: { theme: "nope" } })).status, 400);
    const response = await post({ userId: 42, initData: signedInitData({ id: 42 }), style: CAR });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).changed, true);
    assert.equal(styles.getWidgetStyle(42).style.tweaks.bgPreset, "porsche_gt3");
  });
});

test("the link page is not cached, not indexed and runs no script", async () => {
  await withServer(async origin => {
    const token = styles.ensureStyleToken(42);
    const response = await fetch(`${origin}/style-link?t=${token}&lang=en`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.match(response.headers.get("x-robots-tag"), /noindex/);
    assert.doesNotMatch(response.headers.get("content-security-policy"), /script-src/);
    const html = await response.text();
    assert.ok(html.includes(`scriptable:///run/StudentPlanner?styleToken=${token}`));
    assert.ok(!html.includes("<script"));
    assert.equal((await fetch(`${origin}/style-link?t=%22%3E%3Cb%3E`)).status, 400);
  });
});

test("the car pictures are served by exact name only", async () => {
  await withServer(async origin => {
    const response = await fetch(`${origin}/bg/bmw_m5.jpg`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/jpeg");
    assert.ok(Number(response.headers.get("content-length")) < 200 * 1024, "a background stays small");
    for (const bad of ["missing_car.jpg", "..%2Fwidget-themes.json", "BMW.jpg", "bmw_m5.png"]) {
      assert.equal((await fetch(`${origin}/bg/${bad}`)).status, 404, bad);
    }
  });
});

test("every car of the pack has its picture next to the pack", () => {
  const pack = JSON.parse(fs.readFileSync(config.THEME_PACK_PATH, "utf8"));
  assert.deepEqual(pack.bgPresets.map(car => car.id), ["bmw_m5", "porsche_gt3", "amg_g63", "audi_rs6", "nissan_gtr", "lambo_huracan",
    "bmw_m5_f10", "cls_63", "bmw_m5_e60", "bmw_m5_g90", "porsche_gt3_rs", "porsche_turbo_s"]);
  for (const car of pack.bgPresets) {
    const file = path.join(path.dirname(config.THEME_PACK_PATH), car.file);
    assert.ok(fs.statSync(file).size < 200 * 1024, car.file);
  }
});

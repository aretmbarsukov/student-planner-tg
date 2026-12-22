"use strict";

const crypto = require("crypto");
const { WEBAPP_URL, PHONES_URL, BOT_TOKEN, LANGS } = require("../config");
const { verifyInitData } = require("../security/initData");
const { isAdmin, isOwner } = require("../security/admin");
const { detectLang } = require("../i18n");
const { rateLimit } = require("../security/rateLimit");
const { loadSharedPreset } = require("../data/presets");
const {
  trackUser,
  incrementGeneratedCount,
  userMetrics,
  userPlatforms
} = require("../data/users");
const { MAX_RECORDS, RECORD_ID, listRecords, findRecord, updateRecords, deleteRecords } = require("../data/inbox");
const { waitForRestore } = require("../data/restore");
const answers = require("../data/answers");
const { knowledgeTopics, templateTopics } = require("../assistant/knowledge");
const { sendReply } = require("../services/feedback");
const { buildScript, latestScript } = require("../schedule/generator");
const { deliverBuilt } = require("../bot/actions");
const { makeTestConfig } = require("../bot/ui");
const { renderImportPage } = require("./importPage");
const { renderStyleLinkPage } = require("./styleLinkPage");
const widgetStyles = require("../data/widgetStyles");
const { version: APP_VERSION } = require("../../package.json");

// Express 4 does not await handlers: a rejected promise would be unhandled and end
// the process. Route it to the JSON error handler instead.
const guard = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

function getVerifiedMiniAppUser(initData, expectedUserId) {
  if (!BOT_TOKEN) return { ok: false, error: "Mini App authentication is unavailable" };
  const verification = verifyInitData(initData, BOT_TOKEN);
  if (!verification.ok || !verification.user || !/^\d+$/.test(String(verification.user.id || ""))) {
    return { ok: false, error: verification.error || "Signed Telegram user is required" };
  }
  if (expectedUserId !== undefined && String(verification.user.id) !== String(expectedUserId)) {
    return { ok: false, error: "userId does not match initData" };
  }
  return { ok: true, user: verification.user };
}

/** True when a normalized config has at least one lesson in any week. */
function hasLessons(normalized) {
  const schedule = normalized && normalized.schedule;
  if (!schedule) return false;
  const filled = timetable => Object.values(timetable || {}).some(day => Array.isArray(day) && day.some(Boolean));
  return filled(schedule.timetable) || filled(schedule.timetableB);
}

// "live" sends the widget as it is; the others force one state for checking it.
const TEST_STATES = ["live", "in_lesson", "big_break", "weekend_recap", "exam_tomorrow"];
const TEST_PLATFORMS = ["ios", "android"];

/** The phones a test goes to (in the order asked), or null when the list is not valid. */
function testPlatforms(body) {
  if (body.platforms === undefined) return [body.platform === "android" ? "android" : "ios"];
  const list = body.platforms;
  if (!Array.isArray(list) || !list.length || list.length > TEST_PLATFORMS.length) return null;
  if (!list.every(platform => TEST_PLATFORMS.includes(platform))) return null;
  return [...new Set(list)];
}

/** The builder's timetable with the chosen state, the sample one without it, or null when it is no timetable. */
function testConfig(config, state) {
  const debugState = state === "live" ? "" : state;
  if (config === undefined || config === null) return makeTestConfig(debugState);
  const schedule = config && typeof config === "object" && !Array.isArray(config) ? config.schedule : null;
  if (!schedule || typeof schedule !== "object" || !Array.isArray(schedule.slots) || !schedule.slots.length) return null;
  const settings = config.settings && typeof config.settings === "object" ? config.settings : {};
  return { ...config, settings: { ...settings, debugState } };
}

const MAX_REPLY_LENGTH = 3000;

// Returns the checked change of the inbox, or null when the request is malformed.
function parseInboxChange({ action, ids, text }) {
  if (!["reply", "done", "open", "delete"].includes(action)) return null;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_RECORDS) return null;
  if (!ids.every(id => typeof id === "string" && RECORD_ID.test(id))) return null;
  if (action !== "reply") return { action, ids };
  const reply = typeof text === "string" ? text.trim() : "";
  if (ids.length !== 1 || !reply || reply.length > MAX_REPLY_LENGTH) return null;
  return { action, ids, text: reply };
}

// Returns the checked change of the AI answers, or null when the request is malformed.
function parseAnswerChange({ action, id, topic, text }) {
  if (!["add", "edit", "delete"].includes(action)) return null;
  if (action !== "add" && !(typeof id === "string" && answers.ANSWER_ID.test(id))) return null;
  if (action === "delete") return { action, id };
  const fields = typeof topic === "string" && typeof text === "string" ? { topic: topic.trim(), text: text.trim() } : null;
  if (!fields || !fields.topic || !fields.text) return null;
  if (fields.topic.length > answers.MAX_TOPIC_LENGTH || fields.text.length > answers.MAX_TEXT_LENGTH) return null;
  return { action, id, ...fields };
}

// The owner's pages answer strangers and other admins with 404, as if they did not exist.
function ownerCheck(initData, userId) {
  const auth = getVerifiedMiniAppUser(initData, userId);
  if (!auth.ok) return { status: 401, error: auth.error };
  if (!isOwner(auth.user)) return { status: 404, error: "Not found" };
  return null;
}

/**
 * The config with the link to the person's widget style: the phone then fetches
 * later style changes by itself. Only a public https server can be reached.
 */
function withStyleLink(config, userId) {
  if (!/^https:\/\//.test(PHONES_URL || "")) return config;
  const token = widgetStyles.ensureStyleToken(userId);
  if (!token) return config;
  const settings = config.settings && typeof config.settings === "object" && !Array.isArray(config.settings)
    ? config.settings
    : {};
  return { ...config, settings: { ...settings, styleSync: { token, server: PHONES_URL.replace(/\/+$/, "") } } };
}

function registerRoutes(app, { bot }) {
  const publicReadLimiter = rateLimit({ windowMs: 60 * 1000, max: 120 });
  const apiWriteLimiter = rateLimit({ windowMs: 60 * 1000, max: 20 });
  const sessionLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });
  const adminLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });

  app.get("/api/preset/:id", publicReadLimiter, (req, res) => {
    const json = loadSharedPreset(req.params.id);
    if (!json) return res.status(404).json({ ok: false, error: "Preset not found" });
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    return res.type("application/json").send(json);
  });

  // iPhone scripts ask here whether a newer version of themselves exists.
  app.get("/script/version", publicReadLimiter, async (_req, res, next) => {
    try {
      const { build } = await latestScript();
      res.set("Cache-Control", "no-store");
      return res.json({ ok: true, build });
    } catch (error) {
      return next(error);
    }
  });

  // The newest script with the timetable marker left in: the phone fills it in.
  app.get("/script/latest.js", publicReadLimiter, async (_req, res, next) => {
    try {
      const { code } = await latestScript();
      res.set("Cache-Control", "no-store");
      return res.type("text/plain").send(code);
    } catch (error) {
      return next(error);
    }
  });

  app.get("/import", publicReadLimiter, (req, res) => {
    const id = typeof req.query.id === "string" ? req.query.id.trim() : "";
    const raw = typeof req.query.data === "string" ? req.query.data.trim() : "";
    let deepLink = "";
    let copyText = "";
    if (id) {
      const json = loadSharedPreset(id);
      if (!json) {
        return res.status(404).type("html").send("<!doctype html><html><body><p>Посилання застаріло. Згенеруй розклад у боті ще раз.</p></body></html>");
      }
      const origin = PHONES_URL || `${req.protocol}://${req.get("host")}`;
      deepLink = `studentplanner://import?id=${encodeURIComponent(id)}&server=${encodeURIComponent(origin)}`;
      copyText = json;
    } else if (/^[A-Za-z0-9_-]{1,12000}$/.test(raw)) {
      deepLink = `studentplanner://import?data=${raw}`;
      try {
        copyText = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
      } catch (_error) {
        copyText = "";
      }
    } else {
      return res.status(400).type("html").send("<!doctype html><html><body><p>Invalid import data.</p></body></html>");
    }
    const nonce = crypto.randomBytes(16).toString("base64");
    res.set(
      "Content-Security-Policy",
      `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
    );
    res.set("Cache-Control", "no-store");
    return res.type("html").send(renderImportPage({ deepLink, copyText, nonce }));
  });

  // The widget asks here for the look picked in the bot. Only the style: the
  // timetable never leaves the phone. The token is a bearer link: not logged.
  app.get("/api/widget-style/:token", publicReadLimiter, guard(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    if (!widgetStyles.TOKEN.test(req.params.token)) return res.status(404).json({ ok: false, error: "Not found" });
    // After a sleep the saved styles come back from Telegram first.
    await waitForRestore();
    const record = widgetStyles.styleByToken(req.params.token);
    if (!record) return res.status(404).json({ ok: false, error: "Not found" });
    return res.json(widgetStyles.publicStyle(record));
  }));

  // "Apply style" in the builder: saves the look only, nothing is generated or sent.
  app.post("/api/widget-style", apiWriteLimiter, guard(async (req, res) => {
    const body = req.body || {};
    const auth = getVerifiedMiniAppUser(body.initData, body.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
    await waitForRestore();
    const result = widgetStyles.saveWidgetStyle(auth.user.id, body.style);
    if (!result.ok) return res.status(400).json({ ok: false, error: result.error });
    res.set("Cache-Control", "no-store");
    return res.json({ ok: true, changed: result.changed, style: result.record.style });
  }));

  // Opened from the bot's "🔄 Get the widget" button: links the phone to the style.
  app.get("/style-link", publicReadLimiter, (req, res) => {
    const token = typeof req.query.t === "string" ? req.query.t : "";
    const lang = LANGS.includes(req.query.lang) ? req.query.lang : "uk";
    const origin = PHONES_URL || `${req.protocol}://${req.get("host")}`;
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex, nofollow");
    if (!widgetStyles.TOKEN.test(token)) {
      return res.status(400).type("html").send("<!doctype html><html><body><p>Invalid link.</p></body></html>");
    }
    res.set(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
    return res.type("html").send(renderStyleLinkPage({ token, origin, lang }));
  });

  app.post("/api/session", sessionLimiter, (req, res) => {
    const body = req.body || {};
    const auth = getVerifiedMiniAppUser(body.initData, body.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
    const platform = body.platform === "android" ? "android" : "ios";
    const lang = LANGS.includes(body.lang) ? body.lang : detectLang(body.lang);
    trackUser(auth.user, lang, platform);
    userPlatforms.set(Number(auth.user.id), platform);
    res.set("Cache-Control", "no-store");
    return res.json({ ok: true });
  });

  app.get("/api/admin/stats", adminLimiter, guard(async (req, res) => {
    const auth = getVerifiedMiniAppUser(req.headers["x-telegram-init-data"], req.query.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
    if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
    // Right after a sleep the saved list is still loading: the counts would look like lost users.
    const loading = !(await waitForRestore());
    // Counts only: the panel never needs the names and usernames of the people.
    const { total, activeToday, ios, android } = userMetrics();
    res.set("Cache-Control", "no-store");
    return res.json({ ok: true, total, activeToday, ios, android, loading });
  }));

  // Server side of the Mini App dev panel. Only non-secret facts: versions,
  // uptime, memory and yes/no flags. Never env values, tokens or user records.
  app.get("/api/admin/diag", adminLimiter, guard(async (req, res) => {
    const auth = getVerifiedMiniAppUser(req.headers["x-telegram-init-data"], req.query.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
    if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
    const memory = process.memoryUsage();
    const toMb = bytes => Math.round((bytes / 1024 / 1024) * 10) / 10;
    const loading = !(await waitForRestore());
    const metrics = userMetrics();
    res.set("Cache-Control", "no-store");
    return res.json({
      ok: true,
      version: APP_VERSION,
      node: process.version,
      platform: process.platform,
      uptimeSec: Math.round(process.uptime()),
      memoryMb: { rss: toMb(memory.rss), heapUsed: toMb(memory.heapUsed), heapTotal: toMb(memory.heapTotal) },
      mode: bot && WEBAPP_URL ? "webhook" : bot ? "polling" : "no-bot",
      botConfigured: Boolean(bot),
      users: { total: metrics.total, activeToday: metrics.activeToday, ios: metrics.ios, android: metrics.android, loading },
      serverTime: new Date().toISOString()
    });
  }));

  // Admins whose test is still being sent: a double tap must not send it twice.
  const testsInProgress = new Set();

  app.post("/api/admin/test", adminLimiter, guard(async (req, res) => {
    const body = req.body || {};
    const auth = getVerifiedMiniAppUser(body.initData, body.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
    if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
    const state = TEST_STATES.includes(body.state) ? body.state : null;
    if (!state) return res.status(400).json({ ok: false, error: "Valid test state is required" });
    const platforms = testPlatforms(body);
    if (!platforms) return res.status(400).json({ ok: false, error: "platforms must list ios and/or android" });
    const config = testConfig(body.config, state);
    if (!config) return res.status(400).json({ ok: false, error: "config must be a timetable" });
    if (!bot) return res.status(503).json({ ok: false, error: "BOT_TOKEN is not configured" });

    const adminId = Number(auth.user.id);
    if (testsInProgress.has(adminId)) return res.status(409).json({ ok: false, error: "A test is already being sent" });
    testsInProgress.add(adminId);
    try {
      const lang = detectLang(body.lang);
      const primary = platforms.includes(body.platform) ? body.platform : platforms[0];
      trackUser(auth.user, lang, primary);
      userPlatforms.set(adminId, primary);
      const built = await buildScript(config, lang);
      const results = [];
      // One phone after the other: the files of each arrive together in the chat.
      for (const platform of platforms) {
        try {
          const sent = await deliverBuilt({ api: bot.api, chatId: adminId, built, lang, platform, user: auth.user });
          results.push({ platform, ok: true, apkDelivered: sent.apkDelivered });
        } catch (error) {
          console.error(`Admin test for ${platform} was not delivered:`, error.message);
          results.push({ platform, ok: false });
        }
      }
      const delivered = results.some(item => item.ok);
      res.set("Cache-Control", "no-store");
      return res.status(delivered ? 200 : 502).json({
        ok: delivered,
        delivered,
        results,
        state,
        // Read by Mini App versions that sent one phone at a time.
        platform: platforms[0],
        apkDelivered: results.every(item => item.apkDelivered !== false)
      });
    } catch (error) {
      console.error("POST /api/admin/test failed:", error.message);
      return res.status(500).json({ ok: false, error: "Test delivery failed" });
    } finally {
      testsInProgress.delete(adminId);
    }
  }));

  app.get("/api/admin/inbox", adminLimiter, guard(async (req, res) => {
    const refused = ownerCheck(req.headers["x-telegram-init-data"], req.query.userId);
    if (refused) return res.status(refused.status).json({ ok: false, error: refused.error });
    res.set("Cache-Control", "no-store");
    if (!(await waitForRestore())) return res.status(503).json({ ok: false, error: "loading" });
    return res.json({ ok: true, items: listRecords() });
  }));

  // Records whose reply is being sent: a double tap must not send it twice.
  const repliesInProgress = new Set();

  async function replyTo(record, text) {
    if (record.reply === text) return { status: 200 };
    if (repliesInProgress.has(record.id)) return { status: 409, error: "busy" };
    if (!bot) return { status: 503, error: "BOT_TOKEN is not configured" };
    repliesInProgress.add(record.id);
    try {
      await sendReply({ api: bot.api, record, text });
    } catch (error) {
      console.error("Owner reply was not delivered:", error.error_code || error.name);
      return { status: 502, error: error.error_code === 403 ? "blocked" : "failed" };
    } finally {
      repliesInProgress.delete(record.id);
    }
    updateRecords([record.id], item => Object.assign(item, { reply: text, open: false }));
    return { status: 200 };
  }

  app.post("/api/admin/inbox", adminLimiter, guard(async (req, res) => {
    const body = req.body || {};
    const refused = ownerCheck(body.initData, body.userId);
    if (refused) return res.status(refused.status).json({ ok: false, error: refused.error });
    const change = parseInboxChange(body);
    if (!change) return res.status(400).json({ ok: false, error: "invalid" });
    res.set("Cache-Control", "no-store");
    if (!(await waitForRestore())) return res.status(503).json({ ok: false, error: "loading" });

    if (change.action === "reply") {
      const record = findRecord(change.ids[0]);
      if (!record) return res.status(404).json({ ok: false, error: "Not found" });
      const { status, error } = await replyTo(record, change.text);
      return res.status(status).json(error ? { ok: false, error } : { ok: true });
    }
    if (change.action === "delete") deleteRecords(change.ids);
    else updateRecords(change.ids, record => { record.open = change.action === "open"; });
    return res.json({ ok: true });
  }));

  app.get("/api/admin/answers", adminLimiter, guard(async (req, res) => {
    const refused = ownerCheck(req.headers["x-telegram-init-data"], req.query.userId);
    if (refused) return res.status(refused.status).json({ ok: false, error: refused.error });
    res.set("Cache-Control", "no-store");
    if (!(await waitForRestore())) return res.status(503).json({ ok: false, error: "loading" });
    return res.json({
      ok: true,
      items: answers.listAnswers(),
      templates: templateTopics(),
      topics: knowledgeTopics(),
      limits: { answers: answers.MAX_ANSWERS, topic: answers.MAX_TOPIC_LENGTH, text: answers.MAX_TEXT_LENGTH }
    });
  }));

  app.post("/api/admin/answers", adminLimiter, guard(async (req, res) => {
    const body = req.body || {};
    const refused = ownerCheck(body.initData, body.userId);
    if (refused) return res.status(refused.status).json({ ok: false, error: refused.error });
    const change = parseAnswerChange(body);
    if (!change) return res.status(400).json({ ok: false, error: "invalid" });
    res.set("Cache-Control", "no-store");
    if (!(await waitForRestore())) return res.status(503).json({ ok: false, error: "loading" });

    if (change.action === "delete") {
      return answers.deleteAnswer(change.id)
        ? res.json({ ok: true })
        : res.status(404).json({ ok: false, error: "not_found" });
    }
    const result = change.action === "add" ? answers.addAnswer(change) : answers.editAnswer(change.id, change);
    if (result.ok) return res.json(result);
    const status = { full: 409, not_found: 404 }[result.error] || 400;
    return res.status(status).json(result);
  }));

  // Mini App users whose timetable is still being sent.
  const generatesInProgress = new Set();

  async function deliverToMiniAppUser({ chatId, built, lang, platform, user }) {
    if (!bot) return { delivered: false, deliveryError: "BOT_TOKEN is not configured", apkDelivered: platform !== "android" };
    try {
      const result = await deliverBuilt({ api: bot.api, chatId, built, lang, platform, user });
      return {
        delivered: true,
        deliveryError: result.apkDelivered ? null : "Android APK is unavailable; the personalized config was delivered.",
        apkDelivered: result.apkDelivered
      };
    } catch (error) {
      console.error("Failed to deliver generated script:", error.message);
      return { delivered: false, deliveryError: "Delivery failed", apkDelivered: platform !== "android" };
    }
  }

  app.post("/api/generate", apiWriteLimiter, guard(async (req, res) => {
    try {
      const body = req.body || {};
      const config = body.config;

      if (!config || typeof config !== "object" || Array.isArray(config)) {
        return res.status(400).json({ ok: false, error: "config (object) is required" });
      }

      const chatId = Number(body.userId);
      if (!Number.isFinite(chatId) || chatId <= 0) {
        return res.status(400).json({ ok: false, error: "userId is required" });
      }

      const auth = getVerifiedMiniAppUser(body.initData, body.userId);
      if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });

      const lang = LANGS.includes(body.lang) ? body.lang : detectLang(body.lang);
      const platform = body.platform === "android" ? "android" : "ios";

      const built = await buildScript(withStyleLink(config, auth.user.id), lang);
      if (!hasLessons(built.normalized)) {
        return res.status(400).json({ ok: false, error: "config has no lessons" });
      }
      // A second tap while the first delivery is still uploading would send everything twice.
      if (generatesInProgress.has(chatId)) {
        return res.status(409).json({ ok: false, error: "busy" });
      }
      generatesInProgress.add(chatId);
      let outcome;
      try {
        // The bot's "🎨 Widget look" menu starts from the style the widget got.
        const { theme, styleTweaks } = built.normalized.settings;
        widgetStyles.saveWidgetStyle(auth.user.id, { theme, tweaks: styleTweaks });
        trackUser(auth.user, lang, platform);
        userPlatforms.set(Number(auth.user.id), platform);
        outcome = await deliverToMiniAppUser({ chatId, built, lang, platform, user: auth.user });
      } finally {
        generatesInProgress.delete(chatId);
      }

      res.set("Cache-Control", "no-store");
      return res.json({
        ok: true,
        ...outcome,
        group: built.normalized.profile.group,
        platform
      });
    } catch (error) {
      console.error("POST /api/generate failed:", error.message);
      return res.status(500).json({ ok: false, error: "Generation failed" });
    }
  }));
}

module.exports = { registerRoutes, getVerifiedMiniAppUser };

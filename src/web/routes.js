"use strict";

const crypto = require("crypto");
const { WEBAPP_URL, BOT_TOKEN, LANGS } = require("../config");
const { verifyInitData } = require("../security/initData");
const { isAdmin } = require("../security/admin");
const { detectLang } = require("../i18n");
const { rateLimit } = require("../security/rateLimit");
const { loadSharedPreset } = require("../data/presets");
const {
  trackUser,
  incrementGeneratedCount,
  userMetrics,
  userPlatforms
} = require("../data/users");
const { buildScript } = require("../schedule/generator");
const { deliverBuilt, deliverGenerated } = require("../bot/actions");
const { makeTestConfig } = require("../bot/ui");
const { renderImportPage } = require("./importPage");
const { version: APP_VERSION } = require("../../package.json");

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
      const origin = WEBAPP_URL || `${req.protocol}://${req.get("host")}`;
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

  app.get("/api/admin/stats", adminLimiter, (req, res) => {
    const auth = getVerifiedMiniAppUser(req.headers["x-telegram-init-data"], req.query.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
    if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
    res.set("Cache-Control", "no-store");
    return res.json({ ok: true, ...userMetrics() });
  });

  // Server side of the Mini App dev panel. Only non-secret facts: versions,
  // uptime, memory and yes/no flags. Never env values, tokens or user records.
  app.get("/api/admin/diag", adminLimiter, (req, res) => {
    const auth = getVerifiedMiniAppUser(req.headers["x-telegram-init-data"], req.query.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
    if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
    const memory = process.memoryUsage();
    const toMb = bytes => Math.round((bytes / 1024 / 1024) * 10) / 10;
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
      users: { total: metrics.total, activeToday: metrics.activeToday, ios: metrics.ios, android: metrics.android },
      serverTime: new Date().toISOString()
    });
  });

  app.post("/api/admin/test", adminLimiter, async (req, res) => {
    const body = req.body || {};
    const auth = getVerifiedMiniAppUser(body.initData, body.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
    if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
    const state = ["in_lesson", "big_break", "weekend_recap", "exam_tomorrow"].includes(body.state)
      ? body.state
      : null;
    const platform = body.platform === "android" ? "android" : "ios";
    if (!state) return res.status(400).json({ ok: false, error: "Valid test state is required" });
    if (!bot) return res.status(503).json({ ok: false, error: "BOT_TOKEN is not configured" });

    try {
      const lang = detectLang(body.lang);
      trackUser(auth.user, lang, platform);
      userPlatforms.set(Number(auth.user.id), platform);
      const delivered = await deliverGenerated({
        api: bot.api,
        chatId: Number(auth.user.id),
        config: makeTestConfig(state),
        lang,
        platform,
        user: auth.user
      });
      res.set("Cache-Control", "no-store");
      return res.json({
        ok: true,
        delivered: true,
        apkDelivered: delivered.apkDelivered,
        platform,
        state
      });
    } catch (error) {
      console.error("POST /api/admin/test failed:", error.message);
      return res.status(500).json({ ok: false, error: "Test delivery failed" });
    }
  });

  app.post("/api/generate", apiWriteLimiter, async (req, res) => {
    try {
      const body = req.body || {};
      const config = body.config;

      if (!config || typeof config !== "object") {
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

      const built = await buildScript(config, lang);
      let delivered = false;
      let deliveryError = null;
      let apkDelivered = platform !== "android";

      trackUser(auth.user, lang, platform);
      userPlatforms.set(Number(auth.user.id), platform);

      if (bot) {
        try {
          const result = await deliverBuilt({
            api: bot.api,
            chatId,
            built,
            lang,
            platform,
            user: auth.user
          });
          apkDelivered = result.apkDelivered;
          delivered = true;
          if (!apkDelivered) {
            deliveryError = "Android APK is unavailable; the personalized config was delivered.";
          }
        } catch (error) {
          deliveryError = "Delivery failed";
          console.error("Failed to deliver generated script:", error.message);
        }
      } else {
        deliveryError = "BOT_TOKEN is not configured";
      }

      res.set("Cache-Control", "no-store");
      return res.json({
        ok: true,
        delivered,
        deliveryError,
        group: built.normalized.profile.group,
        platform,
        apkDelivered
      });
    } catch (error) {
      console.error("POST /api/generate failed:", error.message);
      return res.status(500).json({ ok: false, error: "Generation failed" });
    }
  });
}

module.exports = { registerRoutes, getVerifiedMiniAppUser };

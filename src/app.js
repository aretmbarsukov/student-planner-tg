"use strict";

const path = require("path");
const express = require("express");
const { webhookCallback } = require("grammy");
const {
  PUBLIC_DIR,
  WEBAPP_URL,
  WEBHOOK_SECRET,
  MAX_CONFIG_BYTES,
  THEME_PACK_PATH,
  BOT_HOST,
  MINI_APP_URL,
  INTERNAL_SYNC_SECRET
} = require("./config");
const { registerRoutes } = require("./web/routes");
const { mountSync, mountMovedMiniApp } = require("./web/serverlessMode");
const { themeEngineModule } = require("./schedule/themes");

const WEBHOOK_TIMEOUT_MS = 30000;
const BG_DIR = path.join(path.dirname(THEME_PACK_PATH), "bg");
const BG_FILE = /^[a-z0-9_]{2,40}\.jpg$/;

/**
 * Mounts the Telegram webhook. A slow update answers Telegram with 200 after the
 * timeout and keeps running in the background ("return"): the grammY default
 * ("throw") rejects a promise that Express 4 never awaits, which ends the Node
 * process. Any other failure (e.g. getMe during bot.init) goes to the error handler.
 */
function mountWebhook(app, bot, { secretToken, timeoutMilliseconds = WEBHOOK_TIMEOUT_MS } = {}) {
  const callback = webhookCallback(bot, "express", {
    secretToken,
    timeoutMilliseconds,
    onTimeout: "return"
  });
  app.post("/webhook", (req, res, next) => {
    Promise.resolve(callback(req, res)).catch(next);
  });
}

function createApp({ bot = null, botHost = BOT_HOST, miniAppUrl = MINI_APP_URL, syncSecret = INTERNAL_SYNC_SECRET } = {}) {
  const app = express();

  // Render/Fly/Railway terminate TLS in front of the app; trust exactly one hop
  // so req.ip reflects the real client instead of the proxy. Set
  // TRUST_PROXY=false when the Node process is exposed directly to the internet
  // so clients cannot spoof X-Forwarded-For and bypass IP rate limits.
  const trustProxySetting = (process.env.TRUST_PROXY || "1").trim().toLowerCase();
  app.set(
    "trust proxy",
    trustProxySetting === "false" ? false : trustProxySetting === "true" ? true : 1
  );
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.set("X-Content-Type-Options", "nosniff");
    res.set("Referrer-Policy", "no-referrer");
    // CSP for the Mini App. No 'unsafe-inline' in script-src: all handlers are
    // attached via addEventListener and the only external script is the
    // official Telegram WebApp SDK from https://telegram.org. `style-src`
    // allows inline styles because the live preview sets CSS custom properties
    // per user-chosen theme; every value is escaped or validated first
    // (`safeColor`, numeric clamps), and no user text is inserted as CSS.
    // The /import page overrides this header with its own nonce-based policy.
    // frame-ancestors: Telegram Web (web.telegram.org) opens Mini Apps in an iframe;
    // the phone and desktop apps do not need it. No other site may embed the builder.
    res.set(
      "Content-Security-Policy",
      "default-src 'none'; " +
        "script-src 'self' https://telegram.org; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: https:; " +
        "font-src 'self'; " +
        "connect-src 'self'; " +
        "base-uri 'none'; " +
        "form-action 'none'; " +
        "frame-ancestors https://web.telegram.org"
    );
    next();
  });
  const movedAway = botHost === "serverless";
  if (movedAway) mountSync(app, { secret: syncSecret });
  app.use(express.json({ limit: MAX_CONFIG_BYTES }));
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));

  // Telegram only needs to reach the webhook when a public URL is configured.
  if (bot && WEBAPP_URL) {
    mountWebhook(app, bot, { secretToken: WEBHOOK_SECRET });
  }

  // The catalog styles' drawing code, taken from template.js, so the builder's
  // previews are drawn exactly like the widget on the phone.
  app.get("/js/widget-themes.js", (_req, res) => {
    try {
      res.type("application/javascript").set("Cache-Control", "no-cache").send(themeEngineModule());
    } catch (error) {
      console.error("Theme engine unavailable:", error.code || error.name);
      res.status(503).type("application/javascript").send("export const THEME_PACK = null;\n");
    }
  });

  // The car backgrounds of the "Cars / Blueprints" styles: the iPhone script
  // downloads one once and keeps it; the builder draws its previews with them.
  app.get("/bg/:file", (req, res) => {
    if (!BG_FILE.test(req.params.file)) return res.status(404).json({ ok: false, error: "Not found" });
    res.set("Cache-Control", "public, max-age=604800");
    return res.sendFile(path.join(BG_DIR, req.params.file), error => {
      if (error && !res.headersSent) res.status(404).json({ ok: false, error: "Not found" });
    });
  });

  if (movedAway) mountMovedMiniApp(app, { miniAppUrl });
  app.use(express.static(PUBLIC_DIR));

  app.get("/health", (_req, res) => {
    res.json({ ok: true });
  });

  registerRoutes(app, { bot });

  app.use((_req, res) => {
    res.status(404).json({ ok: false, error: "Not found" });
  });

  // Last-resort handler: always JSON, never a stack trace or file paths.
  // eslint-disable-next-line no-unused-vars
  app.use((error, _req, res, _next) => {
    const status = Number(error && (error.status || error.statusCode));
    if (status === 413) return res.status(413).json({ ok: false, error: "Payload too large" });
    if (status >= 400 && status < 500) return res.status(400).json({ ok: false, error: "Invalid request" });
    console.error("Unhandled request error:", error && error.message);
    return res.status(500).json({ ok: false, error: "Internal error" });
  });

  return app;
}

module.exports = { createApp, mountWebhook };

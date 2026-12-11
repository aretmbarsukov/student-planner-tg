"use strict";

const express = require("express");
const { webhookCallback } = require("grammy");
const {
  PUBLIC_DIR,
  WEBAPP_URL,
  WEBHOOK_SECRET,
  MAX_CONFIG_BYTES
} = require("./config");
const { registerRoutes } = require("./web/routes");

function createApp({ bot = null } = {}) {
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
    res.set(
      "Content-Security-Policy",
      "default-src 'none'; " +
        "script-src 'self' https://telegram.org; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src data: https:; " +
        "font-src 'self'; " +
        "connect-src 'self'; " +
        "base-uri 'none'; " +
        "form-action 'none'; " +
        "frame-ancestors 'none'"
    );
    next();
  });
  app.use(express.json({ limit: MAX_CONFIG_BYTES }));
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));

  // Telegram only needs to reach the webhook when a public URL is configured.
  if (bot && WEBAPP_URL) {
    app.post("/webhook", webhookCallback(bot, "express", {
      secretToken: WEBHOOK_SECRET,
      timeoutMilliseconds: 30000
    }));
  }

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

module.exports = { createApp };

"use strict";

// What changes on this server while the bot runs on Telegram Serverless
// (BOT_HOST=serverless): it only serves the phones, and gets the styles and the
// share links they ask for from there.
const express = require("express");
const { rateLimit } = require("../security/rateLimit");
const { verifySync, isUsableSecret } = require("../security/syncSignature");
const { restoreWidgetStyles } = require("../data/widgetStyles");
const { importSharedPreset } = require("../data/presets");

const MAX_SYNC_BYTES = 3 * 1024 * 1024;
const MAX_ITEMS = 100;
const PAGES = { "/": "/", "/index.html": "/", "/inbox.html": "/inbox.html", "/inbox": "/inbox.html" };

function parseSync(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const { styles = [], presets = [] } = data && typeof data === "object" ? data : {};
  const isList = value => Array.isArray(value) && value.length <= MAX_ITEMS;
  return isList(styles) && isList(presets) ? { styles, presets } : null;
}

/** Must come before the JSON parser: the signature covers the exact bytes. */
function mountSync(app, { secret }) {
  if (!isUsableSecret(secret)) return;
  const limiter = rateLimit({ windowMs: 60 * 1000, max: 300 });
  app.post("/internal/sync", limiter, express.raw({ type: () => true, limit: MAX_SYNC_BYTES }), (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
    const signed = verifySync({ secret, body, time: req.get("x-sync-time"), signature: req.get("x-sync-signature") });
    if (!signed) return res.status(401).json({ ok: false, error: "Unauthorized" });
    const data = parseSync(body);
    if (!data) return res.status(400).json({ ok: false, error: "Invalid request" });
    // The newer change of a style wins, so a repeated or late request does no harm.
    if (data.styles.length > 0) restoreWidgetStyles(data.styles);
    const refused = data.presets.filter(preset => !importSharedPreset(preset)).length;
    if (refused > 0) console.warn(`Sync: ${refused} share links were refused`);
    return res.json({ ok: true });
  });
}

/**
 * Old messages of the bot still open the Mini App here. The signed user is in the
 * fragment of the address, which browsers keep on a redirect.
 */
function mountMovedMiniApp(app, { miniAppUrl }) {
  app.get(Object.keys(PAGES), (req, res, next) => {
    if (!miniAppUrl) return next();
    const query = req.originalUrl.includes("?") ? req.originalUrl.slice(req.originalUrl.indexOf("?")) : "";
    res.set("Cache-Control", "no-store");
    return res.redirect(302, `${miniAppUrl}${PAGES[req.path]}${query}`);
  });
  // A page that was open during the move: its data would be saved in the wrong place.
  const moved = (_req, res) => res.status(410).json({ ok: false, error: "moved" });
  app.post(["/api/session", "/api/generate", "/api/widget-style"], moved);
  app.use("/api/admin", moved);
}

module.exports = { mountSync, mountMovedMiniApp };

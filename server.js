/**
 * Student Planner — Telegram Bot + Mini App backend
 * RESTORED - please wait for full admin update
 */
const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Bot, InlineKeyboard, InputFile, webhookCallback } = require("grammy");
try { require("dotenv").config(); } catch (e) {}
const PORT = Number(process.env.PORT) || 3000;
const BOT_TOKEN = (process.env.BOT_TOKEN || "").trim();
const WEBAPP_URL = (process.env.WEBAPP_URL || process.env.RENDER_EXTERNAL_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")).trim().replace(/\/+$/, "");
const TEMPLATE_PATH = path.join(__dirname, "template.js");
const PUBLIC_DIR = path.join(__dirname, "public");
const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static(PUBLIC_DIR));
app.get("/health", (_req, res) => res.json({ ok: true }));
app.use((_req, res) => res.status(404).json({ ok: false, error: "Not found" }));
if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => console.log(`Server on ${PORT} - full server.js restore in progress`));
}
module.exports = { app };

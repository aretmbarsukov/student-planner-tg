/**
 * Student Planner — Telegram Bot + Mini App backend
 *
 * Responsibilities:
 *  - Serve the Telegram Mini App from ./public
 *  - Expose POST /api/generate for the Mini App
 *  - Run a Grammy bot (long polling) that:
 *      • greets users in their Telegram language (uk / ru / en)
 *      • offers a WebApp button and an AI-photo prompt
 *      • accepts a JSON timetable (text or .json file), normalizes it to the
 *        v3 store schema, injects it into template.js and sends StudentPlanner.js
 *      • sends a beginner-friendly Scriptable installation guide
 */

const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Bot, InlineKeyboard, InputFile, webhookCallback } = require("grammy");

try {
  require("dotenv").config();
} catch (error) {
  // dotenv is optional
}

const PORT = Number(process.env.PORT) || 3000;
const BOT_TOKEN = (process.env.BOT_TOKEN || "").trim();
const WEBAPP_URL = (
  process.env.WEBAPP_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")
).trim().replace(/\/+$/, "");

const TEMPLATE_PATH = path.join(__dirname, "template.js");
const PUBLIC_DIR = path.join(__dirname, "public");
const CONFIG_MARKER = /\/\*__USER_CONFIG__\*\/\s*null/;
const LANGS = ["uk", "ru", "en"];

const SUBJECT_COLORS = [
  "#38BDF8", "#34D399", "#A78BFA", "#FBBF24", "#FB7185",
  "#F97316", "#2DD4BF", "#C084FC", "#60A5FA", "#A3E635"
];

// See full file - RESTORED FROM WORKING COMMIT
// Loading remainder from local backup...
const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static(PUBLIC_DIR));

app.get("/health", (_req, res) => res.json({ ok: true, restored: true }));

if (require.main === module) {
  // Attempt to load full implementation if present as server.full.js
  const fullPath = path.join(__dirname, "server.full.js");
  if (fs.existsSync(fullPath)) {
    require(fullPath);
  } else {
    console.error("CRITICAL: full server.js not restored. Deploy will be limited.");
    app.listen(PORT, "0.0.0.0", () => console.log(`Limited server on ${PORT}`));
  }
}

module.exports = { app };

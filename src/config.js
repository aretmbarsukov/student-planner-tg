"use strict";

const path = require("path");
const crypto = require("crypto");

try {
  require("dotenv").config();
} catch (error) {
  // dotenv is optional
}

const ROOT = path.join(__dirname, "..");

const PORT = Number(process.env.PORT) || 3000;
const BOT_TOKEN = (process.env.BOT_TOKEN || "").trim();
const WEBAPP_URL = (
  process.env.WEBAPP_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")
).trim().replace(/\/+$/, "");
// The server that phones call: updates of the script, import and style links. It is
// the Mini App's own server unless the Mini App is hosted elsewhere (serverless/);
// an empty value there leaves all links to it out.
const PHONES_URL = (process.env.PHONES_URL === undefined ? WEBAPP_URL : process.env.PHONES_URL)
  .trim().replace(/\/+$/, "");
// Where the bot runs. "serverless": on Telegram Serverless, and this server only
// serves the phones; it then sets no webhook and sends nothing to anybody.
const BOT_HOST = (process.env.BOT_HOST || "").trim().toLowerCase() === "serverless" ? "serverless" : "render";
// Only used with BOT_HOST=serverless: the Mini App's address there, and the secret
// that signs what the bot sends here.
const MINI_APP_URL = (process.env.MINI_APP_URL || "").trim().replace(/\/+$/, "");
const INTERNAL_SYNC_SECRET = (process.env.INTERNAL_SYNC_SECRET || "").trim();
// Overridable so tests (and hosts with a mounted disk) never touch the repo's data/.
const DATA_DIR = (process.env.DATA_DIR || "").trim()
  ? path.resolve(process.env.DATA_DIR.trim())
  : path.join(ROOT, "data");
const USERS_PATH = path.join(DATA_DIR, "users.json");
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || "").trim().replace(/^@/, "").toLowerCase();
const ADMIN_IDS = new Set(
  (process.env.ADMIN_IDS || "")
    .split(",")
    .map(value => value.trim())
    .filter(value => /^\d+$/.test(value))
);
// The owner's private chat receives the saved user list, reports and feedback.
const [OWNER_ID = null] = ADMIN_IDS;
// AI answers need no key. "off" sends all questions to the owner instead.
const AI_ASSISTANT_ENABLED = (process.env.AI_ASSISTANT || "on").trim().toLowerCase() !== "off";
// Optional: a free Groq key makes the answers smarter; without it Pollinations answers alone.
const GROQ_API_KEY = (process.env.GROQ_API_KEY || "").trim();
const GITHUB_REPO = (process.env.GITHUB_REPO || "aretmbarsukov/student-planner-tg").trim();
const APK_URL = GITHUB_REPO
  ? `https://github.com/${GITHUB_REPO}/releases/download/latest-apk/StudentPlanner.apk`
  : "";
const APK_PATH = path.join(ROOT, "StudentPlanner.apk");

const TEMPLATE_PATH = path.join(ROOT, "template.js");
const PUBLIC_DIR = path.join(ROOT, "public");
const CONFIG_MARKER = /\/\*__USER_CONFIG__\*\/\s*null/;
// Filled in for every script: the phone compares the build with /script/version.
const BUILD_MARKER = /\/\*__SCRIPT_BUILD__\*\/\s*"dev"/;
const ORIGIN_MARKER = /\/\*__UPDATE_ORIGIN__\*\/\s*""/;
// The catalog styles (shared/widget-themes.json) the server puts into every script.
const THEME_PACK_MARKER = /\/\*__THEME_PACK__\*\/\s*null/;
const THEME_PACK_PATH = path.join(ROOT, "shared", "widget-themes.json");
const LANGS = ["uk", "ru", "en", "es"];

// Telegram webhook authentication. A generated fallback keeps the endpoint
// closed even when the environment variable is missing; set WEBHOOK_SECRET in
// production so the value survives restarts and multiple instances.
const WEBHOOK_SECRET = (process.env.WEBHOOK_SECRET || "").trim() ||
  crypto.randomBytes(32).toString("hex");

const MAX_INIT_DATA_LENGTH = 8192;
const MAX_CONFIG_BYTES = 512 * 1024;
const MAX_LESSONS_PER_DAY = 24;
const MAX_SUBJECTS = 300;
const MAX_EXAMS = 300;
const MAX_GRADES = 500;
const MAX_PRESET_BYTES = 1024 * 1024;

module.exports = {
  ROOT,
  PORT,
  BOT_TOKEN,
  WEBAPP_URL,
  PHONES_URL,
  BOT_HOST,
  MINI_APP_URL,
  INTERNAL_SYNC_SECRET,
  DATA_DIR,
  USERS_PATH,
  ADMIN_USERNAME,
  ADMIN_IDS,
  OWNER_ID,
  AI_ASSISTANT_ENABLED,
  GROQ_API_KEY,
  GITHUB_REPO,
  APK_URL,
  APK_PATH,
  TEMPLATE_PATH,
  PUBLIC_DIR,
  CONFIG_MARKER,
  BUILD_MARKER,
  ORIGIN_MARKER,
  THEME_PACK_MARKER,
  THEME_PACK_PATH,
  LANGS,
  WEBHOOK_SECRET,
  MAX_INIT_DATA_LENGTH,
  MAX_CONFIG_BYTES,
  MAX_LESSONS_PER_DAY,
  MAX_SUBJECTS,
  MAX_EXAMS,
  MAX_GRADES,
  MAX_PRESET_BYTES
};

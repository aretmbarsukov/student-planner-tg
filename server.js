/**
 * Student Planner — Telegram Bot + Mini App backend entry point.
 *
 * The implementation lives in ./src:
 *  - config.js            environment and limits
 *  - bot/                 grammY bot: handlers, UI texts, delivery
 *  - web/                 Express routes and the /import page
 *  - data/                JSON storage for users, questions and share presets
 *  - services/            APK releases, backup, daily report and feedback
 *  - assistant/           AI answers and the knowledge base they come from
 *  - schedule/            timetable normalization and script generation
 *  - export/              CSV / XLSX admin exports
 *  - security/            initData verification, admin checks, rate limits
 */

"use strict";

const {
  PORT,
  BOT_TOKEN,
  WEBAPP_URL,
  WEBHOOK_SECRET,
  ADMIN_USERNAME,
  ADMIN_IDS,
  OWNER_ID,
  AI_ASSISTANT_ENABLED,
  BOT_HOST,
  MINI_APP_URL,
  INTERNAL_SYNC_SECRET
} = require("./src/config");
const { Api } = require("grammy");
const { createBot } = require("./src/bot");
const { createApp } = require("./src/app");
const { trackRestore } = require("./src/data/restore");
const { createUsersBackup } = require("./src/services/usersBackup");
const { createDailyReport } = require("./src/services/dailyReport");
const { createFeedbackAsker } = require("./src/services/feedback");
const { isUsableSecret } = require("./src/security/syncSignature");
const { tr } = require("./src/i18n");

// With the bot on Telegram Serverless this process must not touch its webhook or chats.
const SERVES_PHONES_ONLY = BOT_HOST === "serverless";
const bot = SERVES_PHONES_ONLY ? null : createBot();
const app = createApp({ bot });
const WEBHOOK_ENABLED = Boolean(bot && WEBAPP_URL);
// Hosts allow about 30 s after SIGTERM; one backup upload alone can take over 10 s.
const SHUTDOWN_TIMEOUT_MS = 25000;
const KEEP_AWAKE_TIMEOUT_MS = 10000;

// A free host sleeps after 15 idle minutes, and timers stop with it. A request
// to the public address counts as activity.
async function keepAwake() {
  if (!/^https:\/\//i.test(WEBAPP_URL)) return;
  await fetch(`${WEBAPP_URL}/health`, { signal: AbortSignal.timeout(KEEP_AWAKE_TIMEOUT_MS) }).catch(() => {});
}

// Keeps the user list across restarts, reports daily visitors and asks for
// feedback. The first ADMIN_IDS entry is the owner who receives all of it.
function startOwnerServices() {
  const ownerId = OWNER_ID;
  if (!ownerId) {
    console.warn("⚠️  ADMIN_IDS is not set — the user list will be lost when the server restarts and no daily report is sent.");
    return;
  }
  if (!AI_ASSISTANT_ENABLED) console.log("ℹ️  AI answers are off — questions go to the owner.");
  const backup = createUsersBackup({
    api: bot.api,
    ownerId: Number(ownerId),
    botId: Number(BOT_TOKEN.split(":")[0])
  });
  // Not awaited: requests wait for the list on their own, and only for a few seconds.
  trackRestore(backup.start(), backup.isReady);
  createDailyReport({
    api: bot.api,
    ownerId: Number(ownerId),
    isReady: backup.isReady,
    onSent: backup.flush
  }).start();
  createFeedbackAsker({
    api: bot.api,
    ownerId,
    isReady: backup.isReady,
    save: backup.flush,
    keepAwake
  }).start();

  const shutdown = async () => {
    const timeout = new Promise(resolve => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS));
    await Promise.race([backup.flush(), timeout]);
    process.exit(0);
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

// The styles survive a restart only in the saved copy, which the bot keeps up to date.
function startPhonesOnly() {
  console.log("ℹ️  BOT_HOST=serverless — the bot runs on Telegram Serverless, this server only serves the phones.");
  if (!MINI_APP_URL) console.warn("⚠️  MINI_APP_URL is not set — old Mini App buttons will not lead to the new address.");
  if (!isUsableSecret(INTERNAL_SYNC_SECRET)) console.warn("⚠️  INTERNAL_SYNC_SECRET is missing or shorter than 32 characters — new styles and import links will not arrive.");
  if (!BOT_TOKEN || !OWNER_ID) {
    console.warn("⚠️  BOT_TOKEN and ADMIN_IDS are needed to load the saved styles after a restart.");
    return;
  }
  const backup = createUsersBackup({
    api: new Api(BOT_TOKEN),
    ownerId: Number(OWNER_ID),
    botId: Number(BOT_TOKEN.split(":")[0]),
    readOnly: true
  });
  trackRestore(backup.start(), backup.isReady);
}

if (require.main === module) {
  // Last line of defence: one failed promise must not stop the bot for everyone.
  // Only the message is logged, never the error object (it can hold user texts).
  process.on("unhandledRejection", reason => {
    console.error("Unhandled rejection:", reason && reason.message ? reason.message : String(reason));
  });
  if (bot) startOwnerServices();
  else if (SERVES_PHONES_ONLY) startPhonesOnly();
  require("./src/data/presets").startPresetSweeper();
  app.listen(PORT, "0.0.0.0", async () => {
    console.log(`🌐 Mini App + API: http://localhost:${PORT}`);
    if (!WEBAPP_URL) {
      console.warn("⚠️  WEBAPP_URL is not set — the WebApp button will be hidden.");
    } else if (!/^https:\/\//i.test(WEBAPP_URL)) {
      console.warn("⚠️  WEBAPP_URL should use HTTPS for Telegram Web Apps.");
    }
    if (WEBHOOK_ENABLED && !process.env.WEBHOOK_SECRET) {
      console.warn("⚠️  WEBHOOK_SECRET is not set — using an ephemeral generated secret.");
    }
    if (ADMIN_USERNAME && ADMIN_IDS.size === 0) {
      console.warn("⚠️  Admin access is username-only. Set ADMIN_IDS for stronger authorization.");
    }

    if (WEBHOOK_ENABLED) {
      const webhookUrl = `${WEBAPP_URL.replace(/\/$/, "")}/webhook`;
      try {
        await bot.api.setWebhook(webhookUrl, { secret_token: WEBHOOK_SECRET });
        console.log(`🔗 Webhook mode active: ${webhookUrl}`);
      } catch (error) {
        console.error("Failed to set Telegram webhook:", error.message);
      }
    } else if (bot) {
      bot
        .start({
          onStart: info => console.log(`🤖 Bot @${info.username} is running (long polling)`)
        })
        .catch(error => console.error("Bot polling failed:", error.message));
    }
  });
} else if (!BOT_TOKEN && !SERVES_PHONES_ONLY) {
  console.warn(tr("en", "notConfigured"));
}

module.exports = {
  app,
  bot,
  normalizeConfig: require("./src/schedule/normalize").normalizeConfig,
  buildScript: require("./src/schedule/generator").buildScript,
  extractJson: require("./src/schedule/generator").extractJson,
  detectLang: require("./src/i18n").detectLang,
  verifyInitData: require("./src/security/initData").verifyInitData,
  buildUsersCsv: require("./src/export/csv").buildUsersCsv,
  buildUsersXlsx: require("./src/export/xlsx").buildUsersXlsx,
  jsonForInlineScript: require("./src/utils/strings").jsonForInlineScript,
  escapeHtml: require("./src/utils/strings").escapeHtml
};

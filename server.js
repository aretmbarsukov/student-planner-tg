/**
 * Student Planner — Telegram Bot + Mini App backend entry point.
 *
 * The implementation lives in ./src:
 *  - config.js            environment and limits
 *  - bot/                 grammY bot: handlers, UI texts, delivery
 *  - web/                 Express routes and the /import page
 *  - data/                JSON storage for users and share presets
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
  ADMIN_IDS
} = require("./src/config");
const { createBot } = require("./src/bot");
const { createApp } = require("./src/app");
const { tr } = require("./src/i18n");

const bot = createBot();
const app = createApp({ bot });
const WEBHOOK_ENABLED = Boolean(bot && WEBAPP_URL);

if (require.main === module) {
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
} else if (!BOT_TOKEN) {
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

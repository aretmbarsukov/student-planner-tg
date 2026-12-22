"use strict";

// The "12 new widget styles" message to every bot user. It is never sent on its
// own: an admin types /broadcast_styles in a private chat, sees the message and
// the number of people, and confirms with a button. Each run reports to the admin.
const crypto = require("crypto");
const { InlineKeyboard } = require("grammy");
const config = require("../config");
const { tr } = require("../i18n");
const { readUsers } = require("../data/users");
const { isAdmin } = require("../security/admin");
const { runBroadcast, createDeliveryLog, deliveryLogPath } = require("../services/broadcast");

const CAMPAIGN = "styles_v1";
const CONFIRM_TTL_MS = 10 * 60 * 1000;

const TEXTS = {
  uk: "✨ <b>12 нових стилів віджета!</b>\n\n" +
    "Amber Glass, Cyberpunk Neon, Retro 8-Bit, Tech Carbon, Stealth OLED та ще 7 — скло, неон, піксельні рамки й карбон.\n\n" +
    "• однакові на iPhone та Android\n" +
    "• під розміри 2×2, 4×2 і 4×4\n" +
    "• свій акцент, прозорість скла, рамка й компактний режим\n" +
    "• старі стилі нікуди не зникли\n\n" +
    "Натисни кнопку нижче, щоб обрати стиль.",
  ru: "✨ <b>12 новых стилей виджета!</b>\n\n" +
    "Amber Glass, Cyberpunk Neon, Retro 8-Bit, Tech Carbon, Stealth OLED и ещё 7 — стекло, неон, пиксельные рамки и карбон.\n\n" +
    "• одинаковые на iPhone и Android\n" +
    "• под размеры 2×2, 4×2 и 4×4\n" +
    "• свой акцент, прозрачность стекла, рамка и компактный режим\n" +
    "• старые стили остались\n\n" +
    "Нажми кнопку ниже, чтобы выбрать стиль.",
  en: "✨ <b>12 new widget styles!</b>\n\n" +
    "Amber Glass, Cyberpunk Neon, Retro 8-Bit, Tech Carbon, Stealth OLED and 7 more: glass, neon, pixel frames and carbon.\n\n" +
    "• the same on iPhone and Android\n" +
    "• made for the 2×2, 4×2 and 4×4 sizes\n" +
    "• your own accent, glass opacity, frame and compact mode\n" +
    "• the old styles are still there\n\n" +
    "Tap the button below to pick a style.",
  es: "✨ <b>¡12 estilos nuevos para el widget!</b>\n\n" +
    "Amber Glass, Cyberpunk Neon, Retro 8-Bit, Tech Carbon, Stealth OLED y 7 más: cristal, neón, marcos de píxeles y carbono.\n\n" +
    "• iguales en iPhone y Android\n" +
    "• para los tamaños 2×2, 4×2 y 4×4\n" +
    "• tu acento, la transparencia del cristal, el marco y el modo compacto\n" +
    "• los estilos de antes siguen ahí\n\n" +
    "Pulsa el botón de abajo para elegir un estilo."
};

const BUTTONS = {
  uk: { pick: "🎨 Обрати стиль", android: "Android: спершу онови застосунок 👇" },
  ru: { pick: "🎨 Выбрать стиль", android: "Android: сначала обнови приложение 👇" },
  en: { pick: "🎨 Pick a style", android: "Android: update the app first 👇" },
  es: { pick: "🎨 Elegir estilo", android: "Android: actualiza la app primero 👇" }
};

function langOf(record) {
  return TEXTS[record && record.lang] ? record.lang : "en";
}

/** The message one person gets, in their language, with the button for their phone. */
function styleMessage(record) {
  const lang = langOf(record);
  const platform = record && record.platform === "android" ? "android" : "ios";
  const keyboard = new InlineKeyboard();
  if (config.WEBAPP_URL) {
    keyboard.webApp(BUTTONS[lang].pick, `${config.WEBAPP_URL}?lang=${lang}&platform=${platform}&open=styles`).row();
  }
  // The new styles need the new app on Android; the iPhone script updates itself.
  if (platform === "android") keyboard.text(tr(lang, "updateApp"), "apk:update").row();
  const text = platform === "android" ? `${TEXTS[lang]}\n\n${BUTTONS[lang].android}` : TEXTS[lang];
  return { text, options: { parse_mode: "HTML", reply_markup: keyboard, link_preview_options: { is_disabled: true } } };
}

function recipients() {
  return readUsers().filter(record => record && /^\d{1,20}$/.test(String(record.id)));
}

function formatDuration(ms) {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} с` : `${Math.floor(seconds / 60)} хв ${seconds % 60} с`;
}

function reportText(report) {
  return [
    "📣 <b>Розсилка «12 нових стилів» завершена</b>",
    "",
    `Отримувачів у списку: ${report.total}`,
    `✅ Доставлено: ${report.sent}`,
    `⏭ Пропущено (вже отримали раніше або повтор): ${report.skipped}`,
    `🚫 Заблокували бота / чат недоступний: ${report.blocked}`,
    `⚠️ Помилки: ${report.failed}`,
    `🔁 Повторних спроб (ліміти Telegram, мережа): ${report.retries}`,
    `⏱ Тривалість: ${formatDuration(report.ms)}`
  ].join("\n");
}

/**
 * Registers /broadcast_styles. Options are for the tests: a fake clock, sleep,
 * delivery log and recipient list. A host without a lasting process (serverless/)
 * gives its saved `pending`, and `startRun` and `isRunning` for its own sending.
 */
function registerStyleBroadcast(bot, options = {}) {
  const now = options.now || Date.now;
  const getRecipients = options.recipients || recipients;
  const makeLog = options.makeLog || (() => createDeliveryLog(deliveryLogPath(config.DATA_DIR, CAMPAIGN)));
  const sleep = options.sleep;
  const delayMs = options.delayMs;
  // One confirmation per preview: the token of the button, its admin and its expiry.
  const pending = options.pending || new Map();
  let running = null;
  const isRunning = options.isRunning || (() => Boolean(running));

  const allowed = ctx => isAdmin(ctx) && ctx.chat && ctx.chat.type === "private";

  async function showPreview(ctx) {
    if (isRunning()) {
      await ctx.reply("⏳ Розсилка вже йде. Звіт прийде, коли вона закінчиться.");
      return;
    }
    const list = getRecipients();
    const log = makeLog();
    const waiting = list.filter(record => !log.has(record.id)).length;
    const preview = styleMessage({ lang: "uk", platform: "ios" });
    await ctx.reply(`👀 <b>Так виглядатиме повідомлення</b> (мова й кнопки — як у кожної людини):\n\n${preview.text}`, {
      parse_mode: "HTML",
      reply_markup: preview.options.reply_markup,
      link_preview_options: { is_disabled: true }
    });
    if (!waiting) {
      await ctx.reply(`Усі ${list.length} людей уже отримали це повідомлення. Надсилати нікому.`);
      return;
    }
    const token = crypto.randomBytes(6).toString("hex");
    for (const [key, entry] of pending) if (entry.expires < now()) pending.delete(key);
    pending.set(token, { adminId: String(ctx.from.id), expires: now() + CONFIRM_TTL_MS });
    const keyboard = new InlineKeyboard()
      .text(`✅ Так, надіслати ${waiting}`, `bcast:go:${token}`)
      .text("✖️ Скасувати", `bcast:cancel:${token}`);
    await ctx.reply(
      `📣 Надіслати це повідомлення <b>${waiting}</b> людям?` +
        (list.length > waiting ? `\n(${list.length - waiting} вже отримали його раніше — їм не прийде вдруге.)` : "") +
        "\n\nПісля підтвердження розсилка йде у фоні з паузами під ліміти Telegram; наприкінці прийде звіт. Кнопка діє 10 хвилин.",
      { parse_mode: "HTML", reply_markup: keyboard }
    );
  }

  bot.command("broadcast_styles", async ctx => {
    if (!allowed(ctx)) {
      await ctx.reply(tr("uk", "accessDenied"));
      return;
    }
    await showPreview(ctx);
  });

  bot.callbackQuery("admin:broadcast_styles", async ctx => {
    if (!allowed(ctx)) {
      await ctx.answerCallbackQuery({ text: tr("uk", "accessDenied"), show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery();
    await showPreview(ctx);
  });

  bot.callbackQuery(/^bcast:(go|cancel):([0-9a-f]{12})$/, async ctx => {
    const [, action, token] = ctx.match;
    const entry = pending.get(token);
    if (!allowed(ctx) || !entry || entry.adminId !== String(ctx.from.id)) {
      await ctx.answerCallbackQuery({ text: "Ця кнопка вже не діє.", show_alert: true });
      return;
    }
    // Used once: a second tap (or a retried update) cannot start a second run.
    pending.delete(token);
    if (action === "cancel") {
      await ctx.answerCallbackQuery({ text: "Скасовано" });
      await ctx.editMessageText("✖️ Розсилку скасовано. Нікому нічого не надіслано.").catch(() => {});
      return;
    }
    if (entry.expires < now()) {
      await ctx.answerCallbackQuery({ text: "Час підтвердження минув. Набери /broadcast_styles ще раз.", show_alert: true });
      return;
    }
    if (isRunning()) {
      await ctx.answerCallbackQuery({ text: "Розсилка вже йде.", show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery({ text: "Почали" });
    await ctx.editMessageText("🚀 Розсилку запущено. Звіт прийде сюди, коли вона закінчиться.").catch(() => {});
    const adminChat = ctx.chat.id;
    console.log("Style broadcast started");
    if (options.startRun) {
      await options.startRun(adminChat);
      return;
    }
    // In the background: the webhook must answer Telegram quickly.
    running = runBroadcast({
      api: bot.api,
      recipients: getRecipients(),
      message: styleMessage,
      log: makeLog(),
      ...(sleep ? { sleep } : {}),
      ...(delayMs !== undefined ? { delayMs } : {}),
      now
    })
      .then(report => {
        console.log(`Style broadcast done: sent ${report.sent}, blocked ${report.blocked}, failed ${report.failed}`);
        return bot.api.sendMessage(adminChat, reportText(report), { parse_mode: "HTML" });
      })
      .catch(error => {
        console.error("Style broadcast stopped:", error.error_code || error.code || error.name);
        return bot.api.sendMessage(adminChat, "⚠️ Розсилка зупинилась через помилку. Ті, хто вже отримав, не отримають удруге — можна запустити /broadcast_styles ще раз.")
          .catch(() => {});
      })
      .finally(() => {
        running = null;
      });
  });

  return { isRunning, waitForRun: () => running || Promise.resolve() };
}

module.exports = { registerStyleBroadcast, styleMessage, recipients, reportText, CAMPAIGN };

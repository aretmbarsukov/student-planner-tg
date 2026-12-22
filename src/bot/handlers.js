"use strict";

const { InputFile } = require("grammy");
const { BOT_TOKEN, USERS_PATH, OWNER_ID } = require("../config");
const { tr, langCallback } = require("../i18n");
const { trackUser, userLanguages, userPlatforms } = require("../data/users");
const { isAdmin } = require("../security/admin");
const { replyWithUsersCsv, replyWithUsersXlsx } = require("../export/replies");
const { extractJson } = require("../schedule/generator");
const {
  clearBotMenuMessages,
  replaceBotMenu,
  langForContext,
  platformForUser,
  mainKeyboard,
  greetingHtml,
  sendPrompt,
  replyAdminDashboard,
  testKeyboard,
  makeTestConfig
} = require("./ui");
const { registerFeedbackHandlers } = require("./feedback");
const { createQuestionDesk } = require("./assistant");
const { waitForRestore } = require("../data/restore");
const { createAssistant } = require("../assistant/model");
const { startConfigDelivery, sendAppUpdate, isApkUpdateRunning, errorSummary } = require("./actions");
const { createJsonParts } = require("./jsonParts");
const { BoundedMap } = require("../utils/boundedMap");
const { registerStyleBroadcast } = require("./broadcastStyles");
const { registerWidgetStyleMenu } = require("./widgetStyle");

const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
// Telegram retries an update for at most a few hours; this covers far more than that.
const MAX_SEEN_UPDATES = 5000;

async function downloadDocumentText(api, document) {
  if (!document) return null;
  if (Number(document.file_size || 0) > MAX_DOCUMENT_BYTES) return null;
  const file = await api.getFile(document.file_id);
  if (!file.file_path) throw new Error("Telegram did not return a file path");
  const response = await fetch(
    `https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`,
    { signal: AbortSignal.timeout(15000) }
  );
  if (!response.ok) throw new Error(`File download failed: ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_DOCUMENT_BYTES) return null;
  return buffer.toString("utf8");
}

// The options replace what this process keeps in memory, for a host that has no
// memory between updates (serverless/), and for the tests.
function registerHandlers(bot, { assistant = createAssistant(), memory, jsonParts: givenParts, broadcast } = {}) {
  // Without an owner nobody could receive the questions the AI cannot answer.
  const desk = OWNER_ID ? createQuestionDesk({ assistant, memory }) : null;
  // A long schedule arrives in several messages; this one says when its end never came.
  const jsonParts = givenParts || createJsonParts({
    onTimeout: (chatId, { lang }) => {
      bot.api.sendMessage(chatId, tr(lang, "jsonIncomplete"), { parse_mode: "HTML" })
        .catch(error => console.error("JSON hint failed:", error.description || error.message));
    }
  });

  // Telegram sends an update again when the webhook did not answer in time. Each
  // update_id is handled once, so a repeat never sends files or messages twice.
  const seenUpdates = new BoundedMap(MAX_SEEN_UPDATES);
  bot.use(async (ctx, next) => {
    const id = ctx.update && ctx.update.update_id;
    if (Number.isInteger(id)) {
      if (seenUpdates.has(id)) return;
      seenUpdates.set(id, true);
    }
    await next();
  });

  // The message that wakes a sleeping server needs the saved language and questions.
  bot.use(async (_ctx, next) => {
    await waitForRestore();
    await next();
  });

  bot.use(async (ctx, next) => {
    if (ctx.from) {
      const platform = platformForUser(ctx.from.id);
      trackUser(ctx.from, langForContext(ctx), platform);
    }
    await next();
  });

  registerFeedbackHandlers(bot, desk);
  if (desk) desk.register(bot);

  bot.command("start", async ctx => {
    const lang = langForContext(ctx);
    userLanguages.set(ctx.from.id, lang);
    await replaceBotMenu(ctx, greetingHtml(lang, ctx), {
      parse_mode: "HTML",
      reply_markup: mainKeyboard(lang, ctx)
    });
  });

  // People's names and usernames are sent only to an admin's private chat, never to a group.
  const canSeeUsers = ctx => isAdmin(ctx) && ctx.chat?.type === "private";

  bot.command("admin", async ctx => {
    if (!canSeeUsers(ctx)) {
      await replaceBotMenu(ctx, tr(langForContext(ctx), "accessDenied"), {
        reply_markup: mainKeyboard(langForContext(ctx), ctx)
      });
      return;
    }
    await replyAdminDashboard(ctx);
  });

  // Only on an admin's confirmation, never on start or deploy.
  registerStyleBroadcast(bot, broadcast);
  registerWidgetStyleMenu(bot);

  bot.command("export_users", async ctx => {
    if (!canSeeUsers(ctx)) {
      await replaceBotMenu(ctx, tr(langForContext(ctx), "accessDenied"), {
        reply_markup: mainKeyboard(langForContext(ctx), ctx)
      });
      return;
    }
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
    await ctx.replyWithDocument(new InputFile(USERS_PATH, "users.json"));
  });

  bot.command("export_csv", async ctx => {
    if (!canSeeUsers(ctx)) {
      await replaceBotMenu(ctx, tr(langForContext(ctx), "accessDenied"), {
        reply_markup: mainKeyboard(langForContext(ctx), ctx)
      });
      return;
    }
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
    await replyWithUsersCsv(ctx);
  });

  bot.command("export_excel", async ctx => {
    if (!canSeeUsers(ctx)) {
      await replaceBotMenu(ctx, tr(langForContext(ctx), "accessDenied"), {
        reply_markup: mainKeyboard(langForContext(ctx), ctx)
      });
      return;
    }
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
    await replyWithUsersXlsx(ctx);
  });

  bot.command("help", async ctx => {
    const lang = langForContext(ctx);
    const questions = desk && tr(lang, desk.isEnabled() ? "helpAi" : "helpAuthor");
    await replaceBotMenu(ctx, [tr(lang, "help"), questions, tr(lang, "menu")].filter(Boolean).join("\n\n"), {
      parse_mode: "HTML",
      reply_markup: mainKeyboard(lang, ctx)
    });
  });

  bot.command("language", async ctx => {
    const lang = langForContext(ctx);
    await replaceBotMenu(ctx, tr(lang, "menu"), { reply_markup: mainKeyboard(lang, ctx) });
  });

  bot.callbackQuery(langCallback("lang"), async ctx => {
    const lang = ctx.match[1];
    userLanguages.set(ctx.from.id, lang);
    await ctx.answerCallbackQuery({ text: tr(lang, "languageChanged") });
    trackUser(ctx.from, lang, platformForUser(ctx.from.id));
    await replaceBotMenu(ctx, greetingHtml(lang, ctx), {
      parse_mode: "HTML",
      reply_markup: mainKeyboard(lang, ctx)
    });
  });

  bot.callbackQuery(/^platform:(ios|android)$/, async ctx => {
    const platform = ctx.match[1];
    userPlatforms.set(ctx.from.id, platform);
    trackUser(ctx.from, langForContext(ctx), platform);
    await ctx.answerCallbackQuery({ text: platform === "android" ? "🤖 Android" : "🍎 iPhone" });
    await replaceBotMenu(ctx, tr(langForContext(ctx), "menu"), {
      reply_markup: mainKeyboard(langForContext(ctx), ctx)
    });
  });

  bot.callbackQuery("apk:update", async ctx => {
    const lang = langForContext(ctx);
    if (isApkUpdateRunning(ctx.chat.id)) {
      await ctx.answerCallbackQuery({ text: tr(lang, "updateBusy") });
      return;
    }
    await ctx.answerCallbackQuery();
    // Not awaited: a slow upload must not time out the webhook, or Telegram would repeat the tap.
    sendAppUpdate(ctx, lang).catch(error => console.error("APK update failed:", error.message));
  });

  // Universal "back to menu" action so no screen is a dead end.
  bot.callbackQuery(langCallback("menu"), async ctx => {
    const lang = ctx.match[1];
    userLanguages.set(ctx.from.id, lang);
    await ctx.answerCallbackQuery();
    await replaceBotMenu(ctx, tr(lang, "menu"), {
      reply_markup: mainKeyboard(lang, ctx)
    });
  });

  bot.callbackQuery(/^admin:(home|export|export_csv|export_xlsx|test)$/, async ctx => {
    if (!canSeeUsers(ctx)) {
      await ctx.answerCallbackQuery({ text: tr(langForContext(ctx), "accessDenied"), show_alert: true });
      return;
    }
    const action = ctx.match[1];
    await ctx.answerCallbackQuery();
    if (action === "export") {
      await ctx.replyWithDocument(new InputFile(USERS_PATH, "users.json"));
    } else if (action === "export_csv") {
      await replyWithUsersCsv(ctx);
    } else if (action === "export_xlsx") {
      await replyWithUsersXlsx(ctx);
    } else if (action === "test") {
      await replaceBotMenu(ctx, "🧪 Обери стан для тестування або перевір доставку:", {
        reply_markup: testKeyboard(langForContext(ctx))
      });
    } else {
      await replyAdminDashboard(ctx);
    }
  });

  bot.callbackQuery(/^admin:state:(in_lesson|big_break|weekend_recap|exam_tomorrow)$/, async ctx => {
    if (!isAdmin(ctx)) {
      await ctx.answerCallbackQuery({ text: tr(langForContext(ctx), "accessDenied"), show_alert: true });
      return;
    }
    const state = ctx.match[1];
    const lang = langForContext(ctx);
    await ctx.answerCallbackQuery({ text: `Test: ${state}` });
    await replaceBotMenu(ctx, tr(lang, "generating"), {
      reply_markup: testKeyboard(lang)
    });
    startConfigDelivery(ctx.api, ctx.chat.id, makeTestConfig(state), lang, ctx.from);
  });

  bot.callbackQuery(/^admin:deliver:(ios|android)$/, async ctx => {
    if (!isAdmin(ctx)) {
      await ctx.answerCallbackQuery({ text: tr(langForContext(ctx), "accessDenied"), show_alert: true });
      return;
    }
    const lang = langForContext(ctx);
    userPlatforms.set(ctx.from.id, ctx.match[1]);
    trackUser(ctx.from, lang, ctx.match[1]);
    await ctx.answerCallbackQuery({ text: `Testing ${ctx.match[1]} delivery` });
    await replaceBotMenu(ctx, tr(lang, "generating"), {
      reply_markup: testKeyboard(lang)
    });
    startConfigDelivery(ctx.api, ctx.chat.id, makeTestConfig("in_lesson"), lang, ctx.from);
  });

  bot.callbackQuery(langCallback("prompt"), async ctx => {
    const lang = ctx.match[1];
    userLanguages.set(ctx.from.id, lang);
    await ctx.answerCallbackQuery();
    await sendPrompt(ctx.api, ctx.chat.id, lang, ctx.callbackQuery.message?.message_id);
  });

  bot.on("message:text", async ctx => {
    const text = ctx.message.text || "";
    if (text.startsWith("/")) return;
    const lang = langForContext(ctx);
    const part = jsonParts.add(ctx.chat.id, ctx.message.message_id, text, { lang });
    if (part && part.wait) return;
    if (!part) {
      if (desk && ctx.chat.type === "private") {
        // Not awaited: the AI is slower than a webhook may be, and Telegram would repeat the message.
        desk.ask(ctx, text);
        return;
      }
      await replaceBotMenu(ctx, tr(lang, "invalidJson"), {
        parse_mode: "HTML",
        reply_markup: mainKeyboard(lang, ctx)
      });
      return;
    }
    let config;
    try {
      config = extractJson(part.done);
    } catch (error) {
      await replaceBotMenu(ctx, tr(lang, "invalidJson"), {
        parse_mode: "HTML",
        reply_markup: mainKeyboard(lang, ctx)
      });
      return;
    }
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
    startConfigDelivery(ctx.api, ctx.chat.id, config, lang, ctx.from);
  });

  bot.on("message:document", async ctx => {
    const lang = langForContext(ctx);
    const document = ctx.message.document;
    if (!document) return;
    const name = (document.file_name || "").toLowerCase();
    if (!name.endsWith(".json") && !name.endsWith(".txt")) {
      await replaceBotMenu(ctx, tr(lang, "invalidJson"), {
        parse_mode: "HTML",
        reply_markup: mainKeyboard(lang, ctx)
      });
      return;
    }
    try {
      const text = await downloadDocumentText(ctx.api, document);
      if (text === null) {
        await replaceBotMenu(ctx, tr(lang, "fileTooLarge"), {
          parse_mode: "HTML",
          reply_markup: mainKeyboard(lang, ctx)
        });
        return;
      }
      const config = extractJson(text);
      await clearBotMenuMessages(ctx.api, ctx.chat.id);
      startConfigDelivery(ctx.api, ctx.chat.id, config, lang, ctx.from);
    } catch (error) {
      console.error("Document config failed:", error.message);
      await replaceBotMenu(ctx, tr(lang, "invalidJson"), {
        parse_mode: "HTML",
        reply_markup: mainKeyboard(lang, ctx)
      });
    }
  });

  bot.catch(error => {
    // Never the whole error: a GrammyError holds the payload with chat ids and texts.
    console.error("Bot error:", errorSummary(error.error || error));
  });

  bot.api
    .setMyCommands([
      { command: "start", description: "Start / open the builder" },
      { command: "language", description: "Change language" },
      { command: "help", description: "How it works" }
    ])
    .catch(() => {});
}

module.exports = { registerHandlers };

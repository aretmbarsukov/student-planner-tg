"use strict";

const { InlineKeyboard } = require("grammy");
const { OWNER_ID } = require("../config");
const { tr } = require("../i18n");
const { readUsers, updateUsers } = require("../data/users");
const { sendFeedback } = require("../services/feedback");
const { BoundedMap } = require("../utils/boundedMap");
const { replaceBotMenu, langForContext } = require("./ui");

const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const LIMIT_WINDOW_MS = 60 * 60 * 1000;
const LIMIT_PER_WINDOW = 5;

function createLimiter() {
  const deliveries = new BoundedMap(10000);
  const recent = userId => {
    const since = Date.now() - LIMIT_WINDOW_MS;
    return (deliveries.get(userId) || []).filter(time => time > since);
  };
  return {
    isLimited: userId => recent(userId).length >= LIMIT_PER_WINDOW,
    record: userId => deliveries.set(userId, [...recent(userId), Date.now()])
  };
}

function findUser(userId) {
  return readUsers().find(user => String(user.id) === String(userId));
}

// What the next text message answers, or null when no feedback is expected.
// Stored with the user because the server may sleep while the person types.
function pendingKind(userId) {
  const pending = findUser(userId)?.feedbackPending;
  if (!pending || !(Date.now() - Date.parse(pending.at) < PENDING_TTL_MS)) return null;
  return pending.kind;
}

function setPending(userId, kind) {
  updateUsers([userId], user => {
    if (kind) user.feedbackPending = { kind, at: new Date().toISOString() };
    else delete user.feedbackPending;
  });
}

// Leaving the "write to the author" screen cancels it; the one-time question
// stays open, because people often look around before they answer.
function cancelWriting(userId) {
  const kind = pendingKind(userId);
  if (kind && kind !== "reply") setPending(userId, null);
}

const menuButton = lang => new InlineKeyboard().text(tr(lang, "backToMenu"), `menu:${lang}`);

async function deliver(ctx, kind, text = "") {
  await sendFeedback({
    api: ctx.api,
    ownerId: OWNER_ID,
    user: ctx.from,
    platform: findUser(ctx.from.id)?.platform || "ios",
    kind,
    text
  });
}

function registerFeedbackHandlers(bot) {
  if (!OWNER_ID) return;
  const limiter = createLimiter();

  bot.callbackQuery("fb:ok", async ctx => {
    const lang = langForContext(ctx);
    await ctx.answerCallbackQuery();
    setPending(ctx.from.id, null);
    await replaceBotMenu(ctx, tr(lang, "feedbackThanks"), { reply_markup: menuButton(lang) });
    if (limiter.isLimited(ctx.from.id)) return;
    try {
      await deliver(ctx, "ok");
      limiter.record(ctx.from.id);
    } catch (error) {
      console.error("Feedback was not delivered:", error.error_code || error.name);
    }
  });

  bot.callbackQuery(/^fb:(bad|idea|write)$/, async ctx => {
    const lang = langForContext(ctx);
    await ctx.answerCallbackQuery();
    setPending(ctx.from.id, ctx.match[1]);
    await replaceBotMenu(ctx, tr(lang, "feedbackPrompt"), { reply_markup: menuButton(lang) });
  });

  bot.callbackQuery(/^menu:/, async (ctx, next) => {
    cancelWriting(ctx.from.id);
    await next();
  });

  bot.on("message", async (ctx, next) => {
    const { text, document } = ctx.message;
    if (!ctx.from || document) return next();
    if (text?.startsWith("/")) {
      cancelWriting(ctx.from.id);
      return next();
    }
    // Braces mean a schedule, which always goes to the usual handler.
    const kind = text?.includes("{") ? null : pendingKind(ctx.from.id);
    if (!kind) return next();

    const lang = langForContext(ctx);
    const reply = key => ctx.reply(tr(lang, key), { reply_markup: menuButton(lang) });
    if (!text) return reply("feedbackTextOnly");
    if (limiter.isLimited(ctx.from.id)) {
      setPending(ctx.from.id, null);
      return reply("feedbackLimit");
    }
    try {
      await deliver(ctx, kind, text);
      limiter.record(ctx.from.id);
    } catch (error) {
      console.error("Feedback was not delivered:", error.error_code || error.name);
      return reply("feedbackFailed");
    }
    setPending(ctx.from.id, null);
    return reply("feedbackThanks");
  });
}

module.exports = { registerFeedbackHandlers };

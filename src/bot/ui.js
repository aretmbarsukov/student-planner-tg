"use strict";

const { InlineKeyboard } = require("grammy");
const { WEBAPP_URL, OWNER_ID, LANGS } = require("../config");
const { tr, detectLang } = require("../i18n");
const { escapeHtml } = require("../utils/strings");
const { readUsers, userMetrics, visitCount, userLanguages, userPlatforms } = require("../data/users");
const { isAdmin, isOwner } = require("../security/admin");
const { buildAiPrompt } = require("../schedule/prompt");
const { apkDownloadKeyboard } = require("../services/apk");
const { inboxKeyboard } = require("../services/feedback");
const { BoundedMap } = require("../utils/boundedMap");

// Message ids of the currently visible bot menu, per chat. Navigation edits the
// existing menu message instead of flooding the chat with new ones.
// Capped: one entry per chat that ever opened the menu would grow forever.
const botMenuMessages = new BoundedMap(5000);

function rememberBotMenuMessage(chatId, messageId) {
  const ids = botMenuMessages.get(chatId) || new Set();
  ids.add(messageId);
  botMenuMessages.set(chatId, ids);
}

// The menus of a chat, for a host that keeps them between runs (serverless/).
const botMenuMessageIds = chatId => [...(botMenuMessages.get(chatId) || [])];

function isNotModified(error) {
  const description = String((error && (error.description || error.message)) || "");
  return /message is not modified/i.test(description);
}

function isNotEditable(error) {
  const description = String((error && (error.description || error.message)) || "");
  return /message can't be edited|message to edit not found|MESSAGE_ID_INVALID/i.test(description);
}

async function clearBotMenuMessages(api, chatId, additionalMessageIds = []) {
  const ids = new Set(botMenuMessages.get(chatId) || []);
  for (const messageId of additionalMessageIds) {
    if (Number.isInteger(messageId)) ids.add(messageId);
  }
  botMenuMessages.delete(chatId);

  for (const messageId of ids) {
    try {
      await api.deleteMessage(chatId, messageId);
    } catch (error) {
      console.warn(`Could not delete previous bot menu message ${messageId}:`, error.message);
    }
  }
}

async function sendBotMenuMessage(api, chatId, text, options = {}) {
  const message = await api.sendMessage(chatId, text, options);
  rememberBotMenuMessage(chatId, message.message_id);
  return message;
}

// Edit the message that carried the pressed button. Falls back to a fresh
// message only when Telegram refuses to edit (media, too old, deleted).
async function editBotMenuMessage(api, chatId, messageId, text, options = {}) {
  try {
    await api.editMessageText(chatId, messageId, text, options);
    rememberBotMenuMessage(chatId, messageId);
    return { message_id: messageId };
  } catch (error) {
    if (isNotModified(error)) {
      rememberBotMenuMessage(chatId, messageId);
      return { message_id: messageId };
    }
    if (!isNotEditable(error)) {
      console.warn("Could not edit bot menu message:", error.message);
    }
    return null;
  }
}

async function replaceBotMenu(ctx, text, options = {}) {
  const callbackMessageId = ctx.callbackQuery?.message?.message_id;
  if (callbackMessageId !== undefined) {
    const edited = await editBotMenuMessage(ctx.api, ctx.chat.id, callbackMessageId, text, options);
    if (edited) return edited;
    // Could not edit: drop the stale screen and send a fresh one.
    await clearBotMenuMessages(ctx.api, ctx.chat.id, [callbackMessageId]);
    return sendBotMenuMessage(ctx.api, ctx.chat.id, text, options);
  }
  await clearBotMenuMessages(ctx.api, ctx.chat.id);
  return sendBotMenuMessage(ctx.api, ctx.chat.id, text, options);
}

// The language the person uses with the bot. After a restart the memory is empty,
// so the saved one wins over the Telegram app language (it may have been chosen).
function langForContext(ctx) {
  if (!ctx || !ctx.from) return detectLang("en");
  const id = ctx.from.id;
  if (userLanguages.has(id)) return userLanguages.get(id);
  const record = readUsers().find(item => String(item.id) === String(id));
  if (record && LANGS.includes(record.lang)) {
    userLanguages.set(id, record.lang);
    return record.lang;
  }
  return detectLang(ctx.from.language_code);
}

function platformForUser(userId) {
  if (userPlatforms.has(userId)) return userPlatforms.get(userId);
  const record = readUsers().find(item => String(item.id) === String(userId));
  const platform = record && record.platform === "android" ? "android" : "ios";
  userPlatforms.set(userId, platform);
  return platform;
}

const menuButton = lang => new InlineKeyboard().text(tr(lang, "backToMenu"), `menu:${lang}`);

function mainKeyboard(lang, ctx = null) {
  const keyboard = new InlineKeyboard();
  const platform = ctx && ctx.from ? platformForUser(ctx.from.id) : "ios";
  if (WEBAPP_URL) {
    keyboard.webApp(tr(lang, "openBuilder"), `${WEBAPP_URL}?lang=${lang}&platform=${platform}`).row();
  }
  // The look apart from the timetable: changing it never asks for the lessons again.
  keyboard.text(tr(lang, "widgetLook"), "ws:home").row();
  keyboard.text(tr(lang, "widgetGet"), "ws:get").row();
  keyboard.text(tr(lang, "aiPromptButton"), `prompt:${lang}`).row();
  keyboard.text("🍎 iPhone", "platform:ios").text("🤖 Android", "platform:android").row();
  if (platform === "android") keyboard.text(tr(lang, "updateApp"), "apk:update").row();
  if (OWNER_ID) keyboard.text(tr(lang, "feedbackWrite"), "fb:write").row();
  if (ctx && isOwner(ctx) && WEBAPP_URL) keyboard.add(...inboxKeyboard().inline_keyboard[0]).row();
  if (ctx && isAdmin(ctx)) keyboard.text("👑 Адмін / Тест", "admin:home").row();
  keyboard
    .text("🇺🇦 UK", "lang:uk")
    .text("🇷🇺 RU", "lang:ru")
    .text("🇬🇧 EN", "lang:en")
    .text("🇪🇸 ES", "lang:es");
  return keyboard;
}

// Browser download of the given release (or the rolling build) plus the way back.
function updateKeyboard(lang, release) {
  const keyboard = apkDownloadKeyboard(lang, release ? release.url : undefined) || new InlineKeyboard();
  return keyboard.row().text(tr(lang, "backToMenu"), `menu:${lang}`);
}

function greetingHtml(lang, ctx) {
  const name = ctx && ctx.from
    ? escapeHtml(ctx.from.first_name || ctx.from.username || "")
    : "";
  const greeting = tr(lang, "greeting", name);
  return OWNER_ID ? `${greeting}\n\n${tr(lang, "greetingQuestions")}` : greeting;
}

async function sendPrompt(api, chatId, lang, messageId = null) {
  const prompt = buildAiPrompt();
  const html = `${tr(lang, "promptIntro")}\n\n<pre>${escapeHtml(prompt)}</pre>`;
  const options = {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: menuButton(lang)
  };
  if (messageId !== null && messageId !== undefined) {
    const edited = await editBotMenuMessage(api, chatId, messageId, html, options);
    if (edited) return edited;
  }
  return sendBotMenuMessage(api, chatId, html, options);
}

// Relative time needs no time zone, unlike a clock time on a UTC server.
function formatAgo(value, nowMs) {
  const time = Date.parse(value);
  if (Number.isNaN(time)) return "—";
  const minutes = Math.floor((nowMs - time) / 60000);
  if (minutes < 1) return "щойно";
  if (minutes < 60) return `${minutes} хв тому`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} год тому`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "вчора" : `${days} дн. тому`;
}

function adminDashboardMessages(metrics = userMetrics(), nowMs = Date.now()) {
  const { total, activeToday, ios, android, users } = metrics;
  const recentFirst = [...users].sort(
    (a, b) => (Date.parse(b.lastSeen) || 0) - (Date.parse(a.lastSeen) || 0)
  );
  const lines = recentFirst.map(user => {
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || "—";
    const username = user.username ? `@${escapeHtml(user.username)}` : "—";
    return `• ${username} · ${escapeHtml(name)} · ${user.platform} · входів: ${visitCount(user)} · ${formatAgo(user.lastSeen, nowMs)}`;
  });
  const messages = [`<b>👑 Admin · тестування</b>\n\nУсього користувачів: ${total}\nАктивні сьогодні: ${activeToday}\niOS: ${ios} · Android: ${android}\n\n${lines.length ? "Користувачі:" : "Користувачів ще немає."}`];
  let chunk = "";
  for (const line of lines) {
    if (chunk.length + line.length + 1 > 3400) {
      messages.push(chunk);
      chunk = "";
    }
    chunk += `${chunk ? "\n" : ""}${line}`;
  }
  if (chunk) messages.push(chunk);
  return messages;
}

async function replyAdminDashboard(ctx) {
  const messages = adminDashboardMessages();
  const callbackMessageId = ctx.callbackQuery?.message?.message_id;

  // Reuse the current screen when we got here from a button, so the admin panel
  // behaves like a normal menu instead of spawning message after message.
  if (callbackMessageId !== undefined) {
    const edited = await editBotMenuMessage(ctx.api, ctx.chat.id, callbackMessageId, messages[0], {
      parse_mode: "HTML",
      reply_markup: adminKeyboard(langForContext(ctx))
    });
    if (edited) {
      for (let index = 1; index < messages.length; index++) {
        await sendBotMenuMessage(ctx.api, ctx.chat.id, messages[index], { parse_mode: "HTML" });
      }
      return;
    }
    await clearBotMenuMessages(ctx.api, ctx.chat.id, [callbackMessageId]);
  } else {
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
  }

  for (let index = 0; index < messages.length; index++) {
    await sendBotMenuMessage(ctx.api, ctx.chat.id, messages[index], {
      parse_mode: "HTML",
      reply_markup: index === 0 ? adminKeyboard(langForContext(ctx)) : undefined
    });
  }
}

function adminKeyboard(lang = "uk") {
  return new InlineKeyboard()
    .text("📊 Excel (.xlsx)", "admin:export_xlsx")
    .text("📄 CSV", "admin:export_csv").row()
    .text("🗂 JSON", "admin:export")
    .text("🧪 Тест-режим", "admin:test").row()
    // Opens a preview and asks to confirm; nothing is sent from this button alone.
    .text("📣 Розсилка: 12 нових стилів", "admin:broadcast_styles").row()
    .text(tr(lang, "backToMenu"), `menu:${lang}`);
}

function testKeyboard(lang = "uk") {
  const keyboard = new InlineKeyboard();
  // The builder fills in the admin's own timetable and sends it to both phones.
  if (WEBAPP_URL) keyboard.webApp("🛠 Тест у конструкторі (iPhone + Android)", `${WEBAPP_URL}?lang=${lang}&dev=tests`).row();
  return keyboard
    .text("На занятті", "admin:state:in_lesson")
    .text("Велика перерва", "admin:state:big_break").row()
    .text("Вихідний огляд", "admin:state:weekend_recap")
    .text("Іспит завтра", "admin:state:exam_tomorrow").row()
    .text("🍎 Тест iOS", "admin:deliver:ios")
    .text("🤖 Тест Android", "admin:deliver:android").row()
    .text("← Адмін", "admin:home")
    .text(tr(lang, "backToMenu"), `menu:${lang}`);
}

function makeTestConfig(state) {
  return {
    profile: { group: "Student Planner Test", defaultRoom: "101" },
    schedule: {
      activeDays: [1, 2, 3, 4, 5],
      slots: [
        { start: "08:30", end: "09:15" },
        { start: "09:35", end: "10:20" }
      ],
      breaks: [{ afterSlot: 1, start: "09:15", end: "09:35", label: "Перерва" }],
      subjects: [
        { name: "Математика", room: "101" },
        { name: "Історія", room: "204" }
      ],
      timetable: {
        "1": ["Математика", "Історія"],
        "2": ["Математика", "Історія"],
        "3": ["Математика", "Історія"],
        "4": ["Математика", "Історія"],
        "5": ["Математика", "Історія"]
      }
    },
    settings: { theme: "aurora", layout: { heroMode: "ring", showStatsRow: true }, debugState: state }
  };
}

async function sendGuide(api, chatId, lang) {
  const keyboard = new InlineKeyboard();
  if (WEBAPP_URL) keyboard.webApp(tr(lang, "openBuilder"), `${WEBAPP_URL}?lang=${lang}`).row();
  keyboard.text(tr(lang, "backToMenu"), `menu:${lang}`);
  try {
    await api.sendMessage(chatId, tr(lang, "guide"), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: keyboard
    });
  } catch (error) {
    console.error("Failed to send install guide:", error.message);
  }
}

module.exports = {
  rememberBotMenuMessage,
  botMenuMessageIds,
  clearBotMenuMessages,
  sendBotMenuMessage,
  editBotMenuMessage,
  replaceBotMenu,
  langForContext,
  platformForUser,
  menuButton,
  mainKeyboard,
  updateKeyboard,
  greetingHtml,
  sendPrompt,
  adminDashboardMessages,
  replyAdminDashboard,
  adminKeyboard,
  testKeyboard,
  makeTestConfig,
  sendGuide
};

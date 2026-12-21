"use strict";

const { InlineKeyboard } = require("grammy");
const { WEBAPP_URL } = require("../config");
const { readUsers, updateUsers } = require("../data/users");
const { tr } = require("../i18n");
const { escapeHtml } = require("../utils/strings");
const { localAsUtc } = require("../utils/reportZone");
const { retryAfterMs } = require("../utils/http");

const MINUTE = 60 * 1000;
const ASK_AFTER_START_MS = 60 * MINUTE;
const ASK_AFTER_FILE_MS = 5 * MINUTE;
// Someone who has just received a file is awake, whatever the clock says.
const FRESH_FILE_MS = 30 * MINUTE;
const QUIET_FROM_HOUR = 22;
const QUIET_UNTIL_HOUR = 9;

const CHECK_INTERVAL_MS = 30 * 1000;
// Longer than two servers overlap during a deploy, so only one of them asks.
const START_DELAY_MS = 4 * MINUTE;
const KEEP_AWAKE_EVERY_MS = 10 * MINUTE;
const MAX_PER_CHECK = 30;
const MAX_SEND_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 15000;
const RETRY_DELAYS_MS = [500, 1500];
const MAX_FEEDBACK_LENGTH = 3000;
const MAX_QUOTE_LENGTH = 300;

const KIND_LABELS = {
  ok: "👍 Все ок",
  bad: "🤔 Щось не так",
  idea: "💡 Ідея",
  reply: "💬 Відповідь на питання",
  write: "💬 Повідомлення автору",
  unknown: "❓ Питання без відповіді",
  wish: "💡 Побажання",
  problem: "🛠 Проблема",
  unhelpful: "👎 Відповідь не допомогла"
};

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// Five minutes after the first file; without a file, an hour after the first start.
function askTime(user) {
  const fileSent = Date.parse(user.fileSentAt);
  return Number.isNaN(fileSent)
    ? Date.parse(user.firstSeen) + ASK_AFTER_START_MS
    : fileSent + ASK_AFTER_FILE_MS;
}

function mayDisturb(user, timeMs) {
  if (timeMs - Date.parse(user.fileSentAt) < FRESH_FILE_MS) return true;
  const hour = new Date(localAsUtc(timeMs)).getUTCHours();
  return hour >= QUIET_UNTIL_HOUR && hour < QUIET_FROM_HOUR;
}

function askKeyboard(lang) {
  return new InlineKeyboard()
    .text(tr(lang, "feedbackOk"), "fb:ok")
    .text(tr(lang, "feedbackBad"), "fb:bad").row()
    .text(tr(lang, "feedbackIdea"), "fb:idea");
}

// Asks every user once what is wrong and what to improve.
function createFeedbackAsker({
  api,
  ownerId,
  isReady,
  save,
  keepAwake,
  now = Date.now,
  pauseMs = 100,
  logger = console
}) {
  const attempts = new Map();
  let busy = false;
  let lastPingAt = -Infinity;

  function mark(ids, nowMs) {
    const at = new Date(nowMs).toISOString();
    updateUsers(ids, user => {
      user.feedbackAskedAt = at;
      user.feedbackPending = { kind: "reply", at };
    });
  }

  function unmark(ids) {
    updateUsers(ids, user => {
      delete user.feedbackAskedAt;
      delete user.feedbackPending;
    });
  }

  async function ask(user) {
    try {
      await api.sendMessage(
        user.id,
        tr(user.lang, "feedbackAsk"),
        { reply_markup: askKeyboard(user.lang) },
        AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      );
    } catch (error) {
      const tries = (attempts.get(user.id) || 0) + 1;
      attempts.set(user.id, tries);
      // Only a clear temporary refusal is repeated. After a lost connection the
      // question may have arrived, and asking twice is worse than not asking.
      const temporary = error.error_code === 429 || error.error_code >= 500;
      if (temporary && tries < MAX_SEND_ATTEMPTS) unmark([user.id]);
      logger.warn("Feedback question was not delivered:", error.error_code || error.name || "unknown error");
    }
  }

  async function runCheck() {
    const nowMs = now();
    const waiting = readUsers().filter(
      user => !user.feedbackAskedAt && String(user.id) !== String(ownerId)
    );

    const due = waiting
      .filter(user => askTime(user) <= nowMs && mayDisturb(user, nowMs))
      .slice(0, MAX_PER_CHECK);
    if (due.length > 0) {
      const ids = due.map(user => user.id);
      // Saved before sending: after a restart nobody may be asked again.
      mark(ids, nowMs);
      if (await save()) {
        for (const user of due) {
          await ask(user);
          await delay(pauseMs);
        }
      } else {
        unmark(ids);
      }
    }

    const soon = waiting.some(user => {
      const time = askTime(user);
      return time > nowMs && time <= nowMs + ASK_AFTER_START_MS && mayDisturb(user, time);
    });
    if (soon && nowMs - lastPingAt >= KEEP_AWAKE_EVERY_MS) {
      lastPingAt = nowMs;
      await keepAwake();
    }
  }

  async function check() {
    if (busy || !isReady()) return;
    busy = true;
    try {
      await runCheck();
    } catch (error) {
      logger.error("Feedback check failed:", error.name || "unknown error");
    } finally {
      busy = false;
    }
  }

  function start() {
    setTimeout(() => {
      check();
      setInterval(check, CHECK_INTERVAL_MS).unref();
    }, START_DELAY_MS).unref();
  }

  return { start, check };
}

// Opens the owner's Mini App; null when the public address is not set.
function inboxKeyboard() {
  return WEBAPP_URL ? new InlineKeyboard().webApp("📥 Питання", `${WEBAPP_URL}/inbox.html`) : null;
}

function feedbackMessage({ user, platform, kind, text }) {
  const name = escapeHtml([user.first_name, user.last_name].filter(Boolean).join(" ") || "Без імені");
  const username = user.username ? ` (@${escapeHtml(user.username)})` : "";
  const header = `<b>${KIND_LABELS[kind] || KIND_LABELS.write}</b>\n` +
    `Від: <a href="tg://user?id=${Number(user.id)}">${name}</a>${username} · ${platform}`;
  if (!text) return header;
  const body = text.length > MAX_FEEDBACK_LENGTH ? `${text.slice(0, MAX_FEEDBACK_LENGTH)}…` : text;
  return `${header}\n\n${escapeHtml(body)}`;
}

// Throws when Telegram keeps refusing.
async function sendWithRetries(api, chatId, html, options = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api.sendMessage(
        chatId,
        html,
        { parse_mode: "HTML", ...options },
        AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      );
    } catch (error) {
      const permanent = error.error_code >= 400 && error.error_code < 500 && error.error_code !== 429;
      if (permanent || attempt >= RETRY_DELAYS_MS.length) throw error;
      await delay(Math.max(RETRY_DELAYS_MS[attempt], retryAfterMs(error)));
    }
  }
}

// Delivers feedback to the owner at once.
function sendFeedback({ api, ownerId, ...feedback }) {
  const keyboard = inboxKeyboard();
  return sendWithRetries(api, ownerId, feedbackMessage(feedback), keyboard ? { reply_markup: keyboard } : {});
}

// Sends the owner's reply to the person who asked; `record` comes from the inbox.
function sendReply({ api, record, text }) {
  const quote = record.question.length > MAX_QUOTE_LENGTH
    ? `${record.question.slice(0, MAX_QUOTE_LENGTH)}…`
    : record.question;
  const html = `<b>${tr(record.lang, "ownerReply")}</b>\n<blockquote>${escapeHtml(quote)}</blockquote>\n${escapeHtml(text)}`;
  return sendWithRetries(api, record.userId, html);
}

module.exports = { createFeedbackAsker, sendFeedback, sendReply, inboxKeyboard };

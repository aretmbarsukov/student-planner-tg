"use strict";

const { InlineKeyboard } = require("grammy");
const { KNOWLEDGE_VERSION } = require("../assistant/knowledge");
const { OWNER_ID } = require("../config");
const { tr, langCallback } = require("../i18n");
const { addRecord, findRecord, listRecords, updateRecords } = require("../data/inbox");
const { listAnswers } = require("../data/answers");
const { waitForRestore } = require("../data/restore");
const { sendFeedback } = require("../services/feedback");
const { BoundedMap } = require("../utils/boundedMap");
const { createLimiter } = require("../utils/limiter");
const { clearBotMenuMessages, sendBotMenuMessage, langForContext, platformForUser, mainKeyboard, menuButton } = require("./ui");

const HOUR = 60 * 60 * 1000;
const MAX_QUESTION_LENGTH = 1000;
const MEMORY_MS = HOUR / 2;
const MEMORY_SIZE = 2;
const TYPING_EVERY_MS = 4500;
// Time for the saved questions to load and for a replaced server to stop.
const MISSED_FIRST_DELAY_MS = 60 * 1000;
const MISSED_RETRY_DELAY_MS = 5 * 60 * 1000;
const MISSED_ATTEMPTS = 5;
// Older questions are not asked again: the person has moved on.
const RETRY_MAX_AGE_MS = 7 * 24 * HOUR;
// At most this many at one start, to stay within the free limits of the AI.
const RETRY_PER_START = 30;

// What each kind of AI reply means for the person (textKey), the inbox (kind,
// open) and the owner (notify).
const OUTCOMES = {
  answer: { kind: "question" },
  hello: { kind: "question", textKey: "aiHello" },
  off_topic: { kind: "question", textKey: "aiOffTopic" },
  unknown: { kind: "question", textKey: "aiUnknown", open: true, notify: "unknown" },
  unavailable: { kind: "question", textKey: "aiUnknown", open: true, notify: "unknown" },
  not_available: { kind: "wish", textKey: "aiWishSaved", open: true, notify: "wish" },
  wish: { kind: "wish", textKey: "aiWishThanks", open: true, notify: "wish" },
  problem: { kind: "problem", textKey: "aiProblemSent", open: true, notify: "problem" }
};

const MEDIA = ["message:photo", "message:voice", "message:audio", "message:video", "message:video_note", "message:animation", "message:sticker"];

// One person has one private chat, so the message number identifies the question
// and a repeated Telegram update finds the same record.
const recordId = (ctx, messageId) => `${ctx.from.id}-${messageId}`;

// Short titles written by the AI, not the words of people.
function knownWishes() {
  const titles = listRecords().filter(record => record.kind === "wish" && record.wish).map(record => record.wish);
  return [...new Set(titles)];
}

// What the AI gets with a question: the base comes from the model itself.
function aiRequest({ question, lang, platform, history = [] }) {
  return { question, lang, platform, history, wishes: knownWishes(), answers: listAnswers() };
}

async function whileTyping(ctx, work) {
  const show = () => ctx.api.sendChatAction(ctx.chat.id, "typing").catch(() => {});
  show();
  const timer = setInterval(show, TYPING_EVERY_MS);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}

// A message with the AI's answer: [text, options].
function aiMessage(lang, messageId, answer, note) {
  return [
    [answer, note, tr(lang, "aiNote")].filter(Boolean).join("\n\n"),
    {
      reply_markup: new InlineKeyboard()
        .text(tr(lang, "aiNotHelpful"), `ai:bad:${messageId}`)
        .text(tr(lang, "backToMenu"), `ai:menu:${lang}`),
      link_preview_options: { is_disabled: true }
    }
  ];
}

// A question or a problem that was only passed on to the author, because the AI
// was off or did not know the answer, and that the owner has not answered. It is
// asked again while the AI has not seen the current knowledge with it.
const isMissed = (record, nowMs = Date.now()) => Boolean(record) &&
  ["question", "problem"].includes(record.kind) && record.open && record.answeredBy === "bot" &&
  !record.reply && !record.unhelpful && record.triedWith !== KNOWLEDGE_VERSION &&
  nowMs - Date.parse(record.at) <= RETRY_MAX_AGE_MS;

// Answers people's questions and keeps them for the owner.
// `memory` keeps the last exchanges of each person.
function createQuestionDesk({ assistant, memory = new BoundedMap(2000) }) {
  const questionLimits = [
    createLimiter({ max: 10, windowMs: HOUR }),
    createLimiter({ max: 30, windowMs: 24 * HOUR })
  ];
  const ownerLimit = createLimiter({ max: 5, windowMs: HOUR });
  const inProgress = new Set();
  const answeredAlbums = new BoundedMap(1000);

  function recall(userId) {
    return (memory.get(userId) || []).filter(item => Date.now() - item.at < MEMORY_MS);
  }

  function save(ctx, fields) {
    return addRecord({
      id: recordId(ctx, ctx.message.message_id),
      name: [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" "),
      username: ctx.from.username,
      lang: langForContext(ctx),
      platform: platformForUser(ctx.from.id),
      ...fields
    });
  }

  // Messages written to the author on purpose: nobody answers them but the owner.
  function saveForOwner(ctx, kind, text) {
    save(ctx, { kind, question: text, open: true });
  }

  async function notifyOwner(ctx, kind, question, answer = "") {
    // Beyond the limit the record still waits in the Mini App.
    if (ownerLimit.isLimited(ctx.from.id)) return;
    ownerLimit.record(ctx.from.id);
    try {
      await sendFeedback({
        api: ctx.api,
        ownerId: OWNER_ID,
        user: ctx.from,
        platform: platformForUser(ctx.from.id),
        kind,
        text: answer ? `${question}\n\n🤖 Бот відповів:\n${answer}` : question
      });
    } catch (error) {
      console.error("Question was not delivered to the owner:", error.error_code || error.name);
    }
  }

  async function answer(ctx, question, delivered) {
    const lang = langForContext(ctx);
    const userId = ctx.from.id;
    const refusal = question.length > MAX_QUESTION_LENGTH ? "aiTooLong"
      : questionLimits.some(limit => limit.isLimited(userId)) ? "aiLimit" : null;
    if (refusal) {
      if (delivered) saveForOwner(ctx, "question", question);
      else await ctx.reply(tr(lang, refusal), { reply_markup: menuButton(lang) });
      return;
    }
    for (const limit of questionLimits) limit.record(userId);

    const history = recall(userId);
    const request = aiRequest({
      question,
      lang,
      platform: platformForUser(userId),
      history: history.map(item => ({ question: item.question, answer: item.answer }))
    });
    // Someone who answered the feedback question does not expect a reply.
    const onWait = ms => {
      if (!delivered) ctx.reply(tr(lang, "aiWait", Math.ceil(ms / 1000))).catch(() => {});
    };
    const result = assistant.isEnabled()
      ? await whileTyping(ctx, () => assistant.ask(request, { onWait }))
      : { type: "unavailable", text: "", wish: "", model: "" };
    const outcome = OUTCOMES[result.type];

    // Delivered feedback has been thanked for and passed on already.
    const note = !delivered && outcome.textKey && tr(lang, outcome.textKey);
    const text = [result.text, note].filter(Boolean).join("\n\n");
    save(ctx, {
      kind: outcome.kind,
      question,
      answer: result.text || text,
      answeredBy: result.text ? "ai" : text && "bot",
      model: result.model,
      triedWith: result.type === "unavailable" ? "" : KNOWLEDGE_VERSION,
      wish: result.wish,
      open: Boolean(outcome.open)
    });
    if (result.text) {
      memory.set(userId, [...history, { question, answer: result.text, at: Date.now() }].slice(-MEMORY_SIZE));
    }

    if (!text) return;
    const message = result.text
      ? aiMessage(lang, ctx.message.message_id, result.text, note)
      : [text, { reply_markup: menuButton(lang) }];
    await Promise.all([
      ctx.reply(...message),
      !delivered && outcome.notify && notifyOwner(ctx, outcome.notify, question, result.text)
    ]);
  }

  // `delivered` means the owner has already received this text as feedback.
  async function ask(ctx, question, { delivered = false } = {}) {
    const id = recordId(ctx, ctx.message.message_id);
    if (inProgress.has(id) || findRecord(id)) return;
    inProgress.add(id);
    try {
      await answer(ctx, question, delivered);
    } catch (error) {
      console.error("Question was not answered:", error.error_code || error.name);
    } finally {
      inProgress.delete(id);
    }
  }

  // Returns false when the AI does not respond and the question should wait.
  async function answerMissedRecord(api, { id, userId, lang, platform, question }) {
    const result = await assistant.ask(aiRequest({ question, lang, platform }));
    if (result.type === "unavailable") return false;
    if (!isMissed(findRecord(id))) return true;

    const outcome = OUTCOMES[result.type];
    // Marked before sending: one lost answer is better than the same one twice.
    updateRecords([id], item => Object.assign(
      item,
      { kind: outcome.kind, wish: result.wish, open: Boolean(outcome.open), model: result.model || "", triedWith: KNOWLEDGE_VERSION },
      result.text && { answer: result.text, answeredBy: "ai" }
    ));
    // The person already knows that the author has the question.
    if (!result.text) return true;

    const messageId = Number(id.split("-")[1]);
    const [text, options] = aiMessage(lang, messageId, result.text, outcome.textKey && tr(lang, outcome.textKey));
    try {
      await api.sendMessage(userId, text, {
        ...options,
        reply_parameters: { message_id: messageId, allow_sending_without_reply: true },
        disable_notification: true
      });
    } catch (error) {
      console.error("Late answer was not delivered:", error.error_code || error.name);
      updateRecords([id], item => { item.open = true; });
    }
    return true;
  }

  // Answers the questions that the AI has missed, the newest first. Returns
  // false when some of them are left for another attempt.
  async function answerMissed(api, limit = RETRY_PER_START) {
    if (!assistant.isEnabled()) return true;
    if (!(await waitForRestore())) return false;
    const missed = listRecords().filter(record => isMissed(record)).slice(0, limit);
    for (const record of missed) {
      if (!(await answerMissedRecord(api, record))) return false;
    }
    return true;
  }

  function scheduleMissed(api, attempt = 1) {
    setTimeout(async () => {
      const finished = await answerMissed(api).catch(error => {
        console.error("Missed questions were not answered:", error.name);
        return false;
      });
      if (!finished && attempt < MISSED_ATTEMPTS) scheduleMissed(api, attempt + 1);
    }, attempt === 1 ? MISSED_FIRST_DELAY_MS : MISSED_RETRY_DELAY_MS).unref();
  }

  function register(bot) {
    scheduleMissed(bot.api);

    bot.callbackQuery(/^ai:bad:(\d{1,15})$/, async ctx => {
      const lang = langForContext(ctx);
      // The ID is built from the verified sender, so only own questions can be found.
      const record = findRecord(recordId(ctx, ctx.match[1]));
      await ctx.answerCallbackQuery({ text: tr(lang, record ? "aiPassedOn" : "aiExpired") });
      if (!record || record.unhelpful) return;
      updateRecords([record.id], item => Object.assign(item, { unhelpful: true, open: true }));
      await notifyOwner(ctx, "unhelpful", record.question, record.answer);
    });

    // Unlike "menu:", leaves the message with the answer in place.
    bot.callbackQuery(langCallback("ai:menu"), async ctx => {
      const lang = ctx.match[1];
      await ctx.answerCallbackQuery();
      await clearBotMenuMessages(ctx.api, ctx.chat.id);
      await sendBotMenuMessage(ctx.api, ctx.chat.id, tr(lang, "menu"), { reply_markup: mainKeyboard(lang, ctx) });
    });

    bot.on(MEDIA, async ctx => {
      if (ctx.chat.type !== "private") return;
      const album = ctx.message.media_group_id;
      if (album) {
        if (answeredAlbums.has(album)) return;
        answeredAlbums.set(album, true);
      }
      const lang = langForContext(ctx);
      const isPhoto = Boolean(ctx.message.photo);
      const keyboard = new InlineKeyboard();
      if (isPhoto) keyboard.text(tr(lang, "aiPromptButton"), `prompt:${lang}`).row();
      keyboard.text(tr(lang, "backToMenu"), `menu:${lang}`);
      await ctx.reply(
        isPhoto ? `${tr(lang, "aiTextOnly")}\n\n${tr(lang, "aiPhotoHint")}` : tr(lang, "aiTextOnly"),
        { reply_markup: keyboard }
      );
    });
  }

  return { register, ask, answerMissed, saveForOwner, isEnabled: () => assistant.isEnabled() };
}

module.exports = { createQuestionDesk, isMissed };

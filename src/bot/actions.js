"use strict";

const { InputFile } = require("grammy");
const { tr } = require("../i18n");
const { incrementGeneratedCount } = require("../data/users");
const { buildScript } = require("../schedule/generator");
const { sendAndroidPlanner, sendApk, getLatestRelease } = require("../services/apk");
const { platformForUser, sendGuide, replaceBotMenu, updateKeyboard } = require("./ui");

// Chats with an APK upload in progress: repeated taps must not send it twice.
const apkUpdatesInProgress = new Set();

async function sendPlanner(api, chatId, code, normalized, lang) {
  const group = normalized.profile.group || "Student Planner";
  await api.sendChatAction(chatId, "upload_document").catch(() => {});
  await api.sendDocument(
    chatId,
    new InputFile(Buffer.from(code, "utf8"), "StudentPlanner.js"),
    { caption: tr(lang, "fileCaption", group) }
  );
  await sendGuide(api, chatId, lang);
}

// Shared delivery step used by the bot, the Mini App API and admin test mode:
// send the generated planner for the target platform and update usage counters.
async function deliverBuilt({ api, chatId, built, lang, platform, user = null }) {
  const targetPlatform = platform || (user && user.id ? platformForUser(user.id) : "ios");

  if (targetPlatform === "android") {
    const apkDelivered = await sendAndroidPlanner(api, chatId, built.normalized, lang);
    if (user) incrementGeneratedCount(user.id);
    return { normalized: built.normalized, platform: "android", apkDelivered };
  }

  await sendPlanner(api, chatId, built.code, built.normalized, lang);
  if (user) incrementGeneratedCount(user.id);
  return { normalized: built.normalized, platform: "ios", apkDelivered: true };
}

async function deliverGenerated({ api, chatId, config, lang, platform, user = null }) {
  const built = await buildScript(config, lang);
  return deliverBuilt({ api, chatId, built, lang, platform, user });
}

async function handleConfig(api, chatId, rawConfig, lang, user = null) {
  const status = await api.sendMessage(chatId, tr(lang, "generating"));

  let built;
  try {
    built = await buildScript(rawConfig, lang);
  } catch (error) {
    console.error("Config generation failed:", error);
    await api.editMessageText(chatId, status.message_id, tr(lang, "generateError")).catch(() => {});
    return;
  }

  try {
    await deliverBuilt({ api, chatId, built, lang, user });
    await api.deleteMessage(chatId, status.message_id).catch(() => {});
  } catch (error) {
    console.error("Failed to deliver generated script:", error);
    await api.editMessageText(chatId, status.message_id, tr(lang, "sendError")).catch(() => {});
  }
}

function isApkUpdateRunning(chatId) {
  return apkUpdatesInProgress.has(chatId);
}

// "Update the app": shows the latest version and sends only the APK, without a schedule.
async function sendAppUpdate(ctx, lang) {
  const chatId = ctx.chat.id;
  if (isApkUpdateRunning(chatId)) return;
  apkUpdatesInProgress.add(chatId);
  try {
    const release = await getLatestRelease();
    const reply_markup = updateKeyboard(lang, release);
    await replaceBotMenu(ctx, tr(lang, "updateScreen", release && release.version), {
      parse_mode: "HTML",
      reply_markup
    });
    let delivered = false;
    try {
      await ctx.api.sendChatAction(chatId, "upload_document").catch(() => {});
      delivered = await sendApk(ctx.api, chatId);
    } catch (error) {
      console.error("Failed to send the APK update:", error.message);
    }
    if (!delivered) await replaceBotMenu(ctx, tr(lang, "updateFailed"), { reply_markup });
  } finally {
    apkUpdatesInProgress.delete(chatId);
  }
}

module.exports = { sendPlanner, deliverBuilt, deliverGenerated, handleConfig, sendAppUpdate, isApkUpdateRunning };

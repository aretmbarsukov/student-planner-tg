"use strict";

const fs = require("fs");
const { InlineKeyboard, InputFile } = require("grammy");
const { APK_URL, APK_PATH, WEBAPP_URL } = require("../config");
const { escapeHtml } = require("../utils/strings");
const { fetchWithRetry } = require("../utils/http");
const { saveSharedPreset } = require("../data/presets");

const APK_CACHE_TTL_MS = 10 * 60 * 1000;
let cachedApkFileId = null;
let cachedApkAt = 0;

function apkDownloadKeyboard(lang) {
  if (!APK_URL) return undefined;
  const label = {
    uk: "⬇️ Скачати APK через браузер",
    ru: "⬇️ Скачать APK через браузер",
    en: "⬇️ Download APK in browser"
  }[lang] || "⬇️ Download APK in browser";
  return new InlineKeyboard().url(label, APK_URL);
}

function isValidApkBuffer(buffer) {
  return Boolean(buffer && buffer.length > 1024 && buffer[0] === 0x50 && buffer[1] === 0x4b);
}

async function fetchApkBuffer() {
  if (fs.existsSync(APK_PATH)) {
    const localBuffer = fs.readFileSync(APK_PATH);
    if (isValidApkBuffer(localBuffer)) return localBuffer;
  }
  if (!APK_URL) return null;
  try {
    const headers = process.env.GITHUB_TOKEN
      ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` }
      : {};
    const response = await fetchWithRetry(APK_URL, { headers }, { retries: 1, timeoutMs: 25000 });
    if (!response.ok) {
      console.warn(`Android APK download failed: HTTP ${response.status}`);
      return null;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!isValidApkBuffer(buffer)) {
      console.warn("Android APK download returned an invalid archive");
      return null;
    }
    return buffer;
  } catch (error) {
    console.error("Android APK download failed:", error.message);
    return null;
  }
}

function androidInstallText(lang, importLink) {
  const copy = {
    uk: "1. Якщо Telegram не відкриває APK, натисни «Скачати APK через браузер» під файлом вище і відкрий завантажений файл у Файлах.\n2. Дозволь установлення з цього джерела в налаштуваннях Android.\n3. Відкрий StudentPlanner.apk і встанови застосунок.\n4. Натисни на файл StudentPlanner-config.json (або «Поділитися» → Student Planner) — або скористайся посиланням вище.",
    ru: "1. Если Telegram не открывает APK, нажми «Скачать APK через браузер» под файлом выше и открой файл в Загрузках.\n2. Разреши установку из этого источника в настройках Android.\n3. Открой StudentPlanner.apk и установи приложение.\n4. Нажми на файл StudentPlanner-config.json (или «Поделиться» → Student Planner) — либо открой ссылку выше.",
    en: "1. If Telegram cannot open the APK, tap “Download APK in browser” under the file above and open it from Downloads.\n2. Allow installs from this source in Android settings.\n3. Open StudentPlanner.apk and install it.\n4. Tap StudentPlanner-config.json (or Share → Student Planner), or use the link above."
  };
  const title = { uk: "📱 Встановлення Android", ru: "📱 Установка Android", en: "📱 Android setup" }[lang] || "📱 Android setup";
  const linkLabel = {
    uk: "🔗 Імпортувати розклад одним дотиком",
    ru: "🔗 Импортировать расписание в одно касание",
    en: "🔗 One-tap schedule import"
  }[lang] || "🔗 One-tap schedule import";
  const linkLine = importLink
    ? `\n\n<a href="${escapeHtml(importLink)}">${linkLabel}</a>`
    : "";
  return `<b>${title}</b>${linkLine}\n\n${escapeHtml(copy[lang] || copy.en)}`;
}

async function sendAndroidPlanner(api, chatId, normalized, lang) {
  const configJson = JSON.stringify(normalized, null, 2);
  const presetId = saveSharedPreset(configJson);
  const httpsImportLink = WEBAPP_URL ? `${WEBAPP_URL}/import?id=${presetId}` : "";
  const keyboard = apkDownloadKeyboard(lang);

  let apkDelivered = false;
  if (cachedApkFileId && Date.now() - cachedApkAt < APK_CACHE_TTL_MS) {
    try {
      await api.sendDocument(chatId, cachedApkFileId, keyboard ? { reply_markup: keyboard } : undefined);
      apkDelivered = true;
    } catch (error) {
      console.warn("Cached APK file_id failed, refreshing:", error.message);
      cachedApkFileId = null;
      cachedApkAt = 0;
    }
  }

  if (!apkDelivered) {
    const apkBuffer = await fetchApkBuffer();
    if (apkBuffer) {
      const sent = await api.sendDocument(
        chatId,
        new InputFile(apkBuffer, "StudentPlanner.apk"),
        keyboard ? { reply_markup: keyboard } : undefined
      );
      if (sent && sent.document && sent.document.file_id) {
        cachedApkFileId = sent.document.file_id;
        cachedApkAt = Date.now();
      }
      apkDelivered = true;
    } else {
      const apkUrl = APK_URL || "https://github.com";
      const unavailable = {
        uk: "⚠️ APK тимчасово недоступний. Завантаж його тут:",
        ru: "⚠️ APK временно недоступен. Скачай его здесь:",
        en: "⚠️ The APK is temporarily unavailable. Download it here:"
      }[lang] || "⚠️ The APK is temporarily unavailable. Download it here:";
      await api.sendMessage(chatId, `${unavailable} ${escapeHtml(apkUrl)}`, {
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        ...(keyboard ? { reply_markup: keyboard } : {})
      });
    }
  }

  await api.sendDocument(chatId, new InputFile(Buffer.from(configJson, "utf8"), "StudentPlanner-config.json"));
  await api.sendMessage(chatId, androidInstallText(lang, httpsImportLink), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true }
  });
  return apkDelivered;
}

module.exports = { sendAndroidPlanner, fetchApkBuffer, apkDownloadKeyboard };

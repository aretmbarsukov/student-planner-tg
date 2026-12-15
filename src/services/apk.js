"use strict";

const fs = require("fs");
const { InlineKeyboard, InputFile } = require("grammy");
const { APK_URL, APK_PATH, GITHUB_REPO, WEBAPP_URL } = require("../config");
const { escapeHtml } = require("../utils/strings");
const { fetchWithRetry } = require("../utils/http");
const { saveSharedPreset } = require("../data/presets");

const APK_NAME = "StudentPlanner.apk";
// Short, because right after a release the old APK would still be offered.
// 30 requests per hour stay below GitHub's anonymous limit of 60.
const RELEASE_TTL_MS = 2 * 60 * 1000;
const RELEASE_MAX_BYTES = 512 * 1024;
const VERSION_TAG = /^v?(\d{1,9}(?:\.\d{1,9}){1,3})$/;

let cachedRelease = null;
let cachedReleaseAt = 0;
let releaseRequest = null;
// Telegram file_id of an uploaded APK; valid only for the version it was uploaded for.
let cachedApk = null;

function githubHeaders() {
  return process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};
}

// { version, url } of a versioned release, or null when the response is not usable.
function parseRelease(data) {
  const match = VERSION_TAG.exec(String((data && data.tag_name) || ""));
  if (!match || !Array.isArray(data.assets)) return null;
  const asset = data.assets.find(item => item && item.name === APK_NAME);
  const expected = `https://github.com/${GITHUB_REPO}/releases/download/${data.tag_name}/${APK_NAME}`;
  return asset && asset.browser_download_url === expected ? { version: match[1], url: expected } : null;
}

async function requestLatestRelease() {
  try {
    const response = await fetchWithRetry(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      { headers: { Accept: "application/vnd.github+json", ...githubHeaders() } },
      { retries: 1, timeoutMs: 5000 }
    );
    if (!response.ok) {
      console.warn(`Latest release check failed: HTTP ${response.status}`);
      return null;
    }
    const text = await response.text();
    return text.length <= RELEASE_MAX_BYTES ? parseRelease(JSON.parse(text)) : null;
  } catch (error) {
    console.warn("Latest release check failed:", error.message);
    return null;
  }
}

// Failures are cached too, so an outage does not cause a request per tap.
async function getLatestRelease() {
  if (!GITHUB_REPO) return null;
  if (cachedReleaseAt && Date.now() - cachedReleaseAt < RELEASE_TTL_MS) return cachedRelease;
  if (!releaseRequest) {
    releaseRequest = requestLatestRelease().then(release => {
      cachedRelease = release;
      cachedReleaseAt = Date.now();
      return release;
    }).finally(() => {
      releaseRequest = null;
    });
  }
  return releaseRequest;
}

function apkDownloadKeyboard(lang, url = APK_URL) {
  if (!url) return undefined;
  const label = {
    uk: "⬇️ Скачати APK через браузер",
    ru: "⬇️ Скачать APK через браузер",
    en: "⬇️ Download APK in browser",
    es: "⬇️ Descargar el APK en el navegador"
  }[lang] || "⬇️ Download APK in browser";
  return new InlineKeyboard().url(label, url);
}

function isValidApkBuffer(buffer) {
  return Boolean(buffer && buffer.length > 1024 && buffer[0] === 0x50 && buffer[1] === 0x4b);
}

async function downloadApk(url) {
  try {
    const response = await fetchWithRetry(url, { headers: githubHeaders() }, { retries: 1, timeoutMs: 25000 });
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

// { buffer, version }: the latest release first, then the rolling build, then a
// local file. The version is null when the source does not guarantee it.
async function fetchApk(release) {
  if (release) {
    const buffer = await downloadApk(release.url);
    if (buffer) return { buffer, version: release.version };
  }
  const rolling = APK_URL ? await downloadApk(APK_URL) : null;
  if (rolling) return { buffer: rolling, version: null };
  if (fs.existsSync(APK_PATH)) {
    const local = fs.readFileSync(APK_PATH);
    if (isValidApkBuffer(local)) return { buffer: local, version: null };
  }
  return null;
}

// Sends the newest APK to the chat. Returns false when no APK could be obtained.
async function sendApk(api, chatId, keyboard) {
  const release = await getLatestRelease();
  const options = version => ({
    ...(version ? { caption: `Student Planner ${version}` } : {}),
    ...(keyboard ? { reply_markup: keyboard } : {})
  });

  if (release && cachedApk && cachedApk.version === release.version) {
    try {
      await api.sendDocument(chatId, cachedApk.fileId, options(release.version));
      return true;
    } catch (error) {
      console.warn("Cached APK file_id failed, refreshing:", error.message);
      cachedApk = null;
    }
  }

  const apk = await fetchApk(release);
  if (!apk) return false;
  const sent = await api.sendDocument(chatId, new InputFile(apk.buffer, APK_NAME), options(apk.version));
  const fileId = sent && sent.document && sent.document.file_id;
  if (fileId && apk.version) cachedApk = { fileId, version: apk.version };
  return true;
}

function androidInstallText(lang, importLink) {
  const copy = {
    uk: "1. Якщо Telegram не відкриває APK, натисни «Скачати APK через браузер» під файлом вище і відкрий завантажений файл у Файлах.\n2. Дозволь установлення з цього джерела в налаштуваннях Android.\n3. Відкрий StudentPlanner.apk і встанови застосунок.\n4. Натисни на файл StudentPlanner-config.json (або «Поділитися» → Student Planner) — або скористайся посиланням вище.",
    ru: "1. Если Telegram не открывает APK, нажми «Скачать APK через браузер» под файлом выше и открой файл в Загрузках.\n2. Разреши установку из этого источника в настройках Android.\n3. Открой StudentPlanner.apk и установи приложение.\n4. Нажми на файл StudentPlanner-config.json (или «Поделиться» → Student Planner) — либо открой ссылку выше.",
    en: "1. If Telegram cannot open the APK, tap “Download APK in browser” under the file above and open it from Downloads.\n2. Allow installs from this source in Android settings.\n3. Open StudentPlanner.apk and install it.\n4. Tap StudentPlanner-config.json (or Share → Student Planner), or use the link above.",
    es: "1. Si Telegram no abre el APK, pulsa «Descargar el APK en el navegador» debajo del archivo de arriba y ábrelo desde Descargas.\n2. Permite instalar apps de este origen en los ajustes de Android.\n3. Abre StudentPlanner.apk e instala la app.\n4. Pulsa el archivo StudentPlanner-config.json (o «Compartir» → Student Planner), o usa el enlace de arriba."
  };
  const title = { uk: "📱 Встановлення Android", ru: "📱 Установка Android", en: "📱 Android setup", es: "📱 Instalación en Android" }[lang] || "📱 Android setup";
  const linkLabel = {
    uk: "🔗 Імпортувати розклад одним дотиком",
    ru: "🔗 Импортировать расписание в одно касание",
    en: "🔗 One-tap schedule import",
    es: "🔗 Importar el horario con un toque"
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

  const apkDelivered = await sendApk(api, chatId, keyboard);
  if (!apkDelivered) {
    const apkUrl = APK_URL || "https://github.com";
    const unavailable = {
      uk: "⚠️ APK тимчасово недоступний. Завантаж його тут:",
      ru: "⚠️ APK временно недоступен. Скачай его здесь:",
      en: "⚠️ The APK is temporarily unavailable. Download it here:",
      es: "⚠️ El APK no está disponible por ahora. Descárgalo aquí:"
    }[lang] || "⚠️ The APK is temporarily unavailable. Download it here:";
    await api.sendMessage(chatId, `${unavailable} ${escapeHtml(apkUrl)}`, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      ...(keyboard ? { reply_markup: keyboard } : {})
    });
  }

  await api.sendDocument(chatId, new InputFile(Buffer.from(configJson, "utf8"), "StudentPlanner-config.json"));
  await api.sendMessage(chatId, androidInstallText(lang, httpsImportLink), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true }
  });
  return apkDelivered;
}

module.exports = { sendAndroidPlanner, sendApk, getLatestRelease, parseRelease, apkDownloadKeyboard, androidInstallText };

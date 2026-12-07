/**
 * Student Planner — Telegram Bot + Mini App backend
 *
 * Responsibilities:
 *  - Serve the Telegram Mini App from ./public
 *  - Expose POST /api/generate for the Mini App
 *  - Run a Grammy bot (long polling) that:
 *      • greets users in their Telegram language (uk / ru / en)
 *      • offers a WebApp button and an AI-photo prompt
 *      • accepts a JSON timetable (text or .json file), normalizes it to the
 *        v3 store schema, injects it into template.js and sends StudentPlanner.js
 *      • sends a beginner-friendly Scriptable installation guide
 */

const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Bot, InlineKeyboard, InputFile, webhookCallback } = require("grammy");

try {
  require("dotenv").config();
} catch (error) {
  // dotenv is optional
}

const PORT = Number(process.env.PORT) || 3000;
const BOT_TOKEN = (process.env.BOT_TOKEN || "").trim();
const WEBAPP_URL = (
  process.env.WEBAPP_URL ||
  process.env.RENDER_EXTERNAL_URL ||
  (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "")
).trim().replace(/\/+$/, "");
const DATA_DIR = path.join(__dirname, "data");
const USERS_PATH = path.join(DATA_DIR, "users.json");
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || "").trim().replace(/^@/, "").toLowerCase();
const ADMIN_IDS = new Set(
  (process.env.ADMIN_IDS || "")
    .split(",")
    .map(value => value.trim())
    .filter(value => /^\d+$/.test(value))
);
const GITHUB_REPO = (process.env.GITHUB_REPO || "aretmbarsukov/student-planner-tg").trim();
const APK_URL = GITHUB_REPO
  ? `https://github.com/${GITHUB_REPO}/releases/download/latest-apk/StudentPlanner.apk`
  : "";
const APK_PATH = path.join(__dirname, "StudentPlanner.apk");

const TEMPLATE_PATH = path.join(__dirname, "template.js");
const PUBLIC_DIR = path.join(__dirname, "public");
const CONFIG_MARKER = /\/\*__USER_CONFIG__\*\/\s*null/;
const LANGS = ["uk", "ru", "en"];

// Telegram webhook authentication. A generated fallback keeps the endpoint
// closed even when the environment variable is missing; set WEBHOOK_SECRET in
// production so the value survives restarts and multiple instances.
const WEBHOOK_SECRET = (process.env.WEBHOOK_SECRET || "").trim() ||
  crypto.randomBytes(32).toString("hex");
const MAX_INIT_DATA_LENGTH = 8192;
const MAX_CONFIG_BYTES = 512 * 1024;
const MAX_LESSONS_PER_DAY = 24;
const MAX_SUBJECTS = 300;
const MAX_EXAMS = 300;
const MAX_GRADES = 500;
const MAX_PRESET_BYTES = 1024 * 1024;

function boundedString(value, maxLength) {
  return String(value == null ? "" : value).slice(0, maxLength);
}

// Embed a value inside a <script> block without allowing "</script>" or
// HTML comment sequences to break out of the JavaScript context.
function jsonForInlineScript(value) {
  return JSON.stringify(value === undefined ? null : value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function isAdmin(ctxOrUser) {
  const user = ctxOrUser && (ctxOrUser.from || ctxOrUser.user || ctxOrUser);
  if (!user || user.id === undefined || user.id === null) return false;
  const id = String(user.id);
  const username = String(user.username || "").replace(/^@/, "").toLowerCase();
  return ADMIN_IDS.has(id) || Boolean(ADMIN_USERNAME && username && username === ADMIN_USERNAME);
}

function readUsers() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(USERS_PATH)) fs.writeFileSync(USERS_PATH, "[]\n", "utf8");
  try {
    const users = JSON.parse(fs.readFileSync(USERS_PATH, "utf8"));
    return Array.isArray(users) ? users : [];
  } catch (error) {
    console.error("Could not read data/users.json:", error.message);
    throw new Error("User data store is invalid");
  }
}

function writeUsers(users) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temporaryPath = `${USERS_PATH}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(users, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(temporaryPath, USERS_PATH);
}

function trackUser(user, lang, platform) {
  if (!user || user.id === undefined || user.id === null) return null;
  const id = String(user.id);
  const users = readUsers();
  const now = new Date().toISOString();
  let record = users.find(item => String(item.id) === id);
  if (!record) {
    record = {
      id,
      username: "",
      firstName: "",
      lastName: "",
      lang: "en",
      platform: "ios",
      firstSeen: now,
      lastSeen: now,
      configsGenerated: 0
    };
    users.push(record);
  }
  record.username = boundedString(user.username || record.username || "", 64).replace(/^@/, "");
  record.firstName = boundedString(user.first_name || user.firstName || record.firstName || "", 128);
  record.lastName = boundedString(user.last_name || user.lastName || record.lastName || "", 128);
  record.lang = LANGS.includes(lang) ? lang : (record.lang || "en");
  record.platform = platform === "android" || platform === "ios" ? platform : (record.platform || "ios");
  record.lastSeen = now;
  writeUsers(users);
  return record;
}

function incrementGeneratedCount(userId) {
  const users = readUsers();
  const record = users.find(item => String(item.id) === String(userId));
  if (!record) return;
  record.configsGenerated = (Number(record.configsGenerated) || 0) + 1;
  record.lastSeen = new Date().toISOString();
  writeUsers(users);
}

function userMetrics() {
  const users = readUsers();
  const today = new Date().toISOString().slice(0, 10);
  return {
    total: users.length,
    activeToday: users.filter(user => String(user.lastSeen || "").slice(0, 10) === today).length,
    ios: users.filter(user => user.platform === "ios").length,
    android: users.filter(user => user.platform === "android").length,
    users
  };
}

const CSV_HEADER = [
  "Telegram ID",
  "Username",
  "First name",
  "Last name",
  "Language",
  "Platform",
  "First seen (UTC)",
  "Last seen (UTC)",
  "Configs generated"
];

function csvTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 16).replace("T", " ");
}

function userRow(user) {
  return [
    user.id,
    user.username || "",
    user.firstName || "",
    user.lastName || "",
    user.lang || "",
    user.platform || "",
    csvTimestamp(user.firstSeen),
    csvTimestamp(user.lastSeen),
    Number(user.configsGenerated) || 0
  ];
}

function csvCell(value) {
  let text = value === undefined || value === null ? "" : String(value);
  // Prevent spreadsheet formula injection (=, +, -, @, tab, CR).
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildUsersCsv(users = readUsers()) {
  const rows = users.map(userRow);
  // BOM keeps Cyrillic readable when Excel opens the file by double-click.
  return `\uFEFF${[CSV_HEADER, ...rows]
    .map(row => row.map(csvCell).join(","))
    .join("\r\n")}\r\n`;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let value = n;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = (crc >>> 8) ^ CRC32_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

// Minimal ZIP writer (stored entries) so we can build a real .xlsx without dependencies.
function zipStore(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data, "utf8");
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 file names
    local.writeUInt16LE(0, 8); // stored, no compression
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralBuffer = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuffer, end]);
}

function xmlText(value) {
  return String(value === undefined || value === null ? "" : value)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function columnName(index) {
  let name = "";
  let value = index + 1;
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

function xlsxCell(ref, value, style, numeric) {
  const styleAttr = style ? ` s="${style}"` : "";
  if (numeric && Number.isFinite(Number(value))) {
    return `<c r="${ref}"${styleAttr}><v>${Number(value)}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${xmlText(value)}</t></is></c>`;
}

function buildUsersXlsx(users = readUsers()) {
  const rows = [CSV_HEADER, ...users.map(userRow)];
  const sheetRows = rows
    .map((row, rowIndex) => {
      const rowNumber = rowIndex + 1;
      const cells = row
        .map((value, columnIndex) =>
          xlsxCell(
            `${columnName(columnIndex)}${rowNumber}`,
            value,
            rowIndex === 0 ? 1 : 0,
            rowIndex > 0 && columnIndex === row.length - 1
          )
        )
        .join("");
      return `<row r="${rowNumber}">${cells}</row>`;
    })
    .join("");
  const lastCell = `${columnName(CSV_HEADER.length - 1)}${Math.max(rows.length, 1)}`;

  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols><col min="1" max="1" width="16" customWidth="1"/><col min="2" max="2" width="20" customWidth="1"/><col min="3" max="4" width="18" customWidth="1"/><col min="5" max="6" width="12" customWidth="1"/><col min="7" max="8" width="20" customWidth="1"/><col min="9" max="9" width="18" customWidth="1"/></cols>
<sheetData>${sheetRows}</sheetData>
<autoFilter ref="A1:${lastCell}"/>
</worksheet>`;

  const files = [
    {
      name: "[Content_Types].xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`
    },
    {
      name: "_rels/.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
    },
    {
      name: "xl/workbook.xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="Users" sheetId="1" r:id="rId1"/></sheets>
</workbook>`
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
    },
    {
      name: "xl/styles.xml",
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`
    },
    { name: "xl/worksheets/sheet1.xml", data: sheet }
  ];

  return zipStore(files);
}

function usersCsvFilename() {
  return `users_${new Date().toISOString().slice(0, 10)}.csv`;
}

function usersXlsxFilename() {
  return `users_${new Date().toISOString().slice(0, 10)}.xlsx`;
}

async function replyWithUsersCsv(ctx) {
  const users = readUsers();
  await ctx.replyWithDocument(
    new InputFile(Buffer.from(buildUsersCsv(users), "utf8"), usersCsvFilename()),
    { caption: `📊 Користувачі: ${users.length}` }
  );
}

async function replyWithUsersXlsx(ctx) {
  const users = readUsers();
  await ctx.replyWithDocument(
    new InputFile(buildUsersXlsx(users), usersXlsxFilename()),
    { caption: `📊 Користувачі: ${users.length}` }
  );
}

const SUBJECT_COLORS = [
  "#38BDF8", "#34D399", "#A78BFA", "#FBBF24", "#FB7185",
  "#F97316", "#2DD4BF", "#C084FC", "#60A5FA", "#A3E635"
];

// ---------------------------------------------------------------------------
// Localization
// ---------------------------------------------------------------------------

const STRINGS = {
  uk: {
    greeting: name => `👋 <b>Привіт${name ? `, ${name}` : ""}!</b>\n\nЯ створю для тебе готовий віджет розкладу для iPhone. Обери дію нижче 👇`,
    openBuilder: "🎨 Відкрити конструктор",
    aiPromptButton: "📸 Фото + AI-промпт",
    languageChanged: "Мову змінено на українську.",
    promptIntro: "Скопіюй цей промпт, надішли його у ChatGPT або Gemini разом із фото розкладу. Потім встав отриманий JSON сюди, у цей чат:",
    generating: "⏳ Приймаю розклад і готую файл StudentPlanner.js…",
    fileCaption: group => `✅ StudentPlanner.js · ${group}`,
    invalidJson: "⚠️ Не вдалося прочитати JSON. Надішли конфігурацію повністю, разом із фігурними дужками { … }. Можна також надіслати .json файлом.",
    generateError: "😔 Не вдалося згенерувати файл. Перевір, що JSON відповідає промпту, і спробуй ще раз.",
    sendError: "😔 Файл згенеровано, але Telegram не зміг його надіслати. Напиши боту /start і спробуй ще раз.",
    notConfigured: "⚠️ Бот запущено без BOT_TOKEN. Додай BOT_TOKEN у змінні середовища.",
    menu: "Обери дію 👇",
    help: "Надішли мені JSON з промпту — і я поверну готовий StudentPlanner.js разом з інструкцією.",
    guide: `<b>📲 Встановлення віджета за 4 кроки</b>

<b>1. Встанови Scriptable</b>
Відкрий App Store і встанови безкоштовний застосунок <a href="https://apps.apple.com/app/scriptable/id1405459188">Scriptable</a>.

<b>2. Імпортуй StudentPlanner.js</b>
Натисни на файл вище → «Поділитися» → вибери <b>Scriptable</b>. Скрипт з'явиться у списку.
Якщо меню «Поділитися» не спрацювало: збережи файл у «Файли», відкрий Scriptable → «+» → вставити код → назви скрипт <b>StudentPlanner</b>.

<b>3. Запусти скрипт один раз</b>
У Scriptable торкнись <b>StudentPlanner</b>. Він одразу збереже твій готовий розклад.

<b>4. Додай віджет на головний екран</b>
Затисни порожнє місце на робочому столі → «+» → знайди <b>Scriptable</b> → вибери розмір → «Додати віджет». Потім затисни віджет → «Редагувати віджет» → Script: <b>StudentPlanner.js</b> → «Готово».

✅ Готово! Віджет показує поточне заняття, дзвінки, завдання та статистику.`
  },
  ru: {
    greeting: name => `👋 <b>Привет${name ? `, ${name}` : ""}!</b>\n\nЯ создам для тебя готовый виджет расписания для iPhone. Выбери действие ниже 👇`,
    openBuilder: "🎨 Открыть конструктор",
    aiPromptButton: "📸 Фото + AI-промпт",
    languageChanged: "Язык изменён на русский.",
    promptIntro: "Скопируй этот промпт, отправь его в ChatGPT или Gemini вместе с фото расписания. Затем вставь полученный JSON сюда, в этот чат:",
    generating: "⏳ Принимаю расписание и готовлю файл StudentPlanner.js…",
    fileCaption: group => `✅ StudentPlanner.js · ${group}`,
    invalidJson: "⚠️ Не удалось прочитать JSON. Отправь конфигурацию полностью, вместе с фигурными скобками { … }. Можно также отправить .json файлом.",
    generateError: "😔 Не удалось сгенерировать файл. Проверь, что JSON соответствует промпту, и попробуй ещё раз.",
    sendError: "😔 Файл сгенерирован, но Telegram не смог его отправить. Напиши боту /start и попробуй снова.",
    notConfigured: "⚠️ Бот запущен без BOT_TOKEN. Добавь BOT_TOKEN в переменные окружения.",
    menu: "Выбери действие 👇",
    help: "Пришли мне JSON из промпта — и я верну готовый StudentPlanner.js вместе с инструкцией.",
    guide: `<b>📲 Установка виджета за 4 шага</b>

<b>1. Установи Scriptable</b>
Открой App Store и установи бесплатное приложение <a href="https://apps.apple.com/app/scriptable/id1405459188">Scriptable</a>.

<b>2. Импортируй StudentPlanner.js</b>
Нажми на файл выше → «Поделиться» → выбери <b>Scriptable</b>. Скрипт появится в списке.
Если меню «Поделиться» не сработало: сохрани файл в «Файлы», открой Scriptable → «+» → вставить код → назови скрипт <b>StudentPlanner</b>.

<b>3. Запусти скрипт один раз</b>
В Scriptable коснись <b>StudentPlanner</b>. Он сразу сохранит твоё готовое расписание.

<b>4. Добавь виджет на главный экран</b>
Зажми пустое место на рабочем столе → «+» → найди <b>Scriptable</b> → выбери размер → «Добавить виджет». Затем зажми виджет → «Изменить виджет» → Script: <b>StudentPlanner.js</b> → «Готово».

✅ Готово! Виджет показывает текущее занятие, звонки, задания и статистику.`
  },
  en: {
    greeting: name => `👋 <b>Hi${name ? `, ${name}` : ""}!</b>\n\nI'll build a ready-to-use schedule widget for your iPhone. Pick an action below 👇`,
    openBuilder: "🎨 Open builder",
    aiPromptButton: "📸 Photo + AI Prompt",
    languageChanged: "Language changed to English.",
    promptIntro: "Copy this prompt, send it to ChatGPT or Gemini together with a photo of your timetable. Then paste the resulting JSON back here into this chat:",
    generating: "⏳ Reading your timetable and preparing StudentPlanner.js…",
    fileCaption: group => `✅ StudentPlanner.js · ${group}`,
    invalidJson: "⚠️ I couldn't read that JSON. Send the complete configuration including the curly braces { … }. You can also send a .json file.",
    generateError: "😔 Couldn't generate the file. Make sure the JSON matches the prompt and try again.",
    sendError: "😔 The file was generated, but Telegram couldn't deliver it. Send /start to the bot and try again.",
    notConfigured: "⚠️ The bot is running without BOT_TOKEN. Add BOT_TOKEN to the environment variables.",
    menu: "Pick an action 👇",
    help: "Send me the JSON from the prompt and I'll return a ready StudentPlanner.js with installation instructions.",
    guide: `<b>📲 Install the widget in 4 steps</b>

<b>1. Install Scriptable</b>
Open the App Store and install the free <a href="https://apps.apple.com/app/scriptable/id1405459188">Scriptable</a> app.

<b>2. Import StudentPlanner.js</b>
Tap the file above → “Share” → choose <b>Scriptable</b>. The script will appear in your script list.
If the Share menu doesn't work: save the file to “Files”, open Scriptable → “+” → paste the code → name it <b>StudentPlanner</b>.

<b>3. Run the script once</b>
In Scriptable, tap <b>StudentPlanner</b>. It immediately saves your pre-configured schedule.

<b>4. Add the widget to the Home Screen</b>
Long-press an empty area of the Home Screen → “+” → search <b>Scriptable</b> → choose a size → “Add Widget”. Then long-press the widget → “Edit Widget” → Script: <b>StudentPlanner.js</b> → “Done”.

✅ Done! The widget shows your current lesson, bell schedule, tasks and statistics.`
  }
};

function tr(lang, key, ...args) {
  const dict = STRINGS[lang] || STRINGS.en;
  const value = dict[key] !== undefined ? dict[key] : STRINGS.en[key];
  return typeof value === "function" ? value(...args) : value;
}

function detectLang(code) {
  const base = String(code || "").toLowerCase().split(/[-_]/)[0];
  return LANGS.includes(base) ? base : "en";
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ---------------------------------------------------------------------------
// AI prompt (copyable, sent as a <pre> block)
// ---------------------------------------------------------------------------

function buildAiPrompt() {
  return `You are my school timetable assistant.

I will send you a photo or screenshot of my class timetable. Read it carefully and return ONLY valid JSON (no explanations, no markdown fences) in exactly this shape:

{
  "profile": {
    "group": "10-A",
    "institution": "",
    "defaultRoom": "204"
  },
  "schedule": {
    "activeDays": [1, 2, 3, 4, 5],
    "slots": [
      { "start": "08:30", "end": "09:15" },
      { "start": "09:25", "end": "10:10" },
      { "start": "10:20", "end": "11:05" },
      { "start": "11:25", "end": "12:10" },
      { "start": "12:20", "end": "13:05" },
      { "start": "13:15", "end": "14:00" }
    ],
    "breaks": [
      { "afterSlot": 3, "start": "11:05", "end": "11:25", "label": "Lunch" }
    ],
    "subjects": [
      { "name": "Mathematics", "teacher": "Ms. Smith", "room": "204", "color": "#38BDF8" },
      { "name": "Physics", "teacher": "Mr. Brown", "room": "301", "color": "#A78BFA" }
    ],
    "timetable": {
      "1": ["Mathematics", "Physics", null, "Mathematics"],
      "2": ["Physics", null, "Mathematics"],
      "3": ["Mathematics", "Physics"],
      "4": ["Physics", "Mathematics"],
      "5": ["Mathematics", null, "Physics"]
    },
    "timetableB": null,
    "alternatingWeeks": false
  }
}

Rules:
1. Day numbers: Monday = 1, Tuesday = 2, Wednesday = 3, Thursday = 4, Friday = 5, Saturday = 6, Sunday = 0.
2. Times must be 24-hour HH:MM. If the photo only shows lesson numbers, invent a realistic bell schedule starting at 08:30 with 45-minute lessons and 10-minute breaks.
3. Every subjects[] entry must have name, teacher, room and a vibrant hex color. Colors must be different.
4. timetable maps each day number to an array in lesson order. Use the subject name exactly as written in subjects[].name, or null for a free slot.
5. Include every active day in both "activeDays" and "timetable".
6. If the timetable repeats every week: "alternatingWeeks": false and "timetableB": null.
7. If Week 1 and Week 2 are different: "alternatingWeeks": true. Put Week 1 in "timetable" and Week 2 in "timetableB" (same shape as "timetable").
8. Return JSON only. Do not wrap it in \`\`\`.

After you output the JSON, I will paste it into a Telegram bot that builds my iPhone widget.`;
}

// ---------------------------------------------------------------------------
// Normalization helpers (any loose AI/user JSON -> v3 store schema)
// ---------------------------------------------------------------------------

const DAY_ALIASES = {};

function normalizeWord(value) {
  return String(value == null ? "" : value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9а-яіїєґё]+/gi, " ")
    .trim();
}

function registerDay(number, names) {
  DAY_ALIASES[String(number)] = number;
  for (const name of names) DAY_ALIASES[normalizeWord(name)] = number;
}

registerDay(0, ["sunday", "sun", "domingo", "dom", "нд", "вс", "неділя", "неделя", "воскресенье", "воскресение"]);
registerDay(1, ["monday", "mon", "lunes", "lun", "пн", "понеділок", "понедельник"]);
registerDay(2, ["tuesday", "tue", "tues", "martes", "mar", "вт", "вівторок", "вторник"]);
registerDay(3, ["wednesday", "wed", "miercoles", "mie", "ср", "середа", "среда"]);
registerDay(4, ["thursday", "thu", "thur", "thurs", "jueves", "jue", "чт", "четвер"]);
registerDay(5, ["friday", "fri", "viernes", "vie", "пт", "п'ятниця", "пятница"]);
registerDay(6, ["saturday", "sat", "sabado", "sab", "сб", "субота", "суббота"]);

function toDayNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    let day = Math.trunc(value);
    if (day === 7) day = 0;
    return day >= 0 && day <= 6 ? day : null;
  }
  const raw = String(value).trim();
  if (/^\d+$/.test(raw)) {
    let day = parseInt(raw, 10);
    if (day === 7) day = 0;
    return day >= 0 && day <= 6 ? day : null;
  }
  const key = normalizeWord(raw);
  return Object.prototype.hasOwnProperty.call(DAY_ALIASES, key) ? DAY_ALIASES[key] : null;
}

function parseTime(value) {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d{1,2})[\s:.](\d{2})(?:\s*([ap])\.?m\.?)?$/i);
  if (!match) return null;
  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const suffix = (match[3] || "").toLowerCase();
  if (suffix === "p" && hours < 12) hours += 12;
  if (suffix === "a" && hours === 12) hours = 0;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function toMinutes(hhmm) {
  const parsed = parseTime(hhmm);
  if (!parsed) return 0;
  const [h, m] = parsed.split(":").map(Number);
  return h * 60 + m;
}

function minutesToHHMM(minutes) {
  const normalized = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(normalized / 60)).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}

function normalizeColor(value) {
  const raw = String(value || "").trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toUpperCase();
  if (/^#[0-9a-f]{3}$/i.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toUpperCase();
  }
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw.toUpperCase()}`;
  return null;
}

function looksLikeFree(value) {
  const key = normalizeWord(value);
  return !key || [
    "free", "none", "null", "empty", "window", "break", "lunch",
    "вільно", "свободно", "окно", "вікно", "перерва", "перемена", "обід", "обед",
    "libre", "descanso"
  ].includes(key);
}

function makeSubjectId(name, index) {
  const slug = normalizeWord(name)
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return slug ? `${slug}_${index}` : `subj_${index}`;
}

function createSubjectRegistry(rawSubjects, defaultRoom) {
  const subjects = [];
  const byName = new Map();
  const byId = new Map();
  let colorCursor = 0;

  function nextColor() {
    const color = SUBJECT_COLORS[colorCursor % SUBJECT_COLORS.length];
    colorCursor++;
    return color;
  }

  function register(name, extra = {}) {
    const cleanName = boundedString(name == null ? "" : name, 120).trim();
    if (!cleanName) return null;
    const key = normalizeWord(cleanName);
    if (subjects.length >= MAX_SUBJECTS) return byName.get(key) || null;
    if (byName.has(key) && !extra.id) {
      const existing = byName.get(key);
      if (!existing.teacher && extra.teacher) existing.teacher = String(extra.teacher);
      if (!existing.room && extra.room) existing.room = String(extra.room);
      if (!existing.note && extra.note) existing.note = String(extra.note);
      if (!existing.url && extra.url) existing.url = String(extra.url);
      if (existing.color === undefined || !existing.color) existing.color = normalizeColor(extra.color) || nextColor();
      return existing;
    }

    let id = extra.id ? boundedString(extra.id, 64).trim() : "";
    if (!id || byId.has(id)) id = makeSubjectId(cleanName, subjects.length + 1);
    while (byId.has(id)) id = `${makeSubjectId(cleanName, subjects.length + 1)}${subjects.length}`;

    const note = boundedString(extra.note || "", 500);
    const subject = {
      id,
      name: cleanName,
      teacher: boundedString(extra.teacher || "", 120),
      room: boundedString(extra.room || extra.classroom || extra.auditorium || note || defaultRoom || "", 120),
      color: normalizeColor(extra.color) || nextColor(),
      note,
      url: boundedString(extra.url || "", 2048)
    };
    subjects.push(subject);
    byName.set(key, subject);
    byId.set(id, subject);
    return subject;
  }

  if (Array.isArray(rawSubjects)) {
    for (const item of rawSubjects.slice(0, MAX_SUBJECTS * 2)) {
      if (typeof item === "string") {
        register(item);
      } else if (item && typeof item === "object") {
        const name = item.name || item.subject || item.title;
        if (name) register(name, item);
      }
    }
  } else if (rawSubjects && typeof rawSubjects === "object") {
    for (const [name, value] of Object.entries(rawSubjects).slice(0, MAX_SUBJECTS * 2)) {
      if (value && typeof value === "object") register(name, value);
      else if (typeof value === "string" && value.trim()) register(value, { name });
    }
  }

  return { subjects, register, byId, byName };
}

function cellToSubjectId(cell, registry, defaultRoom) {
  if (cell === null || cell === undefined) return null;
  if (typeof cell === "object" && !Array.isArray(cell)) {
    const name = cell.name || cell.subject || cell.title || cell.id;
    if (!name) return null;
    const subject = registry.register(name, {
      id: cell.id,
      teacher: cell.teacher || cell.professor,
      room: cell.room || cell.classroom || cell.auditorium,
      note: cell.note,
      color: cell.color
    });
    return subject ? subject.id : null;
  }
  const text = String(cell).trim();
  if (!text || looksLikeFree(text)) return null;
  if (registry.byId.has(text)) return text;
  const subject = registry.register(text, { room: defaultRoom });
  return subject ? subject.id : null;
}

function parseCellList(list, registry, defaultRoom, slotCount) {
  const out = [];
  if (Array.isArray(list)) {
    const positional = list.some(item =>
      item && typeof item === "object" && !Array.isArray(item) &&
      (item.period !== undefined || item.slot !== undefined || item.lesson !== undefined)
    );

    if (positional) {
      for (const item of list.slice(0, MAX_LESSONS_PER_DAY * 4)) {
        const period = Number(item && (item.period ?? item.slot ?? item.lesson));
        if (!Number.isFinite(period) || period < 1) continue;
        const target = Math.trunc(period) - 1;
        // Reject absurd lesson indexes instead of allocating a sparse array
        // with billions of slots (CPU/memory denial of service).
        if (target < 0 || target >= MAX_LESSONS_PER_DAY) continue;
        const cell = item.subject || item.name || item.title || item;
        out[target] = cellToSubjectId(cell, registry, defaultRoom);
      }
    } else {
      for (const item of list.slice(0, MAX_LESSONS_PER_DAY)) {
        out.push(cellToSubjectId(item, registry, defaultRoom));
      }
    }
  } else if (list && typeof list === "object") {
    const entries = Object.entries(list).sort((a, b) => {
      const na = Number(a[0]);
      const nb = Number(b[0]);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return 0;
    });
    for (const [, value] of entries.slice(0, MAX_LESSONS_PER_DAY)) {
      out.push(cellToSubjectId(value, registry, defaultRoom));
    }
  }

  for (let i = 0; i < out.length; i++) {
    if (out[i] === undefined) out[i] = null;
  }
  if (Number.isFinite(slotCount) && slotCount > 0) {
    while (out.length < slotCount) out.push(null);
  }
  return out;
}

function createEmptyWeek() {
  const week = {};
  for (let day = 0; day <= 6; day++) week[String(day)] = [];
  return week;
}

function parseWeek(rawWeek, registry, defaultRoom, slotCount) {
  const week = createEmptyWeek();
  if (!rawWeek) return week;

  const applyDay = (day, list) => {
    if (day === null) return;
    week[String(day)] = parseCellList(list, registry, defaultRoom, 0);
  };

  if (Array.isArray(rawWeek)) {
    if (rawWeek.length > 0 && rawWeek.every(Array.isArray)) {
      rawWeek.slice(0, 7).forEach((list, index) => applyDay(index, list));
      return week;
    }

    for (const item of rawWeek.slice(0, 1000)) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const day = toDayNumber(item.day ?? item.weekday ?? item.dayOfWeek ?? item.dayIndex);
      if (day === null) continue;

      const period = Number(item.period ?? item.slot ?? item.lesson ?? item.index);
      if (Number.isFinite(period) && period >= 1) {
        const list = week[String(day)];
        const target = Math.trunc(period) - 1;
        if (target >= MAX_LESSONS_PER_DAY) continue;
        while (list.length <= target && list.length < MAX_LESSONS_PER_DAY) list.push(null);
        list[target] = cellToSubjectId(item.subject || item.name || item.title || item, registry, defaultRoom);
      } else {
        applyDay(day, item.lessons ?? item.subjects ?? item.classes ?? item.periods ?? item.slots ?? []);
      }
    }
    return week;
  }

  if (typeof rawWeek === "object") {
    for (const [key, value] of Object.entries(rawWeek)) {
      const day = toDayNumber(key);
      if (day !== null) applyDay(day, value);
    }
  }
  return week;
}

function normalizeActiveDays(rawDays, week, alternateWeek) {
  const days = [];
  const push = value => {
    const day = toDayNumber(value);
    if (day !== null && !days.includes(day)) days.push(day);
  };

  if (Array.isArray(rawDays)) {
    for (const item of rawDays) push(item);
  } else if (typeof rawDays === "string") {
    rawDays.split(/[,;|/]+/).forEach(push);
  } else if (rawDays && typeof rawDays === "object") {
    for (const [key, value] of Object.entries(rawDays)) if (value) push(key);
  }

  if (days.length === 0) {
    const sources = [week, alternateWeek].filter(Boolean);
    const counts = {};
    for (const source of sources) {
      for (let day = 0; day <= 6; day++) {
        const list = source[String(day)] || [];
        if (list.some(Boolean)) counts[day] = (counts[day] || 0) + 1;
      }
    }
    Object.keys(counts).map(Number).forEach(day => days.push(day));
  }

  if (days.length === 0) return [1, 2, 3, 4, 5];
  return days.sort((a, b) => a - b);
}

function normalizeSlots(rawSlots, startTime, duration, gap, extraBreaks, minimumCount) {
  const explicit = Array.isArray(rawSlots)
    ? rawSlots.filter(Boolean).slice(0, MAX_LESSONS_PER_DAY)
    : [];
  const slots = [];
  const startMinutes = toMinutes(parseTime(startTime) || "08:30");

  for (let i = 0; i < explicit.length; i++) {
    const item = explicit[i];
    const rawStart = typeof item === "string"
      ? (item.match(/^\s*([0-2]?\d[:.][0-5]\d)/) || [])[1]
      : item.start ?? item.from ?? item.begin ?? item.time;
    let start = parseTime(rawStart);
    let end = parseTime(typeof item === "string" ? (item.match(/[-–]\s*([0-2]?\d[:.][0-5]\d)/) || [])[1] : item.end ?? item.to ?? item.finish);
    const previousEnd = slots.length ? toMinutes(slots[slots.length - 1].end) : null;
    if (!start) start = minutesToHHMM(previousEnd !== null ? previousEnd + gap : startMinutes + i * (duration + gap));
    if (!end || toMinutes(end) <= toMinutes(start)) end = minutesToHHMM(toMinutes(start) + duration);
    slots.push({ slot: slots.length + 1, start, end });
  }

  const targetCount = Math.min(MAX_LESSONS_PER_DAY, Math.max(
    explicit.length,
    Number.isFinite(Number(minimumCount)) ? Math.trunc(Number(minimumCount)) : 0,
    explicit.length > 0 ? 0 : 6
  ));

  while (slots.length < targetCount) {
    const previousSlotNumber = slots.length;
    let nextStart;
    if (slots.length === 0) {
      nextStart = startMinutes;
    } else {
      const previousEnd = toMinutes(slots[slots.length - 1].end);
      nextStart = previousEnd + gap + (extraBreaks[previousSlotNumber] || 0);
    }
    slots.push({
      slot: slots.length + 1,
      start: minutesToHHMM(nextStart),
      end: minutesToHHMM(nextStart + duration)
    });
  }
  return slots;
}

function normalizeBreaks(rawBreaks, slots, gap) {
  if (!Array.isArray(rawBreaks)) return [];
  const result = [];
  for (let index = 0; index < rawBreaks.length && result.length < 10; index++) {
    const item = rawBreaks[index];
    if (!item || typeof item !== "object") continue;
    let afterSlot = Number(item.afterSlot ?? item.after ?? item.afterLesson ?? item.afterPeriod);
    if (!Number.isFinite(afterSlot)) afterSlot = 1;
    afterSlot = Math.min(Math.max(Math.trunc(afterSlot), 1), Math.max(slots.length, 1));

    let start = parseTime(item.start ?? item.from ?? item.begin);
    let end = parseTime(item.end ?? item.to ?? item.finish);
    if (!start && slots[afterSlot - 1]) start = slots[afterSlot - 1].end;
    const minutes = Number(item.minutes ?? item.duration ?? item.length);
    if (!end && start) end = minutesToHHMM(toMinutes(start) + (Number.isFinite(minutes) && minutes > 0 ? minutes : gap));
    if (!start) start = "11:00";
    if (!end || toMinutes(end) <= toMinutes(start)) end = minutesToHHMM(toMinutes(start) + gap);

    result.push({
      id: String(item.id || `brk_${index + 1}`),
      afterSlot,
      start,
      end,
      label: String(item.label || item.name || "")
    });
  }
  return result;
}

function normalizeAttendance(rawAttendance) {
  if (!rawAttendance || typeof rawAttendance !== "object" || Array.isArray(rawAttendance)) return {};
  const result = {};
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(rawAttendance)) {
    if (count >= MAX_SUBJECTS) break;
    if (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) continue;
    const key = boundedString(rawKey, 64);
    if (!key) continue;
    result[key] = {
      present: Math.max(0, Math.trunc(Number(rawValue.present) || 0)),
      absent: Math.max(0, Math.trunc(Number(rawValue.absent) || 0))
    };
    count++;
  }
  return result;
}

function pickFirst(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return undefined;
}

function normalizeConfig(raw, lang) {
  let source = raw;
  if (source && typeof source === "object" && source.config && typeof source.config === "object" &&
      !source.schedule && !source.profile) {
    source = source.config;
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) source = {};

  const profileSource = source.profile && typeof source.profile === "object" ? source.profile : source;
  const scheduleSource = source.schedule && typeof source.schedule === "object" ? source.schedule : source;

  const defaultRoom = String(pickFirst(
    profileSource.defaultRoom,
    profileSource.room,
    source.defaultRoom,
    ""
  ) || "");

  const group = boundedString(pickFirst(
    profileSource.group,
    profileSource.class,
    profileSource.className,
    profileSource.groupName,
    source.group,
    source.class,
    source.className,
    ""
  ) || "", 120);

  const institution = boundedString(pickFirst(
    profileSource.institution,
    profileSource.school,
    profileSource.university,
    source.institution,
    source.school,
    ""
  ) || "", 200);

  const course = boundedString(pickFirst(
    profileSource.course,
    profileSource.grade,
    profileSource.year,
    source.course,
    source.grade,
    ""
  ) || "", 60);

  const rawSubjects = pickFirst(
    scheduleSource.subjects,
    (Array.isArray(scheduleSource.lessons) &&
      !scheduleSource.lessons.some(item => item && typeof item === "object" && (item.day !== undefined || item.weekday !== undefined)))
      ? scheduleSource.lessons
      : undefined,
    (Array.isArray(source.lessons) &&
      !source.lessons.some(item => item && typeof item === "object" && (item.day !== undefined || item.weekday !== undefined)))
      ? source.lessons
      : undefined,
    source.subjects,
    []
  );
  const registry = createSubjectRegistry(Array.isArray(rawSubjects) ? rawSubjects : [], defaultRoom);

  let timetableSource = pickFirst(
    scheduleSource.timetable,
    scheduleSource.weekA,
    scheduleSource.week1,
    source.timetable,
    source.weeklyTimetable,
    null
  );
  let timetableBSource = pickFirst(
    scheduleSource.timetableB,
    scheduleSource.weekB,
    scheduleSource.week2,
    scheduleSource.oddWeek,
    source.timetableB,
    null
  );

  if (scheduleSource.weeks && Array.isArray(scheduleSource.weeks) && scheduleSource.weeks.length >= 2) {
    timetableSource = timetableSource || scheduleSource.weeks[0];
    timetableBSource = timetableBSource || scheduleSource.weeks[1];
  } else if (scheduleSource.weeks && typeof scheduleSource.weeks === "object") {
    timetableSource = timetableSource || scheduleSource.weeks["1"] || scheduleSource.weeks.week1;
    timetableBSource = timetableBSource || scheduleSource.weeks["2"] || scheduleSource.weeks.week2;
  }

  if (!timetableSource && Array.isArray(scheduleSource.lessons)) {
    timetableSource = scheduleSource.lessons;
  }
  if (!timetableSource && scheduleSource.days && typeof scheduleSource.days === "object" && !Array.isArray(scheduleSource.days)) {
    timetableSource = scheduleSource.days;
  }
  if (!timetableSource && source.days && typeof source.days === "object" && !Array.isArray(source.days)) {
    timetableSource = source.days;
  }

  const weekA = parseWeek(timetableSource, registry, defaultRoom, 0);
  const weekB = parseWeek(timetableBSource, registry, defaultRoom, 0);

  let maxLessons = 0;
  for (const week of [weekA, weekB]) {
    for (let day = 0; day <= 6; day++) maxLessons = Math.max(maxLessons, (week[String(day)] || []).length);
  }

  const duration = Math.min(180, Math.max(20, Number(
    pickFirst(scheduleSource.lessonDuration, scheduleSource.duration, source.lessonDuration, 45)
  ) || 45));
  const gap = Math.min(120, Math.max(0, Number(
    pickFirst(scheduleSource.breakDuration, scheduleSource.defaultBreak, source.breakDuration, 10)
  ) || 0));
  const startTime = parseTime(pickFirst(
    scheduleSource.startTime,
    scheduleSource.firstStart,
    scheduleSource.firstLessonStart,
    source.startTime,
    "08:30"
  )) || "08:30";

  const extraBreakMap = {};
  const extraBreakSource = pickFirst(scheduleSource.extraBreaks, source.extraBreaks, []);
  if (Array.isArray(extraBreakSource)) {
    for (const item of extraBreakSource) {
      if (!item || typeof item !== "object") continue;
      const after = Number(item.afterSlot ?? item.after ?? item.afterLesson);
      const minutes = Number(item.minutes ?? item.extraMinutes ?? item.duration ?? item.length);
      if (Number.isFinite(after) && after >= 1) {
        extraBreakMap[Math.trunc(after)] = Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
      }
    }
  }

  const declaredCount = Number(pickFirst(
    scheduleSource.slotsCount,
    scheduleSource.lessonsPerDay,
    source.slotsCount,
    source.lessonsPerDay,
    0
  ));
  const minimumCount = Math.min(
    MAX_LESSONS_PER_DAY,
    Math.max(maxLessons, Number.isFinite(declaredCount) ? Math.trunc(declaredCount) : 0)
  );
  const slots = normalizeSlots(
    pickFirst(scheduleSource.slots, scheduleSource.bellSchedule, scheduleSource.periods, []),
    startTime,
    duration,
    gap,
    extraBreakMap,
    minimumCount
  );

  for (const week of [weekA, weekB]) {
    for (let day = 0; day <= 6; day++) {
      const list = week[String(day)] || [];
      while (list.length < slots.length) list.push(null);
      week[String(day)] = list;
    }
  }

  const activeDays = normalizeActiveDays(
    pickFirst(scheduleSource.activeDays, scheduleSource.studyDays, source.activeDays, source.days, []),
    weekA,
    weekB
  );

  const breaks = normalizeBreaks(
    pickFirst(scheduleSource.breaks, source.breaks, []),
    slots,
    gap
  );

  const hasWeekB = Object.keys(weekB).some(day => (weekB[day] || []).some(Boolean));
  const alternatingWeeks = Boolean(
    scheduleSource.alternatingWeeks ??
    source.alternatingWeeks ??
    hasWeekB
  );

  const requestedLang = pickFirst(lang, source.settings && source.settings.language);
  const outputLang = LANGS.includes(requestedLang) ? requestedLang : detectLang(requestedLang);

  const settingsSource = source.settings && typeof source.settings === "object" ? source.settings : {};
  const allowedThemes = [
    "system", "minimal_light", "minimal_dark", "oled", "aurora", "sunset",
    "mint", "paper", "nord", "cyber", "latte", "swiss_grid", "sakura",
    "matrix", "rgb_gamer", "ocean", "solaris", "light", "dark", "graphite"
  ];
  const allowedAccents = ["blue", "indigo", "emerald", "amber", "rose", "teal"];
  const blockIds = ["timeline", "tasks", "exams", "next_day", "free_windows"];
  const statTileIds = ["tasks", "exams", "load", "streak", "lessons_left", "gpa", "attendance"];
  const layoutSource = settingsSource.layout && typeof settingsSource.layout === "object"
    ? settingsSource.layout
    : {};
  const collectIds = (value, allowed, fallback) => {
    const values = Array.isArray(value) ? value : fallback;
    return [...new Set(values.filter(id => allowed.includes(id)))];
  };
  const leftBlocks = collectIds(layoutSource.leftBlocks, blockIds, ["timeline"]);
  const rightBlocks = collectIds(layoutSource.rightBlocks, blockIds, ["tasks", "exams"])
    .filter(id => !leftBlocks.includes(id));
  const statTiles = collectIds(layoutSource.statTiles, statTileIds, ["tasks", "exams", "load"]);
  for (const id of ["tasks", "exams", "load"]) {
    if (statTiles.length >= 3) break;
    if (!statTiles.includes(id)) statTiles.push(id);
  }
  const layout = {
    heroMode: ["ring", "compact", "minimal_text", "hidden"].includes(layoutSource.heroMode)
      ? layoutSource.heroMode
      : "ring",
    showStatsRow: layoutSource.showStatsRow !== false,
    statTiles: statTiles.slice(0, 3),
    leftBlocks,
    rightBlocks,
    showBreaks: layoutSource.showBreaks !== false,
    showRooms: layoutSource.showRooms !== false,
    showTeachers: layoutSource.showTeachers === true,
    showFooter: layoutSource.showFooter !== false,
    lessonsPerDay: [-1, 0, 1, 2].includes(Number(layoutSource.lessonsPerDay))
      ? Number(layoutSource.lessonsPerDay)
      : -1,
    widgetSize: ["auto", "2x2", "4x2", "4x4", "4x6"].includes(layoutSource.widgetSize)
      ? layoutSource.widgetSize
      : "auto"
  };
  const todayISO = new Date().toISOString().slice(0, 10);
  const gradeValues = Array.isArray(source.grades)
    ? source.grades.slice(0, MAX_GRADES).map(Number)
      .filter(grade => Number.isFinite(grade) && grade >= 0 && grade <= 10)
    : [];
  const exams = [
    ...(Array.isArray(source.exams) ? source.exams.slice(0, MAX_EXAMS)
      .filter(exam => exam && typeof exam === "object")
      .map((exam, index) => ({
        id: boundedString(exam.id || `exam_${index + 1}`, 64),
        subject: boundedString(exam.subject || "Exam", 120),
        dateISO: /^\d{4}-\d{2}-\d{2}$/.test(exam.dateISO) ? exam.dateISO : todayISO,
        topic: boundedString(exam.topic || "", 500),
        grade: exam.grade !== undefined && exam.grade !== null ? boundedString(exam.grade, 32) : ""
      })) : []),
    ...gradeValues.map((grade, index) => ({
      id: `grade_${index + 1}`,
      subject: "Previous grade",
      dateISO: todayISO,
      topic: "",
      grade: String(grade)
    }))
  ];

  return {
    schemaVersion: 3,
    isConfigured: true,
    profile: {
      institution,
      course,
      group,
      defaultRoom
    },
    schedule: {
      activeDays,
      slots,
      breaks,
      subjects: registry.subjects,
      timetable: weekA,
      timetableB: weekB,
      alternatingWeeks,
      overrides: {}
    },
    tasks: [],
    exams,
    attendance: normalizeAttendance(source.attendance),
    calendar: {
      anchorDate: new Date().toISOString().slice(0, 10),
      offset: 0
    },
    settings: {
      language: outputLang,
      theme: allowedThemes.includes(settingsSource.theme) ? settingsSource.theme : "aurora",
      accent: allowedAccents.includes(settingsSource.accent) ? settingsSource.accent : "blue",
      bgStyle: settingsSource.bgStyle === "clean" ? "clean" : "glow",
      cardRadius: ["sharp", "rounded", "pill"].includes(settingsSource.cardRadius)
        ? settingsSource.cardRadius
        : "rounded",
      gpaTarget: Number.isFinite(Number(settingsSource.gpaTarget))
        ? Math.max(0, Math.min(10, Number(settingsSource.gpaTarget)))
        : 0,
      attendanceLimit: Number.isInteger(settingsSource.attendanceLimit)
        ? Math.max(0, Math.min(100, settingsSource.attendanceLimit))
        : 3,
      debugState: ["in_lesson", "big_break", "weekend_recap", "exam_tomorrow"].includes(settingsSource.debugState)
        ? settingsSource.debugState
        : "",
      layout,
      use12Hour: Boolean(settingsSource.use12Hour),
      showBattery: settingsSource.showBattery !== false,
      nightModeTrigger: settingsSource.nightModeTrigger === "fixed_hour" ? "fixed_hour" : "after_classes",
      nightStartHour: Number.isInteger(settingsSource.nightStartHour)
        ? Math.max(17, Math.min(23, settingsSource.nightStartHour))
        : 21,
      morningEndHour: Number.isInteger(settingsSource.morningEndHour)
        ? Math.max(4, Math.min(10, settingsSource.morningEndHour))
        : 7,
      useBgImage: Boolean(settingsSource.useBgImage),
      previewFamily: ["small", "medium", "large"].includes(settingsSource.previewFamily)
        ? settingsSource.previewFamily
        : "large",
      weekendStats: ["auto", "always", "off"].includes(settingsSource.weekendStats)
        ? settingsSource.weekendStats
        : "auto",
      weeklyTaskGoal: Number.isFinite(Number(settingsSource.weeklyTaskGoal))
        ? Math.max(1, Math.min(100, Math.round(Number(settingsSource.weeklyTaskGoal))))
        : 10,
      weeklyStudyGoalHours: Number.isFinite(Number(settingsSource.weeklyStudyGoalHours))
        ? Math.max(1, Math.min(80, Math.round(Number(settingsSource.weeklyStudyGoalHours))))
        : 30
    }
  };
}

// ---------------------------------------------------------------------------
// Script generation
// ---------------------------------------------------------------------------

async function buildScript(config, lang) {
  const normalized = normalizeConfig(config, lang);
  normalized.presetId = String(Date.now());
  const template = await fs.promises.readFile(TEMPLATE_PATH, "utf8");
  if (!CONFIG_MARKER.test(template)) {
    throw new Error("template.js is missing the /*__USER_CONFIG__*/ null marker");
  }
  const json = JSON.stringify(normalized)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const code = template.replace(CONFIG_MARKER, () => json);
  return { code, normalized };
}

function extractJson(text) {
  let candidate = String(text || "").trim();
  const fenced = candidate.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) candidate = fenced[1].trim();
  const first = candidate.indexOf("{");
  const last = candidate.lastIndexOf("}");
  if (first === -1 || last === -1 || last <= first) throw new Error("No JSON object found");
  candidate = candidate.slice(first, last + 1);
  return JSON.parse(candidate);
}

// ---------------------------------------------------------------------------
// Telegram Mini App initData verification
// ---------------------------------------------------------------------------

function verifyInitData(initData, botToken, maxAgeSeconds = 24 * 60 * 60) {
  // Fail closed: without a bot token there is no way to verify the signature,
  // so no caller may be treated as authenticated.
  if (!botToken) return { ok: false, error: "Mini App authentication is unavailable" };

  if (!initData || typeof initData !== "string") {
    return { ok: false, error: "initData is required" };
  }
  if (initData.length > MAX_INIT_DATA_LENGTH) {
    return { ok: false, error: "initData is too large" };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) {
    return { ok: false, error: "initData hash is missing or malformed" };
  }
  params.delete("hash");

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex");

  const expectedBuffer = Buffer.from(expected, "utf8");
  const actualBuffer = Buffer.from(hash, "utf8");
  const valid =
    expectedBuffer.length === actualBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, actualBuffer);

  if (!valid) return { ok: false, error: "invalid initData signature" };

  const authDate = Number(params.get("auth_date"));
  const age = Date.now() / 1000 - authDate;
  if (!Number.isFinite(authDate) || authDate <= 0 || age > maxAgeSeconds || age < -300) {
    return { ok: false, error: "initData has expired" };
  }

  let user = null;
  try {
    user = JSON.parse(params.get("user") || "null");
  } catch (error) {
    user = null;
  }
  if (!user || typeof user !== "object" || Array.isArray(user)) user = null;

  return { ok: true, user };
}

// ---------------------------------------------------------------------------
// Telegram bot
// ---------------------------------------------------------------------------

const userLanguages = new Map();
const userPlatforms = new Map();
const botMenuMessages = new Map();
const bot = BOT_TOKEN ? new Bot(BOT_TOKEN) : null;

function rememberBotMenuMessage(chatId, messageId) {
  const ids = botMenuMessages.get(chatId) || new Set();
  ids.add(messageId);
  botMenuMessages.set(chatId, ids);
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

async function replaceBotMenu(ctx, text, options = {}) {
  const callbackMessageId = ctx.callbackQuery?.message?.message_id;
  await clearBotMenuMessages(
    ctx.api,
    ctx.chat.id,
    callbackMessageId === undefined ? [] : [callbackMessageId]
  );
  return sendBotMenuMessage(ctx.api, ctx.chat.id, text, options);
}

function langForContext(ctx) {
  if (ctx && ctx.from && userLanguages.has(ctx.from.id)) return userLanguages.get(ctx.from.id);
  return detectLang(ctx && ctx.from ? ctx.from.language_code : "en");
}

function platformForUser(userId) {
  if (userPlatforms.has(userId)) return userPlatforms.get(userId);
  const record = readUsers().find(item => String(item.id) === String(userId));
  const platform = record && record.platform === "android" ? "android" : "ios";
  userPlatforms.set(userId, platform);
  return platform;
}

function mainKeyboard(lang, ctx = null) {
  const keyboard = new InlineKeyboard();
  if (WEBAPP_URL) {
    const platform = ctx && ctx.from ? platformForUser(ctx.from.id) : "ios";
    keyboard.webApp(tr(lang, "openBuilder"), `${WEBAPP_URL}?lang=${lang}&platform=${platform}`).row();
  }
  keyboard.text(tr(lang, "aiPromptButton"), `prompt:${lang}`).row();
  keyboard.text("🍎 iPhone", "platform:ios").text("🤖 Android", "platform:android").row();
  if (ctx && isAdmin(ctx)) keyboard.text("👑 Адмін / Тест", "admin:home").row();
  keyboard
    .text("🇺🇦 UK", "lang:uk")
    .text("🇷🇺 RU", "lang:ru")
    .text("🇬🇧 EN", "lang:en");
  return keyboard;
}

function greetingHtml(lang, ctx) {
  const name = ctx && ctx.from
    ? escapeHtml(ctx.from.first_name || ctx.from.username || "")
    : "";
  return tr(lang, "greeting", name);
}

async function sendPrompt(api, chatId, lang) {
  const prompt = buildAiPrompt();
  const html = `${tr(lang, "promptIntro")}\n\n<pre>${escapeHtml(prompt)}</pre>`;
  await sendBotMenuMessage(api, chatId, html, {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true }
  });
}

function adminDashboardMessages() {
  const { total, activeToday, ios, android, users } = userMetrics();
  const lines = users.map(user => {
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || "—";
    const username = user.username ? `@${escapeHtml(user.username)}` : "—";
    return `• ${username} · ${escapeHtml(name)} · ${user.platform} · ${user.lang} · ${Number(user.configsGenerated) || 0}`;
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
  const callbackMessageId = ctx.callbackQuery?.message?.message_id;
  await clearBotMenuMessages(
    ctx.api,
    ctx.chat.id,
    callbackMessageId === undefined ? [] : [callbackMessageId]
  );
  const messages = adminDashboardMessages();
  for (let index = 0; index < messages.length; index++) {
    await sendBotMenuMessage(ctx.api, ctx.chat.id, messages[index], {
      parse_mode: "HTML",
      reply_markup: index === 0 ? adminKeyboard() : undefined
    });
  }
}

function adminKeyboard() {
  return new InlineKeyboard()
    .text("📊 Excel (.xlsx)", "admin:export_xlsx")
    .text("📄 CSV", "admin:export_csv").row()
    .text("🗂 JSON", "admin:export")
    .text("🧪 Тест-режим", "admin:test");
}

function testKeyboard() {
  return new InlineKeyboard()
    .text("На занятті", "admin:state:in_lesson")
    .text("Велика перерва", "admin:state:big_break").row()
    .text("Вихідний огляд", "admin:state:weekend_recap")
    .text("Іспит завтра", "admin:state:exam_tomorrow").row()
    .text("🍎 Тест iOS", "admin:deliver:ios")
    .text("🤖 Тест Android", "admin:deliver:android").row()
    .text("← Адмін", "admin:home");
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

async function sendGuide(chatId, lang) {
  try {
    await bot.api.sendMessage(chatId, tr(lang, "guide"), {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true }
    });
  } catch (error) {
    console.error("Failed to send install guide:", error.message);
  }
}

async function sendPlanner(chatId, code, normalized, lang) {
  const group = normalized.profile.group || "Student Planner";
  await bot.api.sendChatAction(chatId, "upload_document").catch(() => {});
  await bot.api.sendDocument(
    chatId,
    new InputFile(Buffer.from(code, "utf8"), "StudentPlanner.js"),
    { caption: tr(lang, "fileCaption", group) }
  );
  await sendGuide(chatId, lang);
}

const APK_CACHE_TTL_MS = 10 * 60 * 1000;
const PRESET_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PRESETS_DIR = path.join(DATA_DIR, "presets");
const sharedPresets = new Map();
let cachedApkFileId = null;
let cachedApkAt = 0;

function saveSharedPreset(configJson) {
  if (typeof configJson !== "string" || configJson.length > MAX_PRESET_BYTES) {
    throw new Error("Preset is too large");
  }
  // 128 bits of entropy: share links are bearer tokens for personal data.
  const id = crypto.randomBytes(16).toString("base64url");
  sharedPresets.set(id, { json: configJson, createdAt: Date.now() });
  if (sharedPresets.size > 500) {
    const oldestKey = sharedPresets.keys().next().value;
    if (oldestKey) sharedPresets.delete(oldestKey);
  }
  try {
    fs.mkdirSync(PRESETS_DIR, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(PRESETS_DIR, `${id}.json`), configJson, {
      encoding: "utf8",
      mode: 0o600
    });
  } catch (error) {
    console.warn("Could not persist preset file:", error.message);
  }
  return id;
}

function loadSharedPreset(id) {
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(String(id || ""))) return null;
  const cached = sharedPresets.get(id);
  if (cached && Date.now() - cached.createdAt < PRESET_TTL_MS) return cached.json;
  try {
    const filePath = path.join(PRESETS_DIR, `${id}.json`);
    const stat = fs.statSync(filePath);
    if (Date.now() - stat.mtimeMs > PRESET_TTL_MS) {
      fs.unlinkSync(filePath);
      sharedPresets.delete(id);
      return null;
    }
    const json = fs.readFileSync(filePath, "utf8");
    sharedPresets.set(id, { json, createdAt: stat.mtimeMs });
    return json;
  } catch (error) {
    if (error.code !== "ENOENT") {
      console.warn("Could not read preset file:", error.message);
    }
  }
  return null;
}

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
    const response = await fetch(APK_URL, {
      headers,
      signal: AbortSignal.timeout(25000)
    });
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
  const encoded = Buffer.from(configJson, "utf8").toString("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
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
      await api.sendMessage(chatId, `⚠️ APK тимчасово недоступний. Завантаж його тут: ${escapeHtml(apkUrl)}`, {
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
    const platform = user && user.id ? platformForUser(user.id) : "ios";
    if (platform === "android") await sendAndroidPlanner(api, chatId, built.normalized, lang);
    else await sendPlanner(chatId, built.code, built.normalized, lang);
    if (user) incrementGeneratedCount(user.id);
    await api.deleteMessage(chatId, status.message_id).catch(() => {});
  } catch (error) {
    console.error("Failed to deliver generated script:", error);
    await api.editMessageText(chatId, status.message_id, tr(lang, "sendError")).catch(() => {});
  }
}

if (bot) {
  bot.use(async (ctx, next) => {
    if (ctx.from) {
      const platform = platformForUser(ctx.from.id);
      trackUser(ctx.from, langForContext(ctx), platform);
    }
    await next();
  });

  bot.command("start", async ctx => {
    const lang = langForContext(ctx);
    userLanguages.set(ctx.from.id, lang);
    await replaceBotMenu(ctx, greetingHtml(lang, ctx), {
      parse_mode: "HTML",
      reply_markup: mainKeyboard(lang, ctx)
    });
  });

  bot.command("admin", async ctx => {
    if (!isAdmin(ctx)) return ctx.reply("⛔ Доступ заборонено.");
    await replyAdminDashboard(ctx);
  });

  bot.command("export_users", async ctx => {
    if (!isAdmin(ctx)) return ctx.reply("⛔ Доступ заборонено.");
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
    await ctx.replyWithDocument(new InputFile(USERS_PATH, "users.json"));
  });

  bot.command("export_csv", async ctx => {
    if (!isAdmin(ctx)) return ctx.reply("⛔ Доступ заборонено.");
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
    await replyWithUsersCsv(ctx);
  });

  bot.command("export_excel", async ctx => {
    if (!isAdmin(ctx)) return ctx.reply("⛔ Доступ заборонено.");
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
    await replyWithUsersXlsx(ctx);
  });

  bot.command("help", async ctx => {
    const lang = langForContext(ctx);
    await replaceBotMenu(ctx, `${tr(lang, "help")}\n\n${tr(lang, "menu")}`, {
      parse_mode: "HTML",
      reply_markup: mainKeyboard(lang, ctx)
    });
  });

  bot.command("language", async ctx => {
    const lang = langForContext(ctx);
    await replaceBotMenu(ctx, tr(lang, "menu"), { reply_markup: mainKeyboard(lang, ctx) });
  });

  bot.callbackQuery(/^lang:(uk|ru|en)$/, async ctx => {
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

  bot.callbackQuery(/^admin:(home|export|export_csv|export_xlsx|test)$/, async ctx => {
    if (!isAdmin(ctx)) {
      await ctx.answerCallbackQuery({ text: "⛔ Access denied", show_alert: true });
      return;
    }
    const action = ctx.match[1];
    await ctx.answerCallbackQuery();
    if (action === "export") {
      await clearBotMenuMessages(ctx.api, ctx.chat.id, [ctx.callbackQuery.message.message_id]);
      await ctx.replyWithDocument(new InputFile(USERS_PATH, "users.json"));
    } else if (action === "export_csv") {
      await clearBotMenuMessages(ctx.api, ctx.chat.id, [ctx.callbackQuery.message.message_id]);
      await replyWithUsersCsv(ctx);
    } else if (action === "export_xlsx") {
      await clearBotMenuMessages(ctx.api, ctx.chat.id, [ctx.callbackQuery.message.message_id]);
      await replyWithUsersXlsx(ctx);
    } else if (action === "test") {
      await replaceBotMenu(ctx, "🧪 Обери стан для тестування або перевір доставку:", {
        reply_markup: testKeyboard()
      });
    } else {
      await replyAdminDashboard(ctx);
    }
  });

  bot.callbackQuery(/^admin:state:(in_lesson|big_break|weekend_recap|exam_tomorrow)$/, async ctx => {
    if (!isAdmin(ctx)) {
      await ctx.answerCallbackQuery({ text: "⛔ Access denied", show_alert: true });
      return;
    }
    const state = ctx.match[1];
    await ctx.answerCallbackQuery({ text: `Test: ${state}` });
    await clearBotMenuMessages(ctx.api, ctx.chat.id, [ctx.callbackQuery.message.message_id]);
    const lang = langForContext(ctx);
    await handleConfig(ctx.api, ctx.chat.id, makeTestConfig(state), lang, ctx.from);
  });

  bot.callbackQuery(/^admin:deliver:(ios|android)$/, async ctx => {
    if (!isAdmin(ctx)) {
      await ctx.answerCallbackQuery({ text: "⛔ Access denied", show_alert: true });
      return;
    }
    userPlatforms.set(ctx.from.id, ctx.match[1]);
    trackUser(ctx.from, langForContext(ctx), ctx.match[1]);
    await ctx.answerCallbackQuery({ text: `Testing ${ctx.match[1]} delivery` });
    await clearBotMenuMessages(ctx.api, ctx.chat.id, [ctx.callbackQuery.message.message_id]);
    await handleConfig(ctx.api, ctx.chat.id, makeTestConfig("in_lesson"), langForContext(ctx), ctx.from);
  });

  bot.callbackQuery(/^prompt:(uk|ru|en)$/, async ctx => {
    const lang = ctx.match[1];
    userLanguages.set(ctx.from.id, lang);
    await ctx.answerCallbackQuery();
    await clearBotMenuMessages(ctx.api, ctx.chat.id, [ctx.callbackQuery.message.message_id]);
    await sendPrompt(ctx.api, ctx.chat.id, lang);
  });

  bot.on("message:text", async ctx => {
    const text = ctx.message.text || "";
    if (text.startsWith("/")) return;
    const lang = langForContext(ctx);
    if (!text.includes("{")) {
      await replaceBotMenu(ctx, tr(lang, "invalidJson"), {
        parse_mode: "HTML",
        reply_markup: mainKeyboard(lang)
      });
      return;
    }
    let config;
    try {
      config = extractJson(text);
    } catch (error) {
      await replaceBotMenu(ctx, tr(lang, "invalidJson"), {
        parse_mode: "HTML",
        reply_markup: mainKeyboard(lang)
      });
      return;
    }
    await clearBotMenuMessages(ctx.api, ctx.chat.id);
    await handleConfig(ctx.api, ctx.chat.id, config, lang, ctx.from);
  });

  bot.on("message:document", async ctx => {
    const lang = langForContext(ctx);
    const document = ctx.message.document;
    if (!document) return;
    const name = (document.file_name || "").toLowerCase();
    if (!name.endsWith(".json") && !name.endsWith(".txt")) {
      await ctx.reply(tr(lang, "invalidJson"), { parse_mode: "HTML" });
      return;
    }
    try {
      const file = await ctx.api.getFile(document.file_id);
      if (!file.file_path) throw new Error("Telegram did not return a file path");
      const response = await fetch(`https://api.telegram.org/file/bot${BOT_TOKEN}/${file.file_path}`);
      if (!response.ok) throw new Error(`File download failed: ${response.status}`);
      const text = await response.text();
      const config = extractJson(text);
      await clearBotMenuMessages(ctx.api, ctx.chat.id);
      await handleConfig(ctx.api, ctx.chat.id, config, lang, ctx.from);
    } catch (error) {
      console.error("Document config failed:", error);
      await ctx.reply(tr(lang, "invalidJson"), { parse_mode: "HTML" });
    }
  });

  bot.catch(error => {
    console.error("Bot error:", error.error || error);
  });

  bot.api
    .setMyCommands([
      { command: "start", description: "Start / open the builder" },
      { command: "language", description: "Change language" },
      { command: "help", description: "How it works" }
    ])
    .catch(() => {});
} else {
  console.warn(tr("en", "notConfigured"));
}

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------

// Small in-memory fixed-window limiter. Keyed by client IP and route so that
// one abusive caller cannot exhaust CPU, disk, or Telegram delivery quotas.
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.reset <= now) hits.delete(key);
  }, windowMs);
  if (typeof timer.unref === "function") timer.unref();

  return (req, res, next) => {
    // Key by the route pattern (not the concrete URL) so varying an ID cannot
    // create an unlimited number of independent buckets.
    const route = (req.route && req.route.path) || req.baseUrl || req.path;
    const key = `${req.ip || "unknown"}|${route}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > max) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((entry.reset - now) / 1000))));
      return res.status(429).json({ ok: false, error: "Too many requests" });
    }
    return next();
  };
}

const app = express();
// Render/Fly/Railway terminate TLS in front of the app; trust exactly one hop
// so req.ip reflects the real client instead of the proxy. Set
// TRUST_PROXY=false when the Node process is exposed directly to the internet
// so clients cannot spoof X-Forwarded-For and bypass IP rate limits.
const trustProxySetting = (process.env.TRUST_PROXY || "1").trim().toLowerCase();
app.set(
  "trust proxy",
  trustProxySetting === "false" ? false : trustProxySetting === "true" ? true : 1
);
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "no-referrer");
  next();
});
app.use(express.json({ limit: MAX_CONFIG_BYTES }));
app.use(express.urlencoded({ extended: false, limit: "64kb" }));

const WEBHOOK_ENABLED = Boolean(bot && WEBAPP_URL);
if (WEBHOOK_ENABLED) {
  app.post("/webhook", webhookCallback(bot, "express", {
    secretToken: WEBHOOK_SECRET,
    timeoutMilliseconds: 30000
  }));
}

app.use(express.static(PUBLIC_DIR));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

const publicReadLimiter = rateLimit({ windowMs: 60 * 1000, max: 120 });
const apiWriteLimiter = rateLimit({ windowMs: 60 * 1000, max: 20 });
const sessionLimiter = rateLimit({ windowMs: 60 * 1000, max: 60 });
const adminLimiter = rateLimit({ windowMs: 60 * 1000, max: 30 });

app.get("/api/preset/:id", publicReadLimiter, (req, res) => {
  const json = loadSharedPreset(req.params.id);
  if (!json) return res.status(404).json({ ok: false, error: "Preset not found" });
  res.set("Cache-Control", "no-store");
  res.set("X-Robots-Tag", "noindex, nofollow");
  return res.type("application/json").send(json);
});

app.get("/import", publicReadLimiter, (req, res) => {
  const id = typeof req.query.id === "string" ? req.query.id.trim() : "";
  const raw = typeof req.query.data === "string" ? req.query.data.trim() : "";
  let deepLink = "";
  let copyText = "";
  if (id) {
    const json = loadSharedPreset(id);
    if (!json) {
      return res.status(404).type("html").send("<!doctype html><html><body><p>Посилання застаріло. Згенеруй розклад у боті ще раз.</p></body></html>");
    }
    const origin = WEBAPP_URL || `${req.protocol}://${req.get("host")}`;
    deepLink = `studentplanner://import?id=${encodeURIComponent(id)}&server=${encodeURIComponent(origin)}`;
    copyText = json;
  } else if (/^[A-Za-z0-9_-]{1,12000}$/.test(raw)) {
    deepLink = `studentplanner://import?data=${raw}`;
    try {
      copyText = Buffer.from(raw.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    } catch (_error) {
      copyText = "";
    }
  } else {
    return res.status(400).type("html").send("<!doctype html><html><body><p>Invalid import data.</p></body></html>");
  }
  // Inline scripts are protected with a per-response nonce and values are
  // embedded with jsonForInlineScript so "</script>" can never break out.
  const nonce = crypto.randomBytes(16).toString("base64");
  res.set(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
  );
  res.set("Cache-Control", "no-store");
  return res.type("html").send(`<!doctype html>
<html lang="uk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Student Planner Import</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0b1020;color:#f5f7ff;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px;text-align:center}
    .card{max-width:420px;width:100%;background:#141b33;border:1px solid rgba(255,255,255,.12);border-radius:22px;padding:24px;box-sizing:border-box}
    a.btn,button.btn{display:block;width:100%;box-sizing:border-box;margin-top:12px;padding:13px 18px;border-radius:14px;border:0;background:#2481cc;color:#fff;text-decoration:none;font-weight:700;font-size:15px;cursor:pointer}
    button.sec{background:rgba(255,255,255,.09);color:#e4e9ff}
    p{color:#b6c0e0;font-size:14px;line-height:1.45}
  </style>
</head>
<body>
  <div class="card">
    <h2>Student Planner</h2>
    <p>Натисни кнопку нижче, щоб відкрити розклад у застосунку одним дотиком.</p>
    <a class="btn" href="${escapeHtml(deepLink)}">Відкрити в Student Planner</a>
    <button class="btn sec" type="button" id="copyBtn">Скопіювати конфігурацію</button>
    <p id="msg"></p>
  </div>
  <script nonce="${nonce}">
    function copyJson() {
      navigator.clipboard.writeText(${jsonForInlineScript(copyText)}).then(() => {
        document.getElementById("msg").textContent = "Скопійовано! Тепер відкрий Student Planner і натисни «Вставити з буфера».";
      }).catch(() => {});
    }
    document.getElementById("copyBtn").addEventListener("click", copyJson);
    window.location.href = ${jsonForInlineScript(deepLink)};
  </script>
</body>
</html>`);
});

function getVerifiedMiniAppUser(initData, expectedUserId) {
  if (!BOT_TOKEN) return { ok: false, error: "Mini App authentication is unavailable" };
  const verification = verifyInitData(initData, BOT_TOKEN);
  if (!verification.ok || !verification.user || !/^\d+$/.test(String(verification.user.id || ""))) {
    return { ok: false, error: verification.error || "Signed Telegram user is required" };
  }
  if (expectedUserId !== undefined && String(verification.user.id) !== String(expectedUserId)) {
    return { ok: false, error: "userId does not match initData" };
  }
  return { ok: true, user: verification.user };
}

app.post("/api/session", sessionLimiter, (req, res) => {
  const body = req.body || {};
  const auth = getVerifiedMiniAppUser(body.initData, body.userId);
  if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
  const platform = body.platform === "android" ? "android" : "ios";
  const lang = LANGS.includes(body.lang) ? body.lang : detectLang(body.lang);
  trackUser(auth.user, lang, platform);
  userPlatforms.set(Number(auth.user.id), platform);
  res.set("Cache-Control", "no-store");
  return res.json({ ok: true });
});

app.get("/api/admin/stats", adminLimiter, (req, res) => {
  const auth = getVerifiedMiniAppUser(req.headers["x-telegram-init-data"], req.query.userId);
  if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
  if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
  res.set("Cache-Control", "no-store");
  return res.json({ ok: true, ...userMetrics() });
});

app.post("/api/admin/test", adminLimiter, async (req, res) => {
  const body = req.body || {};
  const auth = getVerifiedMiniAppUser(body.initData, body.userId);
  if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });
  if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
  const state = ["in_lesson", "big_break", "weekend_recap", "exam_tomorrow"].includes(body.state)
    ? body.state
    : null;
  const platform = body.platform === "android" ? "android" : "ios";
  if (!state) return res.status(400).json({ ok: false, error: "Valid test state is required" });
  if (!bot) return res.status(503).json({ ok: false, error: "BOT_TOKEN is not configured" });

  try {
    const lang = LANGS.includes(body.lang) ? body.lang : detectLang(body.lang);
    const built = await buildScript(makeTestConfig(state), lang);
    trackUser(auth.user, lang, platform);
    userPlatforms.set(Number(auth.user.id), platform);
    let apkDelivered = true;
    if (platform === "android") apkDelivered = await sendAndroidPlanner(bot.api, Number(auth.user.id), built.normalized, lang);
    else await sendPlanner(Number(auth.user.id), built.code, built.normalized, lang);
    incrementGeneratedCount(auth.user.id);
    return res.json({ ok: true, delivered: true, apkDelivered, platform, state });
  } catch (error) {
    console.error("POST /api/admin/test failed:", error);
    return res.status(500).json({ ok: false, error: "Test delivery failed" });
  }
});

app.post("/api/generate", apiWriteLimiter, async (req, res) => {
  try {
    const body = req.body || {};
    const lang = LANGS.includes(body.lang) ? body.lang : detectLang(body.lang);
    const config = body.config;

    if (!config || typeof config !== "object") {
      return res.status(400).json({ ok: false, error: "config (object) is required" });
    }

    const chatId = Number(body.userId);
    if (!Number.isFinite(chatId) || chatId <= 0) {
      return res.status(400).json({ ok: false, error: "userId is required" });
    }

    const auth = getVerifiedMiniAppUser(body.initData, body.userId);
    if (!auth.ok) return res.status(401).json({ ok: false, error: auth.error });

    const { code, normalized } = await buildScript(config, lang);

    let delivered = false;
    let deliveryError = null;
    const platform = body.platform === "android" ? "android" : "ios";
    let apkDelivered = platform !== "android";
    trackUser(auth.user, lang, platform);
    userPlatforms.set(Number(auth.user.id), platform);
    if (bot) {
      try {
        if (platform === "android") apkDelivered = await sendAndroidPlanner(bot.api, chatId, normalized, lang);
        else await sendPlanner(chatId, code, normalized, lang);
        delivered = true;
        incrementGeneratedCount(auth.user.id);
        if (!apkDelivered) deliveryError = "Android APK is unavailable; the personalized config was delivered.";
      } catch (error) {
        deliveryError = "Delivery failed";
        console.error("Failed to deliver generated script:", error.message);
      }
    } else {
      deliveryError = "BOT_TOKEN is not configured";
    }

    res.set("Cache-Control", "no-store");
    return res.json({
      ok: true,
      delivered,
      deliveryError,
      group: normalized.profile.group,
      platform,
      apkDelivered
    });
  } catch (error) {
    console.error("POST /api/generate failed:", error.message);
    return res.status(500).json({ ok: false, error: "Generation failed" });
  }
});

app.use((_req, res) => {
  res.status(404).json({ ok: false, error: "Not found" });
});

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
}

module.exports = {
  app,
  normalizeConfig,
  buildScript,
  extractJson,
  detectLang,
  verifyInitData,
  buildUsersCsv,
  buildUsersXlsx,
  jsonForInlineScript,
  escapeHtml
};
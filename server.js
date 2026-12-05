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

const TEMPLATE_PATH = path.join(__dirname, "template.js");
const PUBLIC_DIR = path.join(__dirname, "public");
const CONFIG_MARKER = /\/\*__USER_CONFIG__\*\/\s*null/;
const LANGS = ["uk", "ru", "en"];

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
    const cleanName = String(name == null ? "" : name).trim();
    if (!cleanName) return null;
    const key = normalizeWord(cleanName);
    if (byName.has(key) && !extra.id) {
      const existing = byName.get(key);
      if (!existing.teacher && extra.teacher) existing.teacher = String(extra.teacher);
      if (!existing.room && extra.room) existing.room = String(extra.room);
      if (!existing.note && extra.note) existing.note = String(extra.note);
      if (existing.color === undefined || !existing.color) existing.color = normalizeColor(extra.color) || nextColor();
      return existing;
    }

    let id = extra.id ? String(extra.id).trim() : "";
    if (!id || byId.has(id)) id = makeSubjectId(cleanName, subjects.length + 1);
    while (byId.has(id)) id = `${makeSubjectId(cleanName, subjects.length + 1)}${subjects.length}`;

    const note = String(extra.note || "");
    const subject = {
      id,
      name: cleanName,
      teacher: String(extra.teacher || ""),
      room: String(extra.room || extra.classroom || extra.auditorium || note || defaultRoom || ""),
      color: normalizeColor(extra.color) || nextColor(),
      note
    };
    subjects.push(subject);
    byName.set(key, subject);
    byId.set(id, subject);
    return subject;
  }

  if (Array.isArray(rawSubjects)) {
    for (const item of rawSubjects) {
      if (typeof item === "string") {
        register(item);
      } else if (item && typeof item === "object") {
        const name = item.name || item.subject || item.title;
        if (name) register(name, item);
      }
    }
  } else if (rawSubjects && typeof rawSubjects === "object") {
    for (const [name, value] of Object.entries(rawSubjects)) {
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
      for (const item of list) {
        const period = Number(item && (item.period ?? item.slot ?? item.lesson));
        if (!Number.isFinite(period) || period < 1) continue;
        const cell = item.subject || item.name || item.title || item;
        out[Math.trunc(period) - 1] = cellToSubjectId(cell, registry, defaultRoom);
      }
    } else {
      for (const item of list) out.push(cellToSubjectId(item, registry, defaultRoom));
    }
  } else if (list && typeof list === "object") {
    const entries = Object.entries(list).sort((a, b) => {
      const na = Number(a[0]);
      const nb = Number(b[0]);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return 0;
    });
    for (const [, value] of entries) out.push(cellToSubjectId(value, registry, defaultRoom));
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

    for (const item of rawWeek) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const day = toDayNumber(item.day ?? item.weekday ?? item.dayOfWeek ?? item.dayIndex);
      if (day === null) continue;

      const period = Number(item.period ?? item.slot ?? item.lesson ?? item.index);
      if (Number.isFinite(period) && period >= 1) {
        const list = week[String(day)];
        const target = Math.trunc(period) - 1;
        while (list.length <= target) list.push(null);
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
  const explicit = Array.isArray(rawSlots) ? rawSlots.filter(Boolean) : [];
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

  const targetCount = Math.max(
    explicit.length,
    Number(minimumCount) || 0,
    explicit.length > 0 ? 0 : 6
  );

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

  const group = String(pickFirst(
    profileSource.group,
    profileSource.class,
    profileSource.className,
    profileSource.groupName,
    source.group,
    source.class,
    source.className,
    ""
  ) || "");

  const institution = String(pickFirst(
    profileSource.institution,
    profileSource.school,
    profileSource.university,
    source.institution,
    source.school,
    ""
  ) || "");

  const course = String(pickFirst(
    profileSource.course,
    profileSource.grade,
    profileSource.year,
    source.course,
    source.grade,
    ""
  ) || "");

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
  const minimumCount = Math.max(maxLessons, Number.isFinite(declaredCount) ? declaredCount : 0);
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
    "mint", "paper", "nord", "cyber", "latte", "light", "dark", "graphite"
  ];
  const allowedAccents = ["blue", "indigo", "emerald", "amber", "rose", "teal"];
  const blockIds = ["timeline", "tasks", "exams", "next_day", "free_windows"];
  const statTileIds = ["tasks", "exams", "load", "streak", "lessons_left"];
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
    showFooter: layoutSource.showFooter !== false
  };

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
    exams: [],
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
      layout,
      use12Hour: Boolean(settingsSource.use12Hour),
      showBattery: settingsSource.showBattery !== false,
      nightModeTrigger: settingsSource.nightModeTrigger === "fixed_hour" ? "fixed_hour" : "after_classes",
      nightStartHour: Number.isInteger(settingsSource.nightStartHour) ? settingsSource.nightStartHour : 21,
      morningEndHour: Number.isInteger(settingsSource.morningEndHour) ? settingsSource.morningEndHour : 7,
      useBgImage: false,
      previewFamily: "large",
      weekendStats: "auto",
      weeklyTaskGoal: 10,
      weeklyStudyGoalHours: 30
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
  if (!botToken) return { ok: true, user: null };

  if (!initData || typeof initData !== "string") {
    return { ok: false, error: "initData is required" };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return { ok: false, error: "initData hash is missing" };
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
  if (!Number.isFinite(authDate) || age > maxAgeSeconds) {
    return { ok: false, error: "initData has expired" };
  }

  let user = null;
  try {
    user = JSON.parse(params.get("user") || "null");
  } catch (error) {
    user = null;
  }

  return { ok: true, user };
}

// ---------------------------------------------------------------------------
// Telegram bot
// ---------------------------------------------------------------------------

const userLanguages = new Map();
const bot = BOT_TOKEN ? new Bot(BOT_TOKEN) : null;

function langForContext(ctx) {
  if (ctx && ctx.from && userLanguages.has(ctx.from.id)) return userLanguages.get(ctx.from.id);
  return detectLang(ctx && ctx.from ? ctx.from.language_code : "en");
}

function mainKeyboard(lang) {
  const keyboard = new InlineKeyboard();
  if (WEBAPP_URL) {
    keyboard.webApp(tr(lang, "openBuilder"), `${WEBAPP_URL}?lang=${lang}`).row();
  }
  keyboard.text(tr(lang, "aiPromptButton"), `prompt:${lang}`).row();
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
  await api.sendMessage(chatId, html, {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true }
  });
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

async function handleConfig(api, chatId, rawConfig, lang) {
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
    await sendPlanner(chatId, built.code, built.normalized, lang);
    await api.deleteMessage(chatId, status.message_id).catch(() => {});
  } catch (error) {
    console.error("Failed to deliver generated script:", error);
    await api.editMessageText(chatId, status.message_id, tr(lang, "sendError")).catch(() => {});
  }
}

if (bot) {
  bot.command("start", async ctx => {
    const lang = langForContext(ctx);
    userLanguages.set(ctx.from.id, lang);
    await ctx.reply(greetingHtml(lang, ctx), {
      parse_mode: "HTML",
      reply_markup: mainKeyboard(lang)
    });
  });

  bot.command("help", async ctx => {
    const lang = langForContext(ctx);
    await ctx.reply(`${tr(lang, "help")}\n\n${tr(lang, "menu")}`, {
      parse_mode: "HTML",
      reply_markup: mainKeyboard(lang)
    });
  });

  bot.command("language", async ctx => {
    const lang = langForContext(ctx);
    await ctx.reply(tr(lang, "menu"), { reply_markup: mainKeyboard(lang) });
  });

  bot.callbackQuery(/^lang:(uk|ru|en)$/, async ctx => {
    const lang = ctx.match[1];
    userLanguages.set(ctx.from.id, lang);
    await ctx.answerCallbackQuery({ text: tr(lang, "languageChanged") });
    await ctx.reply(greetingHtml(lang, ctx), {
      parse_mode: "HTML",
      reply_markup: mainKeyboard(lang)
    });
  });

  bot.callbackQuery(/^prompt:(uk|ru|en)$/, async ctx => {
    const lang = ctx.match[1];
    userLanguages.set(ctx.from.id, lang);
    await ctx.answerCallbackQuery();
    await sendPrompt(ctx.api, ctx.chat.id, lang);
  });

  bot.on("message:text", async ctx => {
    const text = ctx.message.text || "";
    if (text.startsWith("/")) return;
    const lang = langForContext(ctx);
    if (!text.includes("{")) {
      await ctx.reply(tr(lang, "invalidJson"), {
        parse_mode: "HTML",
        reply_markup: mainKeyboard(lang)
      });
      return;
    }
    let config;
    try {
      config = extractJson(text);
    } catch (error) {
      await ctx.reply(tr(lang, "invalidJson"), {
        parse_mode: "HTML",
        reply_markup: mainKeyboard(lang)
      });
      return;
    }
    await handleConfig(ctx.api, ctx.chat.id, config, lang);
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
      await handleConfig(ctx.api, ctx.chat.id, config, lang);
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

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: false }));

const WEBHOOK_ENABLED = Boolean(bot && WEBAPP_URL);
if (WEBHOOK_ENABLED) {
  app.post("/webhook", webhookCallback(bot, "express"));
}

app.use(express.static(PUBLIC_DIR));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.post("/api/generate", async (req, res) => {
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

    const verification = verifyInitData(body.initData, BOT_TOKEN);
    if (!verification.ok) {
      return res.status(401).json({ ok: false, error: verification.error });
    }
    if (verification.user && Number.isFinite(Number(verification.user.id)) &&
        Number(verification.user.id) !== chatId) {
      return res.status(403).json({ ok: false, error: "userId does not match initData" });
    }

    const { code, normalized } = await buildScript(config, lang);

    let delivered = false;
    let deliveryError = null;
    if (bot) {
      try {
        await sendPlanner(chatId, code, normalized, lang);
        delivered = true;
      } catch (error) {
        deliveryError = error.message;
        console.error("Failed to deliver generated script:", error);
      }
    } else {
      deliveryError = "BOT_TOKEN is not configured";
    }

    return res.json({
      ok: true,
      delivered,
      deliveryError,
      group: normalized.profile.group
    });
  } catch (error) {
    console.error("POST /api/generate failed:", error);
    return res.status(500).json({ ok: false, error: error.message });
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

    if (WEBHOOK_ENABLED) {
      const webhookUrl = `${WEBAPP_URL.replace(/\/$/, "")}/webhook`;
      try {
        await bot.api.setWebhook(webhookUrl);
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
  verifyInitData
};

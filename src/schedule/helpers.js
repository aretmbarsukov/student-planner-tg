"use strict";

const { MAX_LESSONS_PER_DAY, MAX_SUBJECTS } = require("../config");
const { boundedString } = require("../utils/strings");

const SUBJECT_COLORS = [
  "#38BDF8", "#34D399", "#A78BFA", "#FBBF24", "#FB7185",
  "#F97316", "#2DD4BF", "#C084FC", "#60A5FA", "#A3E635"
];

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

// Subject IDs are embedded in the generated JS template and used as object
// keys. Restrict them to a safe charset so a hostile name cannot introduce
// unexpected characters into the output config.
function sanitizeSubjectId(value) {
  const cleaned = String(value == null ? "" : value)
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return cleaned.length >= 1 ? cleaned : null;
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

    let id = extra.id ? sanitizeSubjectId(extra.id) : "";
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

module.exports = {
  SUBJECT_COLORS,
  normalizeWord,
  registerDay,
  toDayNumber,
  parseTime,
  toMinutes,
  minutesToHHMM,
  normalizeColor,
  looksLikeFree,
  makeSubjectId,
  sanitizeSubjectId,
  createSubjectRegistry,
  cellToSubjectId,
  parseCellList,
  createEmptyWeek,
  parseWeek,
  normalizeActiveDays,
  normalizeSlots,
  normalizeBreaks,
  normalizeAttendance,
  pickFirst
};

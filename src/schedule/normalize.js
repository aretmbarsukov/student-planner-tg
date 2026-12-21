"use strict";

const { MAX_LESSONS_PER_DAY, MAX_EXAMS, MAX_GRADES, LANGS } = require("../config");
const { boundedString } = require("../utils/strings");
const { detectLang, tr } = require("../i18n");
const helpers = require("./helpers");
const { dayNumber, normalizeVacations, normalizeWeekAnchor } = require("./calendar");
const { widgetThemeIds, sanitizeStyleTweaks } = require("./themes");

const STYLE_TOKEN = /^[A-Za-z0-9_-]{22,64}$/;
const HTTPS_ORIGIN = /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;

/** { token, server } that links a widget to its style on the server, or null. */
function normalizeStyleSync(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const token = typeof raw.token === "string" ? raw.token : "";
  const server = typeof raw.server === "string" ? raw.server : "";
  if (!STYLE_TOKEN.test(token) || !HTTPS_ORIGIN.test(server)) return null;
  return { token, server };
}
const {
  SUBJECT_COLORS, normalizeWord, registerDay, toDayNumber, parseTime, toMinutes,
  minutesToHHMM, normalizeColor, looksLikeFree, makeSubjectId, createSubjectRegistry,
  cellToSubjectId, parseCellList, createEmptyWeek, parseWeek, normalizeActiveDays,
  normalizeSlots, normalizeBreaks, normalizeAttendance, pickFirst
} = helpers;

// The generated widget re-validates everything on the device, but the server is
// still a trust boundary: bound and canonicalize the same fields here.
const MAX_CUSTOM_TEXT = 120;
// The highest grade of each supported scale: 0-10, 1-12, 1-5 and 0-100.
const GRADE_SCALES = [10, 12, 5, 100];
const LOCK_SCREEN_BLOCK_IDS = ["next_lesson", "timer", "day_schedule", "custom_text", "date"];
const LOCK_SCREEN_DEFAULT_BLOCKS = ["next_lesson", "timer", "day_schedule"];

// A grade typed by a person or an AI: a number, or a string that is only a number.
// "" and null are not grades (Number("") is 0, which once gave everyone a 0).
function gradeValue(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\s*\d+(\.\d+)?\s*$/.test(value)) return Number(value);
  return NaN;
}

// true / false, also as the strings "true" / "false"; anything else is "not said".
function strictBoolean(value) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return undefined;
}

// A room is a short text: numbers are fine, objects and arrays are not.
function roomText(value) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" ? boundedString(value.trim(), 120) : "";
}

function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

// Accepts `YYYY-MM-DD` and `DD.MM` / `DD/MM` / `DD-MM`. Returns `YYYY-MM-DD`,
// `MM-DD`, or "" for anything invalid.
function normalizeBirthday(value) {
  if (typeof value !== "string") return "";
  const input = value.trim();
  if (!input) return "";

  // Canonical yearless form (`MM-DD`) passes through unchanged.
  const canonical = input.match(/^(\d{2})-(\d{2})$/);
  if (canonical) {
    const month = Number(canonical[1]);
    const day = Number(canonical[2]);
    if (month >= 1 && month <= 12) {
      const limit = month === 2 ? 29 : daysInMonth(2000, month);
      if (day >= 1 && day <= limit) return input;
    }
  }

  let year = null;
  let month = 0;
  let day = 0;
  let match = input.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
    if (year < 1900 || year > 2100) return "";
  } else {
    match = input.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/);
    if (!match) return "";
    day = Number(match[1]);
    month = Number(match[2]);
    if (match[3]) {
      year = Number(match[3]);
      if (year < 1900 || year > 2100) return "";
    }
  }

  if (!Number.isInteger(month) || month < 1 || month > 12) return "";
  if (!Number.isInteger(day) || day < 1) return "";
  const limit = year ? daysInMonth(year, month) : (month === 2 ? 29 : daysInMonth(2000, month));
  if (day > limit) return "";

  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return year ? `${year}-${mm}-${dd}` : `${mm}-${dd}`;
}

function normalizeCelebration(value) {
  const src = value && typeof value === "object" ? value : {};
  return {
    enabled: src.enabled !== false,
    showAge: src.showAge !== false,
    message: boundedString(src.message, MAX_CUSTOM_TEXT).replace(/\s+/g, " ").trim()
  };
}

function normalizeLockScreen(value) {
  const src = value && typeof value === "object" ? value : {};
  const list = Array.isArray(src.blocks) ? src.blocks : LOCK_SCREEN_DEFAULT_BLOCKS;
  const blocks = [];
  for (const id of list.slice(0, LOCK_SCREEN_BLOCK_IDS.length)) {
    if (LOCK_SCREEN_BLOCK_IDS.includes(id) && !blocks.includes(id)) blocks.push(id);
  }
  return {
    blocks,
    customText: boundedString(src.customText, MAX_CUSTOM_TEXT).replace(/\s+/g, " ").trim()
  };
}

// Today where the students are, not on the server's UTC clock: after midnight in
// Kyiv the UTC date is still yesterday. Spanish timetables use Madrid time.
const SCHOOL_TIME_ZONES = { es: "Europe/Madrid" };
function schoolTodayISO(lang, nowMs = Date.now()) {
  const timeZone = SCHOOL_TIME_ZONES[lang] || "Europe/Kyiv";
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(nowMs);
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

  const defaultRoom = roomText(pickFirst(
    profileSource.defaultRoom,
    profileSource.room,
    source.defaultRoom,
    ""
  ));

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
  const alternatingWeeks = pickFirst(
    strictBoolean(scheduleSource.alternatingWeeks),
    strictBoolean(source.alternatingWeeks),
    hasWeekB
  );

  const vacations = normalizeVacations(pickFirst(scheduleSource.vacations, source.vacations));
  const weekAnchor = normalizeWeekAnchor(pickFirst(scheduleSource.weekAnchor, source.weekAnchor));

  const requestedLang = pickFirst(lang, source.settings && source.settings.language);
  const outputLang = LANGS.includes(requestedLang) ? requestedLang : detectLang(requestedLang);

  const settingsSource = source.settings && typeof source.settings === "object" ? source.settings : {};
  const gradeScale = GRADE_SCALES.includes(Number(settingsSource.gradeScale)) ? Number(settingsSource.gradeScale) : 10;
  const allowedThemes = widgetThemeIds();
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
    maxBlocksPerColumn: [1, 2, 3, 4].includes(Number(layoutSource.maxBlocksPerColumn))
      ? Number(layoutSource.maxBlocksPerColumn)
      : 3,
    widgetSize: ["auto", "2x2", "4x2", "4x4", "4x6"].includes(layoutSource.widgetSize)
      ? layoutSource.widgetSize
      : "auto"
  };
  const todayISO = schoolTodayISO(outputLang);
  const gradeValues = Array.isArray(source.grades)
    ? source.grades.slice(0, MAX_GRADES).map(gradeValue)
      .filter(grade => Number.isFinite(grade) && grade >= 0 && grade <= gradeScale)
    : [];
  const exams = [
    ...(Array.isArray(source.exams) ? source.exams.slice(0, MAX_EXAMS)
      .filter(exam => exam && typeof exam === "object")
      .map((exam, index) => ({
        id: boundedString(exam.id || `exam_${index + 1}`, 64),
        subject: boundedString(exam.subject || "Exam", 120),
        dateISO: dayNumber(exam.dateISO) !== null ? exam.dateISO : todayISO,
        topic: boundedString(exam.topic || "", 500),
        grade: exam.grade !== undefined && exam.grade !== null ? boundedString(exam.grade, 32) : ""
      })) : []),
    ...gradeValues.map((grade, index) => ({
      id: `grade_${index + 1}`,
      subject: tr(outputLang, "previousGrade"),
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
      name: boundedString(pickFirst(profileSource.name, source.name, "") || "", 80)
        .replace(/\s+/g, " ")
        .trim(),
      birthday: normalizeBirthday(pickFirst(profileSource.birthday, source.birthday, "")),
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
      ...(weekAnchor ? { weekAnchor } : {}),
      vacations,
      overrides: {}
    },
    tasks: [],
    exams,
    attendance: normalizeAttendance(source.attendance),
    calendar: {
      anchorDate: todayISO,
      offset: 0
    },
    settings: {
      language: outputLang,
      theme: allowedThemes.includes(settingsSource.theme) ? settingsSource.theme : "aurora",
      // Only when given: a phone keeps its own tweaks when a timetable without them arrives.
      ...(settingsSource.styleTweaks && typeof settingsSource.styleTweaks === "object"
        ? { styleTweaks: sanitizeStyleTweaks(settingsSource.styleTweaks) }
        : {}),
      // The link to the look picked in the bot; only when the server put one in.
      ...(normalizeStyleSync(settingsSource.styleSync) ? { styleSync: normalizeStyleSync(settingsSource.styleSync) } : {}),
      accent: allowedAccents.includes(settingsSource.accent) ? settingsSource.accent : "blue",
      bgStyle: settingsSource.bgStyle === "clean" ? "clean" : "glow",
      cardRadius: ["sharp", "rounded", "pill"].includes(settingsSource.cardRadius)
        ? settingsSource.cardRadius
        : "rounded",
      gradeScale,
      gpaTarget: Number.isFinite(Number(settingsSource.gpaTarget))
        ? Math.max(0, Math.min(gradeScale, Number(settingsSource.gpaTarget)))
        : 0,
      attendanceLimit: Number.isInteger(settingsSource.attendanceLimit)
        ? Math.max(0, Math.min(100, settingsSource.attendanceLimit))
        : 3,
      debugState: ["in_lesson", "big_break", "weekend_recap", "exam_tomorrow"].includes(settingsSource.debugState)
        ? settingsSource.debugState
        : "",
      layout,
      celebration: normalizeCelebration(settingsSource.celebration),
      lockScreen: normalizeLockScreen(settingsSource.lockScreen),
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

module.exports = { normalizeConfig, schoolTodayISO };


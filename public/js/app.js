// Student Planner Mini App ? wizard state, rendering and Telegram integration.
import { T } from "./i18n.js";
import { initAppearance } from "./appearance.js";
import { initDevTools } from "./devtools.js";
import { createDraftStore } from "./draft.js";
import { makeDraft, hasContent, MY_TIMETABLE_KEYS } from "./draft-core.js";
import {
  loadCatalog, catalogReady, catalogIds, isCatalogTheme, catalogText, catalogThemeName, catalogEmoji,
  catalogAccents, sanitizeTweaks, drawThemeCard, drawWidgetPreview,
  autoThemeId, carPresets, isCarTheme, onCarPictureLoaded
} from "./catalog-preview.js";
import { DAY_ORDER, PALETTE, THEMES, ACCENT_COLORS, BLOCK_IDS, LOCK_BLOCK_IDS, LOCK_BLOCK_DEFAULTS, GRADE_SCALES } from "./constants.js";
import {
  clampInt, escapeHtml, safeColor, toMinutes, toHHMM,
  pickLang, normalizeBirthday, encodePreset, decodePreset, timeoutSignal, parseGradeList, nextSubjectSeq
} from "./util.js";
import {
  tg, haptics, initTelegramChrome, showBackButton, setMainButton,
  closeMiniApp, showAlert
} from "./telegram.js";


const params = new URLSearchParams(window.location.search);
// The "new styles" button of the bot opens the builder right at the style picker.
const OPEN_STYLES = params.get("open") === "styles";
const DEFAULT_TWEAKS = { accent: "theme", glass: "normal", compact: false, frame: "theme", texture: true };
const THEME_TABS = ["new", "auto", "classic"];


function detectInitialLang() {
  const fromQuery = pickLang(params.get("lang"));
  if (fromQuery) return fromQuery;
  const tgUser = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
  return pickLang(tgUser && tgUser.language_code) || "en";
}

const state = {
  lang: detectInitialLang(),
  step: 1,
  platform: params.get("platform") === "android" ? "android" : "ios",
  theme: "aurora",
  // The style picker's tab: the 12 catalog styles ("new") or the classic ones.
  themeTab: "new",
  styleTweaks: { ...DEFAULT_TWEAKS },
  previewFamily: "medium",
  accent: "blue",
  bgStyle: "glow",
  cardRadius: "rounded",
  gradeScale: 10,
  gpaTarget: 0,
  attendanceLimit: 3,
  gradeEntries: "",
  layout: {
    heroMode: "ring",
    lessonsPerDay: -1,
    widgetSize: "auto",
    maxBlocksPerColumn: 3,
    showStatsRow: true,
    statTiles: ["tasks", "exams", "load"],
    leftBlocks: ["timeline"],
    rightBlocks: ["tasks", "exams"],
    showBreaks: true,
    showRooms: true,
    showTeachers: false,
    showFooter: true
  },
  blockColumns: { timeline: "left", tasks: "right", exams: "right", next_day: "right", free_windows: "left" },
  name: "",
  birthday: "",
  celebration: { enabled: true, showAge: true, message: "" },
  lockBlocks: [...LOCK_BLOCK_DEFAULTS],
  lockCustomText: "",
  group: "",
  defaultRoom: "",
  activeDays: [1, 2, 3, 4, 5],
  sameCounts: true,
  globalCount: 6,
  dayCounts: { 0: 6, 1: 6, 2: 6, 3: 6, 4: 6, 5: 6, 6: 6 },
  sameWeeks: true,
  week: 1,
  startTime: "08:30",
  duration: 45,
  breakMin: 10,
  extraBreaks: [],
  // Holiday rows as typed: { from, to, name }, checked when leaving step 1.
  vacations: [],
  // 1 or 2 once the person picks the current week; 0 keeps the default rhythm.
  currentWeek: 0,
  subjects: [],
  subjectSeq: 0,
  colorCursor: 0,
  timetables: { 1: {}, 2: {} },
  sheet: null,
  submitting: false
};

const el = {
  langSwitch: document.getElementById("langSwitch"),
  progress: document.getElementById("progress"),
  stepPills: document.getElementById("stepPills"),
  platformPicker: document.getElementById("platformPicker"),
  stepCounter: document.getElementById("stepCounter"),
  stepName: document.getElementById("stepName"),
  groupInput: document.getElementById("groupInput"),
  roomInput: document.getElementById("roomInput"),
  dayChips: document.getElementById("dayChips"),
  sameCounts: document.getElementById("sameCounts"),
  countArea: document.getElementById("countArea"),
  sameWeeks: document.getElementById("sameWeeks"),
  weekModeHint: document.getElementById("weekModeHint"),
  currentWeekRow: document.getElementById("currentWeekRow"),
  currentWeekPicker: document.getElementById("currentWeekPicker"),
  vacationList: document.getElementById("vacationList"),
  addVacationBtn: document.getElementById("addVacationBtn"),
  startInput: document.getElementById("startInput"),
  durationInput: document.getElementById("durationInput"),
  breakInput: document.getElementById("breakInput"),
  extraBreaks: document.getElementById("extraBreaks"),
  addBreakBtn: document.getElementById("addBreakBtn"),
  bellPreview: document.getElementById("bellPreview"),
  subjectsList: document.getElementById("subjectsList"),
  addSubjectBtn: document.getElementById("addSubjectBtn"),
  weekTabs: document.getElementById("weekTabs"),
  timetable: document.getElementById("timetable"),
  styleCustomizer: document.getElementById("styleCustomizer"),
  backBtn: document.getElementById("backBtn"),
  nextBtn: document.getElementById("nextBtn"),
  sheetBackdrop: document.getElementById("sheetBackdrop"),
  sheetTitle: document.getElementById("sheetTitle"),
  sheetList: document.getElementById("sheetList"),
  sheetCancel: document.getElementById("sheetCancel"),
  submittingOverlay: document.getElementById("submittingOverlay"),
  draftBanner: document.getElementById("draftBanner"),
  draftText: document.getElementById("draftText"),
  draftResume: document.getElementById("draftResume"),
  draftDiscard: document.getElementById("draftDiscard")
};

const schoolYear = window.SPSchoolYear;

function tr(key, ...args) {
  const dict = T[state.lang] || T.en;
  const value = dict[key] !== undefined ? dict[key] : T.en[key];
  return typeof value === "function" ? value(...args) : value;
}






function weekdayName(day) {
  const names = tr("weekdaysFull");
  return Array.isArray(names) ? names[day] : "";
}

function dayCount(day) {
  return state.sameCounts
    ? clampInt(state.globalCount, 1, 12, 6)
    : clampInt(state.dayCounts[day], 1, 12, 6);
}

function maxDayCount() {
  const counts = state.activeDays.map(dayCount);
  return Math.max(1, ...counts);
}

function ensureTimetables() {
  for (const weekKey of [1, 2]) {
    if (!state.timetables[weekKey]) state.timetables[weekKey] = {};
    for (let day = 0; day <= 6; day++) {
      const length = state.activeDays.includes(day) ? dayCount(day) : 0;
      let list = state.timetables[weekKey][day];
      if (!Array.isArray(list)) list = [];
      // Lessons past the current count are kept: going 6 → 1 → 10 while typing, or
      // switching a day off and on, must not erase them. buildConfig cuts the list.
      while (list.length < length) list.push(null);
      state.timetables[weekKey][day] = list;
    }
  }
}

function updateLangSwitch() {
  el.langSwitch.querySelectorAll("[data-lang]").forEach(button => {
    button.classList.toggle("active", button.dataset.lang === state.lang);
  });
}

function applyTranslations() {
  document.documentElement.lang = state.lang;
  document.title = "Student Planner";
  document.querySelectorAll("[data-i18n]").forEach(node => {
    node.textContent = tr(node.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-ph]").forEach(node => {
    node.placeholder = tr(node.dataset.i18nPh);
  });
  document.querySelectorAll("[data-i18n-aria]").forEach(node => {
    node.setAttribute("aria-label", tr(node.dataset.i18nAria));
  });
  updateLangSwitch();
  updateWeekModeHint();
}

function updateWeekModeHint() {
  el.weekModeHint.textContent = state.sameWeeks ? tr("weekModeSame") : tr("weekModeAlt");
}

function todayISO() {
  return schoolYear.localISO(new Date());
}

function currentWeekNumber() {
  return state.currentWeek === 1 || state.currentWeek === 2
    ? state.currentWeek
    : schoolYear.weekNumberOn("", todayISO());
}

function renderCurrentWeek() {
  el.currentWeekRow.classList.toggle("hidden", state.sameWeeks);
  if (state.sameWeeks) return;
  const week = currentWeekNumber();
  el.currentWeekPicker.innerHTML = [1, 2].map(n => `
    <button type="button" data-current-week="${n}" class="${n === week ? "active" : ""}">${escapeHtml(tr(n === 1 ? "week1" : "week2"))}</button>`).join("");
}

function renderVacations(invalidIndex = -1) {
  el.addVacationBtn.disabled = state.vacations.length >= schoolYear.MAX_VACATIONS;
  if (!state.vacations.length) {
    el.vacationList.innerHTML = `<p class="hint">${escapeHtml(tr("noVacations"))}</p>`;
    return;
  }
  el.vacationList.innerHTML = state.vacations.map((item, index) => `
    <div class="extra-row${index === invalidIndex ? " invalid" : ""}" data-vacation-index="${index}">
      <div class="extra-fields">
        <label>
          <span>${escapeHtml(tr("vacationFrom"))}</span>
          <input type="date" min="2000-01-01" max="2100-12-31" value="${escapeHtml(item.from || "")}" data-vacation-field="from">
        </label>
        <label>
          <span>${escapeHtml(tr("vacationTo"))}</span>
          <input type="date" min="${escapeHtml(item.from || "2000-01-01")}" max="2100-12-31" value="${escapeHtml(item.to || "")}" data-vacation-field="to">
        </label>
        <label class="span-2">
          <span>${escapeHtml(tr("vacationName"))}</span>
          <input type="text" maxlength="${schoolYear.MAX_VACATION_NAME}" autocomplete="off" placeholder="${escapeHtml(tr("vacationNamePh"))}" value="${escapeHtml(item.name || "")}" data-vacation-field="name">
        </label>
      </div>
      <button class="icon-btn" type="button" data-remove-vacation="${index}" aria-label="${escapeHtml(tr("remove"))}">×</button>
    </div>`).join("");
}

function vacationProblem(result) {
  const row = result.index + 1;
  if (result.error === "tooMany") return tr("vacationErrTooMany", schoolYear.MAX_VACATIONS);
  if (result.error === "tooLong") return tr("vacationErrTooLong", row, schoolYear.MAX_VACATION_DAYS);
  if (result.error === "order") return tr("vacationErrOrder", row);
  return tr("vacationErrDates", row);
}

function updateProgress() {
  Array.from(el.progress.children).forEach((bar, index) => {
    bar.classList.toggle("done", index < state.step);
  });
  el.stepCounter.textContent = tr("stepOf", state.step, 5);
  el.stepName.textContent = tr("stepNames")[state.step - 1];
  el.stepPills.innerHTML = tr("stepNames").map((name, index) => `<button type="button" class="step-pill${index + 1 === state.step ? " active" : ""}" data-jump-step="${index + 1}">${index + 1}. ${escapeHtml(name)}</button>`).join("");
  el.platformPicker.querySelectorAll("[data-platform]").forEach(button => {
    button.classList.toggle("primary", button.dataset.platform === state.platform);
    button.classList.toggle("secondary", button.dataset.platform !== state.platform);
  });
}

function navLabel() {
  return state.submitting
    ? tr("generating")
    : state.step === 5
      ? tr("generate")
      : tr("next");
}

function updateNav() {
  el.backBtn.style.visibility = state.step === 1 ? "hidden" : "visible";
  el.backBtn.disabled = state.submitting;
  el.backBtn.textContent = tr("back");
  el.nextBtn.disabled = state.submitting;
  el.nextBtn.textContent = navLabel();
  if (el.submittingOverlay) {
    el.submittingOverlay.classList.toggle("hidden", !state.submitting);
    el.submittingOverlay.setAttribute("aria-hidden", String(!state.submitting));
  }
  syncTelegramNav();
}

// Mirror the wizard navigation onto the native Telegram BackButton/MainButton
// so the Mini App feels like a first-party screen. Outside Telegram the
// in-page nav bar stays the only control.
function syncTelegramNav() {
  // An open lesson picker comes first: Back closes it, the main button waits.
  const sheetOpen = Boolean(state.sheet);
  showBackButton(sheetOpen || (state.step > 1 && !state.submitting), () => {
    if (state.sheet) {
      closeSheet();
    } else if (state.step > 1 && !state.submitting) {
      haptics.tap();
      goTo(state.step - 1);
    }
  });
  setMainButton({
    text: navLabel(),
    visible: !sheetOpen,
    loading: state.submitting,
    onClick: advance
  });
}

function advance() {
  if (state.submitting) return;
  haptics.tap();
  if (state.step < 5) {
    if (validateStep(state.step)) goTo(state.step + 1);
    return;
  }
  generateWidget();
}

function goTo(step) {
  if (step !== state.step) haptics.select();
  state.step = Math.min(5, Math.max(1, step));
  if (state.step > 1) leaveDraftOffer();
  document.querySelectorAll(".step").forEach(section => {
    section.classList.toggle("active", Number(section.dataset.step) === state.step);
  });
  updateProgress();
  updateNav();
  renderCurrentStep();
  window.scrollTo({ top: 0, behavior: "smooth" });
  announceStep();
}

// Screen readers hear the new step: focus goes to its first heading. Not on the
// first render, where focus would jump before the person did anything.
let firstStepShown = false;
function announceStep() {
  if (!firstStepShown) {
    firstStepShown = true;
    return;
  }
  const heading = document.querySelector(".step.active h1, .step.active h2");
  if (!heading) return;
  heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
}

function renderCurrentStep() {
  if (state.step === 1) {
    el.sameCounts.checked = state.sameCounts;
    el.sameWeeks.checked = state.sameWeeks;
    renderDayChips();
    renderCountArea();
    updateWeekModeHint();
    renderCurrentWeek();
    renderVacations();
  } else if (state.step === 2) {
    renderExtraBreaks();
    renderBellPreview();
  } else if (state.step === 3) {
    renderSubjects();
  } else if (state.step === 4) {
    renderWeekTabs();
    renderTimetable();
  } else if (state.step === 5) {
    renderStyleCustomizer();
  }
}

function blockName(id) {
  const keys = {
    timeline: "blockTimeline",
    tasks: "blockTasks",
    exams: "blockExams",
    next_day: "blockNextDay",
    free_windows: "blockFreeWindows"
  };
  return tr(keys[id]);
}

function statTileName(id) {
  const keys = {
    tasks: "tileTasks", exams: "tileExams", load: "tileLoad",
    streak: "tileStreak", lessons_left: "tileLessonsLeft",
    gpa: "tileGpa", attendance: "tileAttendance"
  };
  return tr(keys[id] || "tileTasks");
}

// previewOnly: only the widget picture is redrawn, so a text field being typed in
// keeps its focus and the keyboard stays open.
function renderStyleCustomizer({ previewOnly = false } = {}) {
  const theme = THEMES.find(item => item.id === state.theme) || THEMES[3];
  const layout = state.layout;
  const radius = { sharp: "8px", rounded: "14px", pill: "20px" }[state.cardRadius];
  const blockPreview = ids => ids.map(id => {
    const detail = id === "timeline"
      ? `08:30–09:15${layout.showBreaks ? ` · ${tr("previewBreak")}` : ""}${layout.showRooms ? " · 204" : ""}${layout.showTeachers ? ` · ${tr("previewTeacher")}` : ""}`
      : id === "free_windows" ? "10:10–10:30" : tr("previewToday");
    return `<div class="preview-block">${escapeHtml(blockName(id))}<small>${escapeHtml(detail)}</small></div>`;
  }).join("");
  const leftPreview = blockPreview(layout.leftBlocks);
  const rightPreview = blockPreview(layout.rightBlocks);
  const leftWidth = layout.leftBlocks.length && layout.rightBlocks.length ? "" : "flex:1";
  const rightWidth = layout.leftBlocks.length && layout.rightBlocks.length ? "" : "flex:1";
  const heroClass = layout.heroMode === "hidden"
    ? "hidden"
    : layout.heroMode === "minimal_text"
      ? "minimal"
      : layout.heroMode === "compact"
        ? "compact"
        : "";
  const heroDetail = [
    layout.showRooms ? tr("previewRoom") : "",
    layout.showTeachers ? tr("previewTeacher") : ""
  ].filter(Boolean).join(" · ");
  const firstSubject = state.subjects.find(subject => String(subject.name || "").trim());
  const previewSubject = firstSubject ? firstSubject.name : tr("previewSubject");
  const enteredGrades = parseGradeList(state.gradeEntries, state.gradeScale);
  const currentAverage = enteredGrades.length
    ? (enteredGrades.reduce((sum, grade) => sum + grade, 0) / enteredGrades.length).toFixed(1)
    : "—";
  const sampleValues = { tasks: "4/10", exams: "2", load: "72%", streak: "5", lessons_left: "3", gpa: currentAverage, attendance: "—" };
  const statPreview = layout.showStatsRow
    ? `<div class="preview-kpis">${layout.statTiles.slice(0, 3).map(id => `<div class="preview-kpi"><span>${escapeHtml(statTileName(id))}</span><strong>${sampleValues[id] || "—"}</strong></div>`).join("")}</div>`
    : "";

  const toggles = [
    ["showStatsRow", "statsStrip"],
    ["showBreaks", "showBreaks"],
    ["showRooms", "showRooms"],
    ["showTeachers", "showTeachers"],
    ["showFooter", "showFooter"]
  ];
  const blockRows = BLOCK_IDS.map(id => {
    const column = state.blockColumns[id] || (id === "timeline" || id === "free_windows" ? "left" : "right");
    const list = column === "left" ? layout.leftBlocks : layout.rightBlocks;
    const index = list.indexOf(id);
    const enabled = index !== -1;
    return `<div class="block-row" data-block-row="${id}">
      <label class="toggle-row" style="gap:7px;margin:0">
        <span><span style="font-size:12px;font-weight:650">${escapeHtml(blockName(id))}</span><small class="hint" style="display:block">${enabled ? escapeHtml(tr("on")) : escapeHtml(tr("off"))}</small></span>
        <span class="switch"><input type="checkbox" data-block-toggle="${id}" ${enabled ? "checked" : ""}><i></i></span>
      </label>
      <div class="block-control">
        <select data-block-column="${id}" aria-label="${escapeHtml(blockName(id))}">
          <option value="left" ${column === "left" ? "selected" : ""}>${escapeHtml(tr("left"))}</option>
          <option value="right" ${column === "right" ? "selected" : ""}>${escapeHtml(tr("right"))}</option>
        </select>
      </div>
      <div class="block-control">
        <button class="mini-btn" type="button" data-block-move="up" data-block-id="${id}" aria-label="${escapeHtml(tr("moveUp"))}" ${!enabled || index === 0 ? "disabled" : ""}>↑</button>
        <button class="mini-btn" type="button" data-block-move="down" data-block-id="${id}" aria-label="${escapeHtml(tr("moveDown"))}" ${!enabled || index === list.length - 1 ? "disabled" : ""}>↓</button>
      </div>
    </div>`;
  }).join("");
  const lockRows = LOCK_BLOCK_IDS.map(id => {
    const index = state.lockBlocks.indexOf(id);
    const enabled = index !== -1;
    const key = `lockBlock${id.split("_").map(part => part[0].toUpperCase() + part.slice(1)).join("")}`;
    return `<div class="block-row" data-lock-row="${id}">
      <label class="toggle-row" style="gap:7px;margin:0">
        <span><span style="font-size:12px;font-weight:650">${escapeHtml(tr(key))}</span><small class="hint" style="display:block">${escapeHtml(enabled ? tr("on") : tr("off"))}</small></span>
        <span class="switch"><input type="checkbox" data-lock-toggle="${id}" ${enabled ? "checked" : ""}><i></i></span>
      </label>
      <div class="block-control">
        <button class="mini-btn" type="button" data-lock-move="up" data-lock-id="${id}" aria-label="${escapeHtml(tr("moveUp"))}" ${!enabled || index === 0 ? "disabled" : ""}>↑</button>
        <button class="mini-btn" type="button" data-lock-move="down" data-lock-id="${id}" aria-label="${escapeHtml(tr("moveDown"))}" ${!enabled || index === state.lockBlocks.length - 1 ? "disabled" : ""}>↓</button>
      </div>
    </div>`;
  }).join("");

  const catalogTheme = isCatalogTheme(state.theme);
  const previewHtml = catalogTheme ? catalogPreviewHtml() : `
    <div class="preview-widget ${state.bgStyle === "glow" && !theme.id.startsWith("minimal") && theme.id !== "oled" ? "glow" : "clean"}"
      style="--widget-bg:${theme.bg};--widget-card:${theme.card};--widget-text:${theme.text};--widget-muted:${theme.muted};--widget-border:${theme.border};--widget-accent:${ACCENT_COLORS[state.accent]};--widget-radius:${radius};--preview-bg2:${theme.card}">
      <div class="preview-head"><span>${escapeHtml(state.group || "10-A")}</span><span>${escapeHtml(tr("weekdaysShort")[1])} · 08:30</span></div>
      <div class="preview-hero ${heroClass}">
        <div><div class="preview-meta">#1 · 08:30–09:15</div><div class="preview-subject">${escapeHtml(previewSubject)}</div>${heroDetail ? `<div class="preview-muted">${escapeHtml(heroDetail)}</div>` : ""}</div>
        ${layout.heroMode === "ring" ? `<div class="preview-ring">4/10</div>` : ""}
      </div>
      ${statPreview}
      <div class="preview-columns">
        <div class="preview-column" style="${leftWidth}">${leftPreview}</div>
        <div class="preview-column" style="${rightWidth}">${rightPreview}</div>
      </div>
      ${layout.showFooter ? `<div class="preview-muted" style="position:relative;z-index:1;margin-top:8px">● ${escapeHtml(tr("previewGaps"))} · ${escapeHtml(tr("showFooter"))}</div>` : ""}
    </div>`;
  const html = `
    ${previewHtml}
    <div class="card" id="stylePicker">
      <div class="card-head"><div><h2>${escapeHtml(tr("themeTitle"))}</h2></div></div>
      ${themePickerHtml()}
      ${tg && tg.initData ? `<button type="button" class="btn secondary block apply-style" data-apply-style ${state.applyingStyle ? "disabled" : ""}>${escapeHtml(tr("applyStyle"))}</button>
      <p class="hint">${escapeHtml(tr("applyStyleHint"))}</p>` : ""}
    </div>
    ${catalogTheme ? styleTweaksHtml() : ""}
    <div class="card customizer-grid">
      <h2>${escapeHtml(tr("appearanceTitle"))}</h2>
      ${catalogTheme ? "" : `
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("accentTitle"))}</p>
        <div class="accent-grid">${Object.entries(ACCENT_COLORS).map(([id, color]) => `<button type="button" class="accent-choice${id === state.accent ? " selected" : ""}" data-accent="${id}" aria-label="${escapeHtml(tr(`accent${id[0].toUpperCase()}${id.slice(1)}`))}"><i class="accent-swatch" style="background:${color}"></i><span>${escapeHtml(tr(`accent${id[0].toUpperCase()}${id.slice(1)}`))}</span></button>`).join("")}</div>
      </div>
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("bgStyleTitle"))}</p>
        <div class="choice-grid">
          <button type="button" class="choice-card${state.bgStyle === "clean" ? " selected" : ""}" data-bg-style="clean">${escapeHtml(tr("bgClean"))}</button>
          <button type="button" class="choice-card${state.bgStyle === "glow" ? " selected" : ""}" data-bg-style="glow">${escapeHtml(tr("bgGlow"))}</button>
        </div>
      </div>
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("radiusTitle"))}</p>
        <div class="choice-grid">
          ${[["sharp", "radiusSharp"], ["rounded", "radiusRounded"], ["pill", "radiusPill"]].map(([id, key]) => `<button type="button" class="choice-card${state.cardRadius === id ? " selected" : ""}" data-radius="${id}">${escapeHtml(tr(key))}</button>`).join("")}
        </div>
      </div>
      `}
      <label class="field-label">${escapeHtml(tr("gradeScale"))}
        <select class="input" data-grade-scale>${GRADE_SCALES.map(scale => `<option value="${scale}" ${state.gradeScale === scale ? "selected" : ""}>${escapeHtml(tr(`gradeScale${scale}`))}</option>`).join("")}</select>
      </label>
      <label class="field-label">${escapeHtml(tr("gpaTarget"))}
        <input class="input" type="number" min="0" max="${state.gradeScale}" step="0.1" value="${state.gpaTarget}" data-gpa-target>
      </label>
      <label class="field-label">${escapeHtml(tr("attendanceLimit"))}
        <input class="input" type="number" min="0" max="100" step="1" value="${state.attendanceLimit}" data-attendance-limit>
      </label>
      <label class="field-label">${escapeHtml(tr("gradesInput"))}
        <input class="input" type="text" value="${escapeHtml(state.gradeEntries)}" data-grade-list placeholder="8, 9.5, 7">
        <small class="hint">${escapeHtml(tr("gradesHint"))}: ${currentAverage}${state.gpaTarget > 0 && enteredGrades.length ? ` · ${escapeHtml(tr("gpaTarget"))}: ${Math.max(0, Math.min(state.gradeScale, (state.gpaTarget * (enteredGrades.length + 1)) - enteredGrades.reduce((sum, grade) => sum + grade, 0))).toFixed(1)}` : ""}</small>
      </label>
    </div>
    <div class="card customizer-grid">
      <h2>${escapeHtml(tr("layoutTitle"))}</h2>
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("heroTitle"))}</p>
        <div class="choice-grid">
          ${[["ring", "heroRing"], ["compact", "heroCompact"], ["minimal_text", "heroMinimal"], ["hidden", "heroHidden"]].map(([id, key]) => `<button type="button" class="choice-card${layout.heroMode === id ? " selected" : ""}" data-hero-mode="${id}">${escapeHtml(tr(key))}</button>`).join("")}
        </div>
      </div>
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("lessonsTitle"))}</p>
        <div class="choice-grid">
          ${[["-1", "lessonsAuto"], ["1", "lessonsOne"], ["2", "lessonsTwo"], ["0", "lessonsAll"]].map(([id, key]) => `<button type="button" class="choice-card${String(layout.lessonsPerDay ?? -1) === id ? " selected" : ""}" data-lessons="${id}">${escapeHtml(tr(key))}</button>`).join("")}
        </div>
      </div>
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("sizeTitle"))}</p>
        <div class="choice-grid">
          ${[["auto", "sizeAuto"], ["2x2", "size2x2"], ["4x2", "size4x2"], ["4x4", "size4x4"], ["4x6", "size4x6"]].map(([id, key]) => `<button type="button" class="choice-card${(layout.widgetSize || "auto") === id ? " selected" : ""}" data-widget-size="${id}">${escapeHtml(tr(key))}</button>`).join("")}
        </div>
        <small class="hint">${escapeHtml(tr("sizeHint"))}</small>
      </div>
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("maxBlocksTitle"))}</p>
        <select class="input" data-max-blocks aria-label="${escapeHtml(tr("maxBlocksTitle"))}">
          ${[1, 2, 3, 4].map(value => `<option value="${value}" ${Number(layout.maxBlocksPerColumn) === value ? "selected" : ""}>${value}</option>`).join("")}
        </select>
        <small class="hint">${escapeHtml(tr("maxBlocksHint"))}</small>
      </div>
      <div>${toggles.map(([id, key]) => `<label class="toggle-row"><span>${escapeHtml(tr(key))}</span><span class="switch"><input type="checkbox" data-layout-toggle="${id}" ${layout[id] ? "checked" : ""}><i></i></span></label>`).join("")}</div>
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("statTilesTitle"))}</p>
        ${[0, 1, 2].map(index => `<select class="input" data-stat-tile="${index}" aria-label="${escapeHtml(tr("statTilesTitle"))}">${["tasks", "exams", "load", "streak", "lessons_left", "gpa", "attendance"].map(id => `<option value="${id}" ${layout.statTiles[index] === id ? "selected" : ""}>${escapeHtml(statTileName(id))}</option>`).join("")}</select>`).join("")}
      </div>
      <div><p class="hint" style="margin:0 0 8px">${escapeHtml(tr("blocksTitle"))}</p>${blockRows}</div>
    </div>
    <div class="card customizer-grid">
      <h2>${escapeHtml(tr("profileCardTitle"))}</h2>
      <label class="field-label">${escapeHtml(tr("profileNameLabel"))}
        <input class="input" type="text" maxlength="80" value="${escapeHtml(state.name)}" data-profile-name placeholder="${escapeHtml(tr("profileNamePlaceholder"))}" autocomplete="off">
      </label>
      <label class="field-label">${escapeHtml(tr("birthdayLabel"))}
        <input class="input" type="text" maxlength="10" inputmode="numeric" value="${escapeHtml(state.birthday)}" data-birthday placeholder="${escapeHtml(tr("birthdayPlaceholder"))}" autocomplete="off">
        <small class="hint">${escapeHtml(tr("birthdayHint"))}</small>
      </label>
      <div>
        <label class="toggle-row"><span>${escapeHtml(tr("celebrationToggle"))}</span><span class="switch"><input type="checkbox" data-celebration-toggle ${state.celebration.enabled ? "checked" : ""}><i></i></span></label>
        <label class="toggle-row"><span>${escapeHtml(tr("celebrationShowAge"))}</span><span class="switch"><input type="checkbox" data-celebration-age ${state.celebration.showAge ? "checked" : ""}><i></i></span></label>
      </div>
      <label class="field-label">${escapeHtml(tr("celebrationMessageLabel"))}
        <input class="input" type="text" maxlength="120" value="${escapeHtml(state.celebration.message)}" data-celebration-message placeholder="${escapeHtml(tr("celebrationMessagePlaceholder"))}" autocomplete="off">
      </label>
      <div>
        <p class="hint" style="margin:0 0 4px">${escapeHtml(tr("lockScreenTitle"))}</p>
        <small class="hint" style="display:block;margin-bottom:8px">${escapeHtml(tr("lockScreenHint"))}</small>
        ${lockRows}
      </div>
      <label class="field-label">${escapeHtml(tr("lockCustomTextLabel"))}
        <input class="input" type="text" maxlength="120" value="${escapeHtml(state.lockCustomText)}" data-lock-custom-text placeholder="${escapeHtml(tr("lockCustomTextPlaceholder"))}" autocomplete="off">
      </label>
    </div>
    <div class="card">
      <h2>${escapeHtml(tr("sharePreset"))}</h2>
      <button type="button" class="btn secondary block" data-share-preset>${escapeHtml(tr("sharePreset"))}</button>
      <label class="field-label" style="margin-top:10px">${escapeHtml(tr("presetCodeLabel"))}
        <input class="input" type="text" data-preset-code autocomplete="off" placeholder="SP1:…">
      </label>
      <button type="button" class="btn secondary block" data-import-preset>${escapeHtml(tr("importPreset"))}</button>
    </div>`;
  if (previewOnly) {
    const current = el.styleCustomizer.querySelector(".preview-widget");
    const template = document.createElement("template");
    template.innerHTML = html;
    const fresh = template.content.querySelector(".preview-widget");
    if (current && fresh) {
      current.replaceWith(fresh);
      paintCatalog();
      return;
    }
  }
  el.styleCustomizer.innerHTML = html;
  paintCatalog();
}

// ---- Catalog styles (the 12 new ones) -----------------------------------------

function catalogPreviewHtml() {
  const families = [["small", "size2x2"], ["medium", "size4x2"], ["large", "size4x4"]];
  return `<div class="preview-widget catalog-wrap">
      <div class="choice-grid catalog-sizes">${families.map(([id, key]) => `<button type="button" class="choice-card${state.previewFamily === id ? " selected" : ""}" data-preview-family="${id}">${escapeHtml(tr(key))}</button>`).join("")}</div>
      <canvas class="catalog-preview catalog-${state.previewFamily}" data-catalog-canvas role="img" aria-label="${escapeHtml(catalogThemeName(state.theme, state.lang))}"></canvas>
    </div>`;
}

function themePickerHtml() {
  const classicGrid = `<div class="theme-grid">${THEMES.map(item => `<button type="button" class="theme-card${item.id === state.theme ? " selected" : ""}" data-theme="${item.id}">
        <span class="theme-swatch"><i style="background:${item.bg}"></i><i style="background:${item.card}"></i><i style="background:${ACCENT_COLORS[state.accent]}"></i></span>
        <span class="theme-name">${escapeHtml(tr(`theme_${item.id}`))}</span>
      </button>`).join("")}</div>`;
  // Without the engine (an old server or no network) only the classic styles are offered.
  if (!catalogReady()) return classicGrid;
  const cars = autoThemeId() ? carPresets() : [];
  const tabIds = THEME_TABS.filter(id => id !== "auto" || cars.length);
  const tab = tabIds.includes(state.themeTab) ? state.themeTab : "new";
  const tabLabel = { new: "menu_new", auto: "menu_auto", classic: "menu_classic" };
  // The third tab, «🏎 Cars / Blueprints», sits between the new and the classic styles.
  const tabs = `<div class="choice-grid theme-tabs" role="tablist">${tabIds.map(id => `
      <button type="button" role="tab" aria-selected="${tab === id}" class="choice-card${tab === id ? " selected" : ""}" data-theme-tab="${id}">${escapeHtml(catalogText(state.lang, tabLabel[id]))}</button>`).join("")}
    </div>`;
  if (tab === "classic") return tabs + classicGrid;
  if (tab === "auto") {
    const chosen = isCarTheme(state.theme) ? sanitizeTweaks(state.styleTweaks).bgPreset : "";
    return `${tabs}<div class="theme-grid">${cars.map(car => `<button type="button" class="theme-card catalog-card${car.id === chosen ? " selected" : ""}" data-car="${escapeHtml(car.id)}">
        <canvas data-car-canvas="${escapeHtml(car.id)}" aria-hidden="true"></canvas>
        <span class="theme-name">${escapeHtml(`${car.emoji} ${car.name}`.trim())}</span>
      </button>`).join("")}</div>`;
  }
  return `${tabs}<div class="theme-grid">${catalogIds().map(id => `<button type="button" class="theme-card catalog-card${id === state.theme ? " selected" : ""}" data-theme="${id}">
        <canvas data-theme-canvas="${id}" aria-hidden="true"></canvas>
        <span class="theme-name">${escapeHtml(`${catalogEmoji(id)} ${catalogThemeName(id, state.lang)}`.trim())}</span>
      </button>`).join("")}</div>`;
}

function styleTweaksHtml() {
  const tw = sanitizeTweaks(state.styleTweaks);
  const T = key => escapeHtml(catalogText(state.lang, key));
  const choice = (name, values, label) => `<div class="choice-grid">${values.map(value => `<button type="button" class="choice-card${tw[name] === value ? " selected" : ""}" data-tweak="${name}" data-value="${value}">${label(value)}</button>`).join("")}</div>`;
  const accents = catalogAccents();
  const car = isCarTheme(state.theme);
  return `<div class="card customizer-grid">
      <h2>${T("tweaks")}</h2>
      ${car ? `<div><p class="hint" style="margin:0 0 8px">${T("tw_dim")}</p>${choice("bgDim", ["low", "medium", "high"], value => T(`dim_${value}`))}</div>` : ""}
      <div><p class="hint" style="margin:0 0 8px">${T("tw_layout")}</p>${choice("layout", ["card", "full"], value => T(`layout_${value}`))}</div>
      <div><p class="hint" style="margin:0 0 8px">${T("tw_accent")}</p>
        <div class="accent-grid">
          <button type="button" class="accent-choice${tw.accent === "theme" ? " selected" : ""}" data-tweak="accent" data-value="theme"><i class="accent-swatch theme-accent"></i><span>${T(car ? "tw_accent_car" : "tw_accent_theme")}</span></button>
          ${Object.entries(accents).map(([id, color]) => `<button type="button" class="accent-choice${tw.accent === id ? " selected" : ""}" data-tweak="accent" data-value="${escapeHtml(id)}"><i class="accent-swatch" style="background:${safeColor(color)}"></i><span>${T(`accent_${id}`)}</span></button>`).join("")}
        </div>
      </div>
      <div><p class="hint" style="margin:0 0 8px">${T("tw_glass")}</p>${choice("glass", ["soft", "normal", "strong"], value => T(`glass_${value}`))}</div>
      <div><p class="hint" style="margin:0 0 8px">${T("tw_frame")}</p>${choice("frame", ["theme", "hairline", "none"], value => T(`frame_${value}`))}</div>
      <div>
        <label class="toggle-row"><span>${T("tw_compact")}</span><span class="switch"><input type="checkbox" data-tweak-toggle="compact" ${tw.compact ? "checked" : ""}><i></i></span></label>
        <label class="toggle-row"><span>${T("tw_texture")}</span><span class="switch"><input type="checkbox" data-tweak-toggle="texture" ${tw.texture ? "checked" : ""}><i></i></span></label>
      </div>
    </div>`;
}

// Sample lessons from what the person entered, with the real bell times.
function previewSample() {
  const bell = computeBell();
  const names = state.subjects.map(subject => String(subject.name || "").trim()).filter(Boolean);
  const fallback = [tr("previewSubject")];
  const lessons = bell.slots.slice(0, 7).map((slot, index) => {
    const list = names.length ? names : fallback;
    return { subject: list[index % list.length], start: slot.start, end: slot.end, room: state.defaultRoom || (index === 0 ? "204" : "") };
  });
  const values = { tasks: "4", exams: "2", load: String(lessons.length), streak: "5", lessons_left: String(lessons.length), gpa: "—", attendance: "—" };
  return {
    group: state.group || "10-A",
    lessons,
    tiles: state.layout.statTiles.slice(0, 3).map(id => [catalogText(state.lang, `tile_${id}`), values[id] || "—"])
  };
}

function paintCatalog() {
  if (!catalogReady()) return;
  const tweaks = sanitizeTweaks(state.styleTweaks);
  el.styleCustomizer.querySelectorAll("[data-theme-canvas]").forEach(canvas => {
    drawThemeCard(canvas, canvas.dataset.themeCanvas, tweaks, state.lang);
  });
  // Each car card in its own colour, whatever accent the current style has.
  el.styleCustomizer.querySelectorAll("[data-car-canvas]").forEach(canvas => {
    drawThemeCard(canvas, autoThemeId(), { ...tweaks, bgPreset: canvas.dataset.carCanvas, accent: "theme" }, state.lang);
  });
  const preview = el.styleCustomizer.querySelector("[data-catalog-canvas]");
  if (preview) drawWidgetPreview(preview, state.theme, tweaks, state.previewFamily, previewSample(), state.lang);
}

function renderDayChips() {
  const shortNames = tr("weekdaysShort");
  el.dayChips.innerHTML = DAY_ORDER.map(day => {
    const active = state.activeDays.includes(day);
    return `<button class="chip${active ? " active" : ""}" type="button" data-day="${day}" aria-pressed="${active}" title="${escapeHtml(weekdayName(day))}">${escapeHtml(shortNames[day])}</button>`;
  }).join("");
}

function renderCountArea() {
  if (state.sameCounts) {
    el.countArea.innerHTML = `
      <div class="count-row">
        <span class="name">${escapeHtml(tr("globalCountLabel"))}</span>
        <input class="num-input" type="number" inputmode="numeric" min="1" max="12" step="1" value="${dayCount(1)}" data-global-count>
      </div>`;
    return;
  }
  if (!state.activeDays.length) {
    el.countArea.innerHTML = `<div class="empty-box">${escapeHtml(tr("invalidDays"))}</div>`;
    return;
  }
  el.countArea.innerHTML = state.activeDays.map(day => `
    <div class="count-row">
      <span class="name">${escapeHtml(weekdayName(day))}</span>
      <input class="num-input" type="number" inputmode="numeric" min="1" max="12" step="1" value="${dayCount(day)}" data-day-count="${day}">
    </div>`).join("");
}

function maxBreakAfterSlot() {
  return Math.max(1, maxDayCount());
}

function renderExtraBreaks() {
  if (!state.extraBreaks.length) {
    el.extraBreaks.innerHTML = `<p class="hint">${escapeHtml(tr("noExtraBreaks"))}</p>`;
    return;
  }
  const options = [];
  for (let i = 1; i <= maxBreakAfterSlot(); i++) options.push(i);
  el.extraBreaks.innerHTML = state.extraBreaks.map((item, index) => {
    const selected = clampInt(item.afterSlot, 1, maxBreakAfterSlot(), 3);
    return `
      <div class="extra-row" data-break-index="${index}">
        <div class="extra-fields">
          <label>
            <span>${escapeHtml(tr("afterLesson"))}</span>
            <select data-break-field="afterSlot">
              ${options.map(n => `<option value="${n}"${n === selected ? " selected" : ""}>#${n}</option>`).join("")}
            </select>
          </label>
          <label>
            <span>${escapeHtml(tr("extraMinutes"))}</span>
            <input type="number" inputmode="numeric" min="0" max="180" step="5" value="${clampInt(item.minutes, 0, 180, 20)}" data-break-field="minutes">
          </label>
        </div>
        <button class="icon-btn" type="button" data-remove-break="${index}" aria-label="${escapeHtml(tr("remove"))}">×</button>
      </div>`;
  }).join("");
}

function computeBell() {
  const count = Math.max(1, maxDayCount());
  const duration = clampInt(state.duration, 20, 180, 45);
  const baseBreak = clampInt(state.breakMin, 0, 120, 10);
  let cursor = toMinutes(state.startTime || "08:30");
  const slots = [];
  const breaks = [];

  for (let i = 1; i <= count; i++) {
    const end = cursor + duration;
    slots.push({ slot: i, start: toHHMM(cursor), end: toHHMM(end) });

    let extra = 0;
    for (const item of state.extraBreaks) {
      if (Number(item.afterSlot) === i) extra += clampInt(item.minutes, 0, 180, 0);
    }
    const gap = baseBreak + extra;

    if (i < count) {
      if (extra > 0 && gap > 0) {
        breaks.push({
          id: `brk_${i}`,
          afterSlot: i,
          start: toHHMM(end),
          end: toHHMM(end + gap),
          label: tr("longBreak")
        });
      }
      cursor = end + gap;
    }
  }

  return { slots, breaks, count, duration, baseBreak };
}

function renderBellPreview() {
  const bell = computeBell();
  const rows = [];

  for (let i = 0; i < bell.slots.length; i++) {
    const slot = bell.slots[i];
    rows.push(`
      <div class="preview-row">
        <span class="label"><span class="dot"></span>${escapeHtml(tr("lessonWord"))} ${slot.slot}</span>
        <span class="time">${slot.start} – ${slot.end}</span>
      </div>`);

    if (i < bell.slots.length - 1) {
      const next = bell.slots[i + 1];
      const gap = toMinutes(next.start) - toMinutes(slot.end);
      if (gap > 0) {
        const isLong = state.extraBreaks.some(item => Number(item.afterSlot) === slot.slot && Number(item.minutes) > 0);
        rows.push(`
          <div class="preview-row break${isLong ? " long" : ""}">
            <span class="label"><span class="dot"></span>${escapeHtml(isLong ? tr("longBreak") : tr("breakWord"))} · ${escapeHtml(tr("minShort", gap))}</span>
            <span class="time">${slot.end} – ${next.start}</span>
          </div>`);
      }
    }
  }

  el.bellPreview.innerHTML = rows.join("");
}

function renderSubjects() {
  if (!state.subjects.length) {
    el.subjectsList.innerHTML = `<div class="empty-box">${escapeHtml(tr("noSubjects"))}</div>`;
    return;
  }

  el.subjectsList.innerHTML = state.subjects.map(subject => `
    <div class="subject-card" data-subject-id="${escapeHtml(subject.id)}">
      <div class="subject-top">
        <input class="color-input" type="color" value="${safeColor(subject.color)}" data-subject-field="color" aria-label="${escapeHtml(tr("step3Title"))}">
        <input class="input" type="text" autocomplete="off" data-subject-field="name" value="${escapeHtml(subject.name)}" placeholder="${escapeHtml(tr("subjectNamePh"))}">
        <button class="icon-btn" type="button" data-remove-subject="${escapeHtml(subject.id)}" aria-label="${escapeHtml(tr("remove"))}">×</button>
      </div>
      <div class="subject-sub">
        <input class="input" type="text" autocomplete="off" data-subject-field="teacher" value="${escapeHtml(subject.teacher)}" placeholder="${escapeHtml(tr("teacherPh"))}">
        <input class="input" type="text" autocomplete="off" data-subject-field="room" value="${escapeHtml(subject.room)}" placeholder="${escapeHtml(tr("roomPh"))}">
      </div>
      <div class="subject-sub">
        <input class="input" type="url" autocomplete="url" data-subject-field="url" value="${escapeHtml(subject.url || "")}" placeholder="https://… (Zoom / Classroom)">
        <input class="input" type="text" autocomplete="off" data-subject-field="note" value="${escapeHtml(subject.note || "")}" placeholder="${escapeHtml(tr("notePh"))}">
      </div>
    </div>`).join("");
}

function renderWeekTabs() {
  if (state.sameWeeks) {
    el.weekTabs.classList.add("hidden");
    el.weekTabs.innerHTML = "";
    state.week = 1;
    return;
  }
  el.weekTabs.classList.remove("hidden");
  el.weekTabs.innerHTML = [1, 2].map(week => `
    <button type="button" data-week="${week}" class="${state.week === week ? "active" : ""}">${escapeHtml(week === 1 ? tr("week1") : tr("week2"))}</button>`).join("");
}

function renderTimetable() {
  ensureTimetables();
  renderWeekTabs();

  if (!state.activeDays.length) {
    el.timetable.innerHTML = `<div class="card"><div class="empty-box">${escapeHtml(tr("invalidDays"))}</div></div>`;
    return;
  }

  if (!state.subjects.length) {
    el.timetable.innerHTML = `
      <div class="card">
        <div class="empty-box">
          ${escapeHtml(tr("noSubjectsTimetable"))}<br><br>
          <button class="btn secondary" type="button" data-goto-subjects>${escapeHtml(tr("backToSubjects"))}</button>
        </div>
      </div>`;
    return;
  }

  const bell = computeBell();
  const active = DAY_ORDER.filter(day => state.activeDays.includes(day));

  el.timetable.innerHTML = active.map((day, dayIndex) => {
    const list = state.timetables[state.week][day] || [];
    const count = dayCount(day);
    const rows = [];

    for (let index = 0; index < count; index++) {
      const slot = bell.slots[index] || { start: "--:--", end: "--:--" };
      const subject = state.subjects.find(item => item.id === list[index]) || null;
      rows.push(`
        <button class="slot-row" type="button" data-slot-day="${day}" data-slot-index="${index}">
          <span class="slot-num">${index + 1}</span>
          <span class="slot-time">${slot.start}<br>${slot.end}</span>
          <span class="slot-subject${subject ? "" : " free"}">${subject
            ? `<i style="background:${safeColor(subject.color)}"></i>${escapeHtml(subject.name || tr("subjectNamePh"))}`
            : escapeHtml(tr("freeSlot"))}</span>
          <span class="slot-chevron">›</span>
        </button>`);
    }

    const actions = [];
    if (dayIndex > 0) {
      actions.push(`<button class="mini-btn" type="button" data-copy-day="${day}">↺ ${escapeHtml(tr("copyPrev"))}</button>`);
    }
    actions.push(`<button class="mini-btn" type="button" data-clear-day="${day}">${escapeHtml(tr("clearDay"))}</button>`);

    return `
      <div class="day-card">
        <div class="day-head">
          <div><span class="name">${escapeHtml(weekdayName(day))}</span><span class="count">${count}</span></div>
          <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end">${actions.join("")}</div>
        </div>
        ${rows.join("")}
      </div>`;
  }).join("");
}

let sheetReturnFocus = null;

function openSheet(day, index) {
  const bell = computeBell();
  const slot = bell.slots[index] || { start: "--:--", end: "--:--" };
  const list = state.timetables[state.week][day] || [];
  const current = list[index] || null;
  state.sheet = { week: state.week, day, index };

  el.sheetTitle.textContent = tr("slotLabel", weekdayName(day), index + 1, slot.start, slot.end);

  const subjectOptions = state.subjects.map(subject => {
    const selected = subject.id === current;
    return `
      <button class="sheet-option${selected ? " selected" : ""}" type="button" data-pick-subject="${escapeHtml(subject.id)}">
        <i style="background:${safeColor(subject.color)}"></i>
        <span>${escapeHtml(subject.name || tr("subjectNamePh"))}</span>
        ${subject.room ? `<span class="sub">${escapeHtml(subject.room)}</span>` : ""}
      </button>`;
  }).join("");

  el.sheetList.innerHTML = `
    ${subjectOptions}
    <button class="sheet-option free${current ? "" : " selected"}" type="button" data-pick-free="1">
      <i style="background:transparent; border:1.5px dashed currentColor"></i>
      <span>${escapeHtml(tr("freeSlot"))}</span>
    </button>`;

  el.sheetBackdrop.classList.remove("hidden");
  requestAnimationFrame(() => el.sheetBackdrop.classList.add("show"));
  el.sheetBackdrop.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  // Focus moves into the picker and comes back to the tapped cell when it closes.
  sheetReturnFocus = document.activeElement;
  const picked = el.sheetList.querySelector(".sheet-option.selected") || el.sheetList.querySelector("button");
  if (picked) picked.focus({ preventScroll: true });
  syncTelegramNav();
}

function closeSheet() {
  el.sheetBackdrop.classList.remove("show");
  el.sheetBackdrop.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  const sheet = state.sheet;
  state.sheet = null;
  syncTelegramNav();
  // A redrawn grid replaced the tapped cell: focus its new copy instead.
  let target = sheetReturnFocus && document.contains(sheetReturnFocus) ? sheetReturnFocus : null;
  if (!target && sheet) {
    target = el.timetable.querySelector(`[data-slot-day="${sheet.day}"][data-slot-index="${sheet.index}"]`);
  }
  if (target) target.focus({ preventScroll: true });
  sheetReturnFocus = null;
  window.setTimeout(() => {
    if (!el.sheetBackdrop.classList.contains("show")) el.sheetBackdrop.classList.add("hidden");
  }, 190);
}

function applySubjectToSlot(subjectId) {
  if (!state.sheet) return;
  const { week, day, index } = state.sheet;
  const list = state.timetables[week][day] || [];
  while (list.length <= index) list.push(null);
  list[index] = subjectId || null;
  state.timetables[week][day] = list;
  // Redraw first, so closing the picker can focus the updated cell.
  renderTimetable();
  closeSheet();
}

function copyPreviousDay(day) {
  const active = DAY_ORDER.filter(item => state.activeDays.includes(item));
  const index = active.indexOf(day);
  if (index <= 0) return;
  const previous = active[index - 1];
  const source = state.timetables[state.week][previous] || [];
  state.timetables[state.week][day] = source.slice(0, dayCount(day));
  ensureTimetables();
  renderTimetable();
}

function clearDay(day) {
  state.timetables[state.week][day] = new Array(dayCount(day)).fill(null);
  renderTimetable();
}

function addSubject() {
  // A draft or a saved timetable may hold ids above the counter.
  state.subjectSeq = Math.max(Number(state.subjectSeq) || 0, nextSubjectSeq(state.subjects)) + 1;
  const id = `subj_${state.subjectSeq}`;
  const color = PALETTE[state.colorCursor % PALETTE.length];
  state.colorCursor += 1;
  state.subjects.push({ id, name: "", teacher: "", room: "", url: "", note: "", color });
  renderSubjects();
  const input = el.subjectsList.querySelector(`[data-subject-id="${id}"] [data-subject-field="name"]`);
  if (input) input.focus();
}

function removeSubject(id) {
  state.subjects = state.subjects.filter(subject => subject.id !== id);
  for (const weekKey of [1, 2]) {
    for (let day = 0; day <= 6; day++) {
      const list = state.timetables[weekKey][day] || [];
      state.timetables[weekKey][day] = list.map(value => (value === id ? null : value));
    }
  }
  renderSubjects();
}

function alertUser(message, callback) {
  haptics.warning();
  showAlert(message, callback);
}

function syncBaseInputs() {
  state.group = el.groupInput.value.trim();
  state.defaultRoom = el.roomInput.value.trim();
}

function syncSubjectInputs() {
  el.subjectsList.querySelectorAll("[data-subject-id]").forEach(card => {
    const subject = state.subjects.find(item => item.id === card.dataset.subjectId);
    if (!subject) return;
    card.querySelectorAll("[data-subject-field]").forEach(field => {
      subject[field.dataset.subjectField] = field.value;
    });
  });
}

function validateStep(step) {
  if (step === 1) {
    syncBaseInputs();
    if (!state.group) {
      alertUser(tr("invalidGroup"));
      return false;
    }
    if (!state.activeDays.length) {
      alertUser(tr("invalidDays"));
      return false;
    }
    const invalid = state.activeDays.some(day => dayCount(day) < 1);
    if (invalid) {
      alertUser(tr("invalidCount"));
      return false;
    }
    const holidays = schoolYear.checkVacations(state.vacations);
    if (holidays.error) {
      renderVacations(holidays.index);
      alertUser(vacationProblem(holidays));
      return false;
    }
    return true;
  }

  if (step === 2) {
    state.startTime = el.startInput.value || "";
    state.duration = clampInt(el.durationInput.value, 20, 180, 45);
    state.breakMin = clampInt(el.breakInput.value, 0, 120, 10);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(state.startTime)) {
      alertUser(tr("invalidTime"));
      return false;
    }
    if (state.duration < 20 || state.duration > 180 || state.breakMin < 0 || state.breakMin > 120) {
      alertUser(tr("invalidNumbers"));
      return false;
    }
    return true;
  }

  if (step === 3) {
    syncSubjectInputs();
    if (!state.subjects.length) {
      alertUser(tr("needSubject"));
      return false;
    }
    if (state.subjects.some(subject => !subject.name.trim())) {
      alertUser(tr("needSubjectName"));
      return false;
    }
    return true;
  }

  return true;
}

function validateAll() {
  for (let step = 1; step <= 3; step++) {
    if (!validateStep(step)) {
      goTo(step);
      return false;
    }
  }
  // The server refuses a timetable without lessons: say so before sending.
  const weeks = state.sameWeeks ? [1] : [1, 2];
  const hasLesson = weeks.some(week => state.activeDays.some(day =>
    (state.timetables[week] && state.timetables[week][day] || []).slice(0, dayCount(day)).some(Boolean)));
  if (!hasLesson) {
    goTo(4);
    alertUser(tr("invalidTimetable"));
    return false;
  }
  return true;
}

function buildConfig() {
  syncBaseInputs();
  syncSubjectInputs();
  const gpaInput = el.styleCustomizer.querySelector("[data-gpa-target]");
  const attendanceInput = el.styleCustomizer.querySelector("[data-attendance-limit]");
  const gradesInput = el.styleCustomizer.querySelector("[data-grade-list]");
  const nameInput = el.styleCustomizer.querySelector("[data-profile-name]");
  const birthdayInput = el.styleCustomizer.querySelector("[data-birthday]");
  const celebrationMessageInput = el.styleCustomizer.querySelector("[data-celebration-message]");
  const lockCustomTextInput = el.styleCustomizer.querySelector("[data-lock-custom-text]");
  if (gpaInput) state.gpaTarget = Number(gpaInput.value) || 0;
  if (attendanceInput) state.attendanceLimit = Number(attendanceInput.value) || 0;
  if (gradesInput) state.gradeEntries = gradesInput.value;
  if (nameInput) state.name = nameInput.value.replace(/\s+/g, " ").trim().slice(0, 80);
  if (birthdayInput) state.birthday = normalizeBirthday(birthdayInput.value);
  if (celebrationMessageInput) state.celebration.message = celebrationMessageInput.value.trim().slice(0, 120);
  if (lockCustomTextInput) state.lockCustomText = lockCustomTextInput.value.trim().slice(0, 120);
  ensureTimetables();
  const bell = computeBell();

  const subjects = state.subjects.map(subject => ({
    id: subject.id,
    name: subject.name.trim(),
    teacher: (subject.teacher || "").trim(),
    color: safeColor(subject.color),
    room: (subject.room || "").trim(),
    url: (subject.url || "").trim(),
    note: (subject.note || "").trim()
  }));
  const validIds = new Set(subjects.map(subject => subject.id));

  const weekObject = weekKey => {
    const result = {};
    for (let day = 0; day <= 6; day++) {
      if (!state.activeDays.includes(day)) {
        result[String(day)] = [];
        continue;
      }
      const list = state.timetables[weekKey][day] || [];
      const cells = [];
      for (let index = 0; index < dayCount(day); index++) {
        const id = list[index];
        cells.push(validIds.has(id) ? id : null);
      }
      result[String(day)] = cells;
    }
    return result;
  };

  return {
    schemaVersion: 3,
    isConfigured: true,
    profile: {
      institution: "",
      course: "",
      group: state.group,
      name: state.name,
      birthday: state.birthday,
      defaultRoom: state.defaultRoom
    },
    schedule: {
      activeDays: [...state.activeDays].sort((a, b) => a - b),
      slots: bell.slots,
      breaks: bell.breaks,
      subjects,
      timetable: weekObject(1),
      timetableB: state.sameWeeks ? {} : weekObject(2),
      alternatingWeeks: !state.sameWeeks,
      ...(state.sameWeeks ? {} : { weekAnchor: schoolYear.anchorFor(todayISO(), currentWeekNumber()) }),
      vacations: schoolYear.vacationsFromConfig(state.vacations),
      overrides: {}
    },
    tasks: [],
    exams: [],
    attendance: {},
    grades: parseGradeList(state.gradeEntries, state.gradeScale),
    settings: {
      language: state.lang,
      theme: state.theme,
      // Tweaks go with a catalog style only; a classic style keeps its own look.
      ...(isCatalogTheme(state.theme) ? { styleTweaks: sanitizeTweaks(state.styleTweaks) } : {}),
      accent: state.accent,
      bgStyle: state.bgStyle,
      cardRadius: state.cardRadius,
      gradeScale: state.gradeScale,
      gpaTarget: clampInt(state.gpaTarget * 10, 0, state.gradeScale * 10, 0) / 10,
      attendanceLimit: clampInt(state.attendanceLimit, 0, 100, 3),
      layout: {
        ...state.layout,
        leftBlocks: [...state.layout.leftBlocks],
        rightBlocks: [...state.layout.rightBlocks],
        statTiles: [...state.layout.statTiles]
      },
      celebration: {
        enabled: state.celebration.enabled,
        showAge: state.celebration.showAge,
        message: state.celebration.message
      },
      lockScreen: {
        blocks: [...state.lockBlocks],
        customText: state.lockCustomText
      }
    }
  };
}

// fetch() that aborts after `timeoutMs`, so a stalled network never leaves the
// wizard stuck in the "submitting" state. An abort rejects like a network
// failure, which the callers already handle.
function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  return fetch(url, { ...options, signal: timeoutSignal(timeoutMs) });
}

// An Android delivery uploads a multi-megabyte APK after a cold start of the
// server; 20 s cut it off while the files were still on their way.
const GENERATE_TIMEOUT_MS = 90000;

async function trackMiniAppSession() {
  const tgUser = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
  if (!tgUser || !tg || !tg.initData) return false;
  try {
    const response = await fetchWithTimeout("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: tgUser.id,
        initData: tg.initData,
        platform: state.platform,
        lang: state.lang
      })
    });
    return response.ok;
  } catch (error) {
    console.error("Could not register Mini App session", error);
    return false;
  }
}

/**
 * "Apply style": saves only the look on the server (user_widget_style). Nothing is
 * generated or sent, the timetable on the phone stays; a linked widget fetches it.
 */
async function applyStyleOnly() {
  const user = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
  if (state.applyingStyle || !user || !tg.initData) return;
  state.applyingStyle = true;
  haptics.tap();
  try {
    const style = {
      theme: state.theme,
      tweaks: isCatalogTheme(state.theme) ? sanitizeTweaks(state.styleTweaks) : DEFAULT_TWEAKS
    };
    const response = await fetchWithTimeout("/api/widget-style", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: user.id, initData: tg.initData, style })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "server_error");
    haptics.success();
    alertUser(tr("applyStyleDone"));
  } catch (_error) {
    haptics.error();
    alertUser(tr("applyStyleFailed"));
  } finally {
    state.applyingStyle = false;
  }
}

async function generateWidget() {
  if (state.submitting) return;
  if (!validateAll()) return;

  const tgUser = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
  const userId = tgUser ? tgUser.id : null;
  if (!userId) {
    alertUser(tr("notInTelegram"));
    return;
  }

  haptics.tap();
  state.submitting = true;
  updateNav();

  try {
    const response = await fetchWithTimeout("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId,
        lang: state.lang,
        platform: state.platform,
        initData: tg && tg.initData ? tg.initData : "",
        config: buildConfig()
      })
    }, GENERATE_TIMEOUT_MS);

    const data = await response.json().catch(() => ({}));
    if (response.status === 409) {
      haptics.warning();
      alertUser(tr("generateBusy"));
      return;
    }
    if (!response.ok || !data.ok) {
      throw new Error(response.status === 401 ? "initData" : data.error || "server_error");
    }

    if (data.delivered) {
      haptics.success();
      markDraftCreated();
      alertUser(state.platform === "android" && !data.apkDelivered
        ? tr("apkUnavailable")
        : tr("success", state.group || "Student Planner"), closeMiniApp);
    } else {
      haptics.warning();
      alertUser(tr("notDelivered"));
    }
  } catch (error) {
    haptics.error();
    alertUser(error instanceof TypeError || (error && error.name === "TimeoutError")
      ? tr("errorNetwork")
      : error && error.message === "initData"
        ? tr("notInTelegram")
        : tr("errorGeneric"));
  } finally {
    state.submitting = false;
    updateNav();
  }
}



async function sharePreset() {
  const input = el.styleCustomizer.querySelector("[data-preset-code]");
  const code = encodePreset(buildConfig());
  if (input) input.value = code;
  try {
    await navigator.clipboard.writeText(code);
  } catch (error) {
    if (input) { input.focus(); input.select(); }
  }
  alertUser(tr("presetCopied"));
}

function presetSchedule(config) {
  const schedule = config && config.schedule;
  if (!schedule || !Array.isArray(schedule.slots) || !schedule.slots.length) throw new Error("Invalid preset");
  return schedule;
}

// Steps 1–4 with the name and birthday: the timetable itself, without its look.
function applyTimetablePart(config) {
  const schedule = presetSchedule(config);
  state.group = String(config.profile && config.profile.group || "");
  state.name = String(config.profile && config.profile.name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  state.birthday = normalizeBirthday(config.profile && config.profile.birthday);
  state.defaultRoom = String(config.profile && config.profile.defaultRoom || "");
  state.activeDays = Array.isArray(schedule.activeDays) ? schedule.activeDays.map(Number) : [1, 2, 3, 4, 5];
  state.sameCounts = true;
  state.globalCount = Math.max(1, schedule.slots.length);
  state.dayCounts = Object.fromEntries(DAY_ORDER.map(day => [day, state.globalCount]));
  state.sameWeeks = !schedule.alternatingWeeks;
  state.vacations = schoolYear.vacationsFromConfig(schedule.vacations);
  state.currentWeek = schedule.alternatingWeeks ? schoolYear.weekNumberOn(schedule.weekAnchor || "", todayISO()) : 0;
  state.startTime = schedule.slots[0].start || "08:30";
  state.duration = Math.max(20, toMinutes(schedule.slots[0].end) - toMinutes(schedule.slots[0].start));
  const firstGap = schedule.slots[1] ? toMinutes(schedule.slots[1].start) - toMinutes(schedule.slots[0].end) : 10;
  state.breakMin = Math.max(0, firstGap);
  state.extraBreaks = (schedule.breaks || []).filter(item => item.afterSlot && item.afterSlot < schedule.slots.length)
    .map(item => ({ afterSlot: item.afterSlot, minutes: Math.max(0, toMinutes(item.end) - toMinutes(item.start) - state.breakMin) }))
    .filter(item => item.minutes > 0);
  state.subjects = (schedule.subjects || []).map((subject, index) => ({
    id: String(subject.id || `subj_${index + 1}`), name: String(subject.name || ""),
    teacher: String(subject.teacher || ""), room: String(subject.room || ""),
    note: String(subject.note || ""), url: String(subject.url || ""),
    color: safeColor(subject.color)
  }));
  // Ids may have gaps (subj_1, subj_3): the next one must not repeat an existing id.
  state.subjectSeq = nextSubjectSeq(state.subjects);
  state.colorCursor = state.subjects.length;
  state.timetables[1] = schedule.timetable || {};
  state.timetables[2] = schedule.timetableB || {};
}

// A classic style, a catalog style, or (while the catalog is still loading) an id
// that looks like one: checked again once the catalog has loaded.
function knownTheme(id) {
  if (THEMES.some(theme => theme.id === id)) return true;
  if (catalogReady()) return isCatalogTheme(id);
  return typeof id === "string" && /^[a-z0-9_]{2,40}$/.test(id);
}

// Step 5: how the widget looks.
function applyDesignPart(config) {
  const settings = config.settings || {};
  state.theme = knownTheme(settings.theme) ? settings.theme : "aurora";
  state.styleTweaks = sanitizeTweaks(settings.styleTweaks || DEFAULT_TWEAKS);
  if (isCatalogTheme(state.theme)) state.themeTab = isCarTheme(state.theme) ? "auto" : "new";
  state.accent = Object.prototype.hasOwnProperty.call(ACCENT_COLORS, settings.accent) ? settings.accent : "blue";
  state.bgStyle = settings.bgStyle === "clean" ? "clean" : "glow";
  state.cardRadius = ["sharp", "rounded", "pill"].includes(settings.cardRadius) ? settings.cardRadius : "rounded";
  state.gradeScale = GRADE_SCALES.includes(Number(settings.gradeScale)) ? Number(settings.gradeScale) : 10;
  state.gpaTarget = Number(settings.gpaTarget) || 0;
  state.attendanceLimit = Number.isInteger(settings.attendanceLimit) ? settings.attendanceLimit : 3;
  if (settings.layout) state.layout = { ...state.layout, ...settings.layout };
  state.layout.lessonsPerDay = [-1, 0, 1, 2].includes(Number(state.layout.lessonsPerDay)) ? Number(state.layout.lessonsPerDay) : -1;
  state.layout.widgetSize = ["auto", "2x2", "4x2", "4x4", "4x6"].includes(state.layout.widgetSize) ? state.layout.widgetSize : "auto";
  state.layout.maxBlocksPerColumn = [1, 2, 3, 4].includes(Number(state.layout.maxBlocksPerColumn))
    ? Number(state.layout.maxBlocksPerColumn)
    : 3;
  const celebration = settings.celebration && typeof settings.celebration === "object" ? settings.celebration : {};
  state.celebration = {
    enabled: celebration.enabled !== false,
    showAge: celebration.showAge !== false,
    message: String(celebration.message || "").slice(0, 120)
  };
  const lockScreen = settings.lockScreen && typeof settings.lockScreen === "object" ? settings.lockScreen : {};
  state.lockBlocks = Array.isArray(lockScreen.blocks)
    ? [...new Set(lockScreen.blocks.filter(id => LOCK_BLOCK_IDS.includes(id)))]
    : [...LOCK_BLOCK_DEFAULTS];
  state.lockCustomText = String(lockScreen.customText || "").slice(0, 120);
  state.blockColumns = {};
  for (const id of BLOCK_IDS) state.blockColumns[id] = state.layout.leftBlocks.includes(id) ? "left" : "right";
}

function applyPreset(config, { silent = false } = {}) {
  applyTimetablePart(config);
  applyDesignPart(config);
  refreshWizardUi();
  if (!silent) alertUser(tr("presetImported"));
}

function importPreset() {
  const input = el.styleCustomizer.querySelector("[data-preset-code]");
  try { applyPreset(decodePreset(input && input.value)); }
  catch (error) { alertUser(tr("presetInvalid")); }
}

function adminUser() {
  const user = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
  return user && tg && tg.initData ? user : null;
}

// The server answers 404 to non-admins, so the dev panel stays hidden for them.
async function loadAdminTools() {
  const user = adminUser();
  if (!user) return false;
  try {
    const response = await fetchWithTimeout(`/api/admin/stats?userId=${encodeURIComponent(user.id)}`, {
      headers: { "x-telegram-init-data": tg.initData }
    });
    if (!response.ok) return false;
    const data = await response.json();
    if (data.ok && Number.isFinite(data.total)) {
      devTools.enable({ total: data.total, activeToday: data.activeToday });
      // The bot's "Test in the builder" button opens the panel on its tests, once.
      if (params.get("dev") === "tests") {
        params.delete("dev");
        devTools.open("bot");
      }
      return true;
    }
  } catch (error) {
    console.error("Could not load admin test tools", error);
  }
  return false;
}

async function fetchAdminDiag() {
  const user = adminUser();
  if (!user) return null;
  try {
    const response = await fetchWithTimeout(`/api/admin/diag?userId=${encodeURIComponent(user.id)}`, {
      headers: { "x-telegram-init-data": tg.initData }
    }, 10000);
    const data = await response.json().catch(() => ({}));
    return response.ok && data.ok ? data : null;
  } catch (error) {
    console.error("Could not load server diagnostics", error);
    return null;
  }
}

// Sends the wizard's timetable and design as a test widget to the admin's
// chat, for each phone asked for. Returns the server's result per phone.
async function sendAdminTest(stateName, platforms) {
  const user = adminUser();
  if (!user) throw new Error("initData");
  const config = adminTestConfig();
  const response = await fetchWithTimeout("/api/admin/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: user.id,
      initData: tg.initData,
      state: stateName,
      platform: state.platform,
      platforms,
      lang: state.lang,
      // Without a timetable the server sends its sample one.
      ...(config ? { config } : {})
    })
  }, 90000);
  const data = await response.json().catch(() => ({}));
  if (Array.isArray(data.results)) return data.results;
  throw new Error(data.error || "Test delivery failed");
}

// Mock data (dev panel): the pre-mock wizard state is kept so it can be restored.
const MOCK_KEYS = [
  "group", "defaultRoom", "name", "activeDays", "sameCounts", "globalCount", "dayCounts",
  "sameWeeks", "week", "startTime", "duration", "breakMin", "extraBreaks",
  "subjects", "subjectSeq", "colorCursor", "timetables", "vacations", "currentWeek"
];
let mockSnapshot = null;

function refreshWizardUi() {
  el.groupInput.value = state.group;
  el.roomInput.value = state.defaultRoom;
  el.startInput.value = state.startTime;
  el.durationInput.value = state.duration;
  el.breakInput.value = state.breakMin;
  el.sameCounts.checked = state.sameCounts;
  el.sameWeeks.checked = state.sameWeeks;
  ensureTimetables();
  applyTranslations();
  renderCurrentStep();
  updateProgress();
  updateNav();
}

function applyMockData() {
  if (!mockSnapshot) {
    mockSnapshot = JSON.parse(JSON.stringify(Object.fromEntries(MOCK_KEYS.map(key => [key, state[key]]))));
  }
  Object.assign(state, window.SPDevTools.buildMockState(PALETTE));
  refreshWizardUi();
}

function clearMockData() {
  if (!mockSnapshot) return;
  Object.assign(state, mockSnapshot);
  mockSnapshot = null;
  refreshWizardUi();
}

// -----------------------------------------------------------------------
// Events
// -----------------------------------------------------------------------

el.langSwitch.addEventListener("click", event => {
  const button = event.target.closest("[data-lang]");
  if (!button) return;
  haptics.select();
  state.lang = button.dataset.lang;
  params.set("lang", state.lang);
  try {
    window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
  } catch (error) {}
  applyTranslations();
  appearance.refreshLabels();
  devTools.refreshLabels();
  renderDraftBanner();
  renderCurrentStep();
  updateProgress();
  updateNav();
});

el.stepPills.addEventListener("click", event => {
  const pill = event.target.closest("[data-jump-step]");
  if (pill && !state.submitting) goTo(Number(pill.dataset.jumpStep));
});

el.platformPicker.addEventListener("click", event => {
  const button = event.target.closest("[data-platform]");
  if (!button) return;
  haptics.select();
  state.platform = button.dataset.platform === "android" ? "android" : "ios";
  updateProgress();
  trackMiniAppSession();
});

el.styleCustomizer.addEventListener("click", event => {
  const themeButton = event.target.closest("[data-theme]");
  const accentButton = event.target.closest("[data-accent]");
  const bgButton = event.target.closest("[data-bg-style]");
  const radiusButton = event.target.closest("[data-radius]");
  const heroButton = event.target.closest("[data-hero-mode]");
  const lessonsButton = event.target.closest("[data-lessons]");
  const widgetSizeButton = event.target.closest("[data-widget-size]");
  const moveButton = event.target.closest("[data-block-move]");
  const lockMoveButton = event.target.closest("[data-lock-move]");
  const shareButton = event.target.closest("[data-share-preset]");
  const importButton = event.target.closest("[data-import-preset]");
  const tabButton = event.target.closest("[data-theme-tab]");
  const tweakButton = event.target.closest("[data-tweak]");
  const familyButton = event.target.closest("[data-preview-family]");
  const carButton = event.target.closest("[data-car]");
  const applyButton = event.target.closest("[data-apply-style]");
  if (applyButton) {
    applyStyleOnly();
    return;
  }
  if (themeButton) state.theme = themeButton.dataset.theme;
  else if (carButton && autoThemeId()) {
    state.theme = autoThemeId();
    state.styleTweaks = sanitizeTweaks({ ...state.styleTweaks, bgPreset: carButton.dataset.car });
  }
  else if (tabButton) state.themeTab = THEME_TABS.includes(tabButton.dataset.themeTab) ? tabButton.dataset.themeTab : "new";
  else if (tweakButton) {
    state.styleTweaks = sanitizeTweaks({ ...state.styleTweaks, [tweakButton.dataset.tweak]: tweakButton.dataset.value });
  } else if (familyButton) {
    state.previewFamily = ["small", "medium", "large"].includes(familyButton.dataset.previewFamily) ? familyButton.dataset.previewFamily : "medium";
  }
  else if (accentButton) state.accent = accentButton.dataset.accent;
  else if (bgButton) state.bgStyle = bgButton.dataset.bgStyle;
  else if (radiusButton) state.cardRadius = radiusButton.dataset.radius;
  else if (heroButton) state.layout.heroMode = heroButton.dataset.heroMode;
  else if (lessonsButton) state.layout.lessonsPerDay = Number(lessonsButton.dataset.lessons);
  else if (widgetSizeButton) state.layout.widgetSize = widgetSizeButton.dataset.widgetSize;
  else if (shareButton) {
    sharePreset();
    return;
  } else if (importButton) {
    importPreset();
    return;
  }
  else if (moveButton) {
    const id = moveButton.dataset.blockId;
    const column = state.blockColumns[id] || "left";
    const list = column === "left" ? state.layout.leftBlocks : state.layout.rightBlocks;
    const index = list.indexOf(id);
    const nextIndex = index + (moveButton.dataset.blockMove === "up" ? -1 : 1);
    if (index >= 0 && nextIndex >= 0 && nextIndex < list.length) {
      [list[index], list[nextIndex]] = [list[nextIndex], list[index]];
    }
  } else if (lockMoveButton) {
    const index = state.lockBlocks.indexOf(lockMoveButton.dataset.lockId);
    const nextIndex = index + (lockMoveButton.dataset.lockMove === "up" ? -1 : 1);
    if (index >= 0 && nextIndex >= 0 && nextIndex < state.lockBlocks.length) {
      [state.lockBlocks[index], state.lockBlocks[nextIndex]] = [state.lockBlocks[nextIndex], state.lockBlocks[index]];
    }
  } else {
    return;
  }
  haptics.tap();
  renderStyleCustomizer();
});

el.styleCustomizer.addEventListener("change", event => {
  const tweakToggle = event.target.closest("[data-tweak-toggle]");
  if (tweakToggle) {
    state.styleTweaks = sanitizeTweaks({ ...state.styleTweaks, [tweakToggle.dataset.tweakToggle]: tweakToggle.checked });
    haptics.tap();
    renderStyleCustomizer();
    return;
  }
  const toggle = event.target.closest("[data-layout-toggle]");
  const blockToggle = event.target.closest("[data-block-toggle]");
  const columnSelect = event.target.closest("[data-block-column]");
  const statTileSelect = event.target.closest("[data-stat-tile]");
  const maxBlocksSelect = event.target.closest("[data-max-blocks]");
  const gradeScaleSelect = event.target.closest("[data-grade-scale]");
  const gpaInput = event.target.closest("[data-gpa-target]");
  const attendanceInput = event.target.closest("[data-attendance-limit]");
  const gradesInput = event.target.closest("[data-grade-list]");
  const nameInput = event.target.closest("[data-profile-name]");
  const birthdayInput = event.target.closest("[data-birthday]");
  const celebrationToggle = event.target.closest("[data-celebration-toggle]");
  const celebrationAge = event.target.closest("[data-celebration-age]");
  const celebrationMessage = event.target.closest("[data-celebration-message]");
  const lockToggle = event.target.closest("[data-lock-toggle]");
  const lockCustomText = event.target.closest("[data-lock-custom-text]");
  if (toggle) {
    state.layout[toggle.dataset.layoutToggle] = toggle.checked;
  } else if (blockToggle) {
    const id = blockToggle.dataset.blockToggle;
    const column = state.blockColumns[id] || "left";
    state.layout.leftBlocks = state.layout.leftBlocks.filter(item => item !== id);
    state.layout.rightBlocks = state.layout.rightBlocks.filter(item => item !== id);
    if (blockToggle.checked) {
      (column === "left" ? state.layout.leftBlocks : state.layout.rightBlocks).push(id);
    }
  } else if (columnSelect) {
    const id = columnSelect.dataset.blockColumn;
    const column = columnSelect.value === "right" ? "right" : "left";
    const enabled = state.layout.leftBlocks.includes(id) || state.layout.rightBlocks.includes(id);
    state.layout.leftBlocks = state.layout.leftBlocks.filter(item => item !== id);
    state.layout.rightBlocks = state.layout.rightBlocks.filter(item => item !== id);
    state.blockColumns[id] = column;
    if (enabled) (column === "left" ? state.layout.leftBlocks : state.layout.rightBlocks).push(id);
  } else if (statTileSelect) {
    const index = Number(statTileSelect.dataset.statTile);
    state.layout.statTiles[index] = statTileSelect.value;
    state.layout.statTiles = [...new Set(state.layout.statTiles)];
    while (state.layout.statTiles.length < 3) {
      const next = ["tasks", "exams", "load", "streak", "lessons_left", "gpa", "attendance"]
        .find(id => !state.layout.statTiles.includes(id));
      if (!next) break;
      state.layout.statTiles.push(next);
    }
  } else if (gradeScaleSelect) {
    state.gradeScale = GRADE_SCALES.includes(Number(gradeScaleSelect.value)) ? Number(gradeScaleSelect.value) : 10;
    // A target from the old scale would be out of range on a smaller one.
    state.gpaTarget = Math.min(state.gpaTarget, state.gradeScale);
  } else if (gpaInput) {
    state.gpaTarget = Number(gpaInput.value) || 0;
  } else if (attendanceInput) {
    state.attendanceLimit = Number(attendanceInput.value) || 0;
  } else if (gradesInput) {
    state.gradeEntries = gradesInput.value;
  } else if (maxBlocksSelect) {
    state.layout.maxBlocksPerColumn = [1, 2, 3, 4].includes(Number(maxBlocksSelect.value))
      ? Number(maxBlocksSelect.value)
      : 3;
  } else if (nameInput) {
    state.name = nameInput.value.replace(/\s+/g, " ").trim().slice(0, 80);
  } else if (birthdayInput) {
    state.birthday = normalizeBirthday(birthdayInput.value);
  } else if (celebrationToggle) {
    state.celebration.enabled = celebrationToggle.checked;
  } else if (celebrationAge) {
    state.celebration.showAge = celebrationAge.checked;
  } else if (celebrationMessage) {
    state.celebration.message = celebrationMessage.value.trim().slice(0, 120);
  } else if (lockToggle) {
    const id = lockToggle.dataset.lockToggle;
    const index = state.lockBlocks.indexOf(id);
    if (lockToggle.checked && index === -1) state.lockBlocks.push(id);
    if (!lockToggle.checked && index !== -1) state.lockBlocks.splice(index, 1);
  } else if (lockCustomText) {
    state.lockCustomText = lockCustomText.value.trim().slice(0, 120);
  } else {
    return;
  }
  // Text fields change on blur, often because another field was tapped: a full
  // redraw would remove that field and close the keyboard.
  const typed = event.target.matches("input[type=text], input[type=number], input:not([type]), textarea");
  renderStyleCustomizer({ previewOnly: typed });
});

el.groupInput.addEventListener("input", () => {
  state.group = el.groupInput.value;
});

el.roomInput.addEventListener("input", () => {
  state.defaultRoom = el.roomInput.value;
});

el.dayChips.addEventListener("click", event => {
  const chip = event.target.closest("[data-day]");
  if (!chip) return;
  const day = Number(chip.dataset.day);
  if (state.activeDays.includes(day)) {
    state.activeDays = state.activeDays.filter(item => item !== day);
  } else {
    state.activeDays.push(day);
  }
  ensureTimetables();
  renderDayChips();
  renderCountArea();
  renderBellPreview();
});

el.sameCounts.addEventListener("change", () => {
  state.sameCounts = el.sameCounts.checked;
  ensureTimetables();
  renderCountArea();
  renderBellPreview();
});

el.countArea.addEventListener("input", event => {
  // An emptied field is someone typing a new number, not a request for 1 lesson.
  if (String(event.target.value || "").trim() === "") return;
  if (event.target.matches("[data-global-count]")) {
    state.globalCount = clampInt(event.target.value, 1, 12, 6);
  } else if (event.target.matches("[data-day-count]")) {
    const day = Number(event.target.dataset.dayCount);
    state.dayCounts[day] = clampInt(event.target.value, 1, 12, 6);
  } else {
    return;
  }
  ensureTimetables();
  renderBellPreview();
});

el.sameWeeks.addEventListener("change", () => {
  state.sameWeeks = el.sameWeeks.checked;
  if (!state.sameWeeks) {
    const hasB = Object.values(state.timetables[2] || {}).some(list => Array.isArray(list) && list.some(Boolean));
    if (!hasB) {
      const copy = {};
      for (let day = 0; day <= 6; day++) {
        copy[day] = (state.timetables[1][day] || []).slice();
      }
      state.timetables[2] = copy;
    }
  } else {
    state.week = 1;
  }
  ensureTimetables();
  updateWeekModeHint();
  renderCurrentWeek();
  if (state.step === 4) {
    renderWeekTabs();
    renderTimetable();
  }
});

el.currentWeekPicker.addEventListener("click", event => {
  const button = event.target.closest("[data-current-week]");
  if (!button) return;
  haptics.select();
  state.currentWeek = Number(button.dataset.currentWeek) === 2 ? 2 : 1;
  renderCurrentWeek();
});

el.addVacationBtn.addEventListener("click", () => {
  if (state.vacations.length >= schoolYear.MAX_VACATIONS) return;
  haptics.tap();
  state.vacations.push({ from: "", to: "", name: "" });
  renderVacations();
  const rows = el.vacationList.querySelectorAll("[data-vacation-index]");
  const first = rows[rows.length - 1] && rows[rows.length - 1].querySelector('[data-vacation-field="from"]');
  if (first) first.focus();
});

function onVacationInput(event) {
  const field = event.target.dataset && event.target.dataset.vacationField;
  const row = event.target.closest("[data-vacation-index]");
  const item = row && state.vacations[Number(row.dataset.vacationIndex)];
  if (!field || !item) return;
  item[field] = event.target.value;
  row.classList.remove("invalid");
  if (field !== "from") return;
  // The last day cannot come before the first one: ask for it again instead.
  const toInput = row.querySelector('[data-vacation-field="to"]');
  if (!toInput) return;
  toInput.min = item.from || "2000-01-01";
  if (item.from && item.to && item.to < item.from) {
    item.to = "";
    toInput.value = "";
  }
}

el.vacationList.addEventListener("input", onVacationInput);
el.vacationList.addEventListener("change", onVacationInput);

el.vacationList.addEventListener("click", event => {
  const button = event.target.closest("[data-remove-vacation]");
  if (!button) return;
  haptics.tap();
  state.vacations.splice(Number(button.dataset.removeVacation), 1);
  renderVacations();
});

el.startInput.addEventListener("input", () => {
  state.startTime = el.startInput.value || "08:30";
  renderBellPreview();
});

el.durationInput.addEventListener("input", () => {
  state.duration = clampInt(el.durationInput.value, 20, 180, 45);
  renderBellPreview();
});

el.breakInput.addEventListener("input", () => {
  state.breakMin = clampInt(el.breakInput.value, 0, 120, 10);
  renderBellPreview();
});

el.addBreakBtn.addEventListener("click", () => {
  state.extraBreaks.push({ afterSlot: Math.min(3, maxBreakAfterSlot()), minutes: 20 });
  renderExtraBreaks();
  renderBellPreview();
});

el.extraBreaks.addEventListener("input", event => {
  const field = event.target.closest("[data-break-field]");
  const row = event.target.closest("[data-break-index]");
  if (!field || !row) return;
  const index = Number(row.dataset.breakIndex);
  const item = state.extraBreaks[index];
  if (!item) return;
  if (field.dataset.breakField === "afterSlot") {
    item.afterSlot = clampInt(field.value, 1, maxBreakAfterSlot(), 3);
  } else if (field.dataset.breakField === "minutes") {
    item.minutes = clampInt(field.value, 0, 180, 0);
  }
  renderBellPreview();
});

el.extraBreaks.addEventListener("click", event => {
  const button = event.target.closest("[data-remove-break]");
  if (!button) return;
  state.extraBreaks.splice(Number(button.dataset.removeBreak), 1);
  renderExtraBreaks();
  renderBellPreview();
});

el.addSubjectBtn.addEventListener("click", addSubject);

el.subjectsList.addEventListener("input", event => {
  const field = event.target.closest("[data-subject-field]");
  const card = event.target.closest("[data-subject-id]");
  if (!field || !card) return;
  const subject = state.subjects.find(item => item.id === card.dataset.subjectId);
  if (!subject) return;
  subject[field.dataset.subjectField] = field.value;
});

el.subjectsList.addEventListener("click", event => {
  const button = event.target.closest("[data-remove-subject]");
  if (!button) return;
  removeSubject(button.dataset.removeSubject);
});

el.weekTabs.addEventListener("click", event => {
  const button = event.target.closest("[data-week]");
  if (!button) return;
  state.week = Number(button.dataset.week) === 2 ? 2 : 1;
  renderWeekTabs();
  renderTimetable();
});

el.timetable.addEventListener("click", event => {
  const gotoButton = event.target.closest("[data-goto-subjects]");
  if (gotoButton) {
    goTo(3);
    return;
  }

  const slotButton = event.target.closest("[data-slot-day]");
  if (slotButton) {
    openSheet(Number(slotButton.dataset.slotDay), Number(slotButton.dataset.slotIndex));
    return;
  }

  const copyButton = event.target.closest("[data-copy-day]");
  if (copyButton) {
    copyPreviousDay(Number(copyButton.dataset.copyDay));
    return;
  }

  const clearButton = event.target.closest("[data-clear-day]");
  if (clearButton) {
    clearDay(Number(clearButton.dataset.clearDay));
  }
});

el.sheetList.addEventListener("click", event => {
  const freeButton = event.target.closest("[data-pick-free]");
  if (freeButton) {
    applySubjectToSlot(null);
    return;
  }
  const subjectButton = event.target.closest("[data-pick-subject]");
  if (subjectButton) {
    applySubjectToSlot(subjectButton.dataset.pickSubject);
  }
});

el.sheetCancel.addEventListener("click", closeSheet);

el.sheetBackdrop.addEventListener("click", event => {
  if (event.target === el.sheetBackdrop) closeSheet();
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && state.sheet) closeSheet();
});

el.backBtn.addEventListener("click", () => {
  if (state.step > 1) {
    haptics.tap();
    goTo(state.step - 1);
  }
});

el.nextBtn.addEventListener("click", advance);

// -----------------------------------------------------------------------
// Draft: the unfinished timetable is kept on this device and in the
// person's Telegram cloud, so it can be continued later or on another phone.
// -----------------------------------------------------------------------

function deviceStorage() {
  try {
    return window.localStorage;
  } catch (error) {
    return { getItem: () => null, setItem() {}, removeItem() {} };
  }
}

function telegramCloud() {
  try {
    if (tg && tg.initData && tg.CloudStorage && typeof tg.isVersionAtLeast === "function" && tg.isVersionAtLeast("6.9")) {
      return tg.CloudStorage;
    }
  } catch (error) {
    // An old Telegram app: the device copy is enough.
  }
  return null;
}

const draftStore = createDraftStore({ storage: deviceStorage(), cloud: telegramCloud() });
// Nothing is saved until the stored draft is loaded and, if there is one, the
// person chose what to do with it: typing first must not replace it.
let draftPaused = true;
let draftCreatedAt = 0;
let draftTimer = null;
let lastDraftKey = "";
let offeredDraft = null;

// The admin's own timetable for test widgets: kept like the draft (on this
// device and in their Telegram cloud) under other keys and with no expiry.
// It leaves the device only inside their own test widgets.
const myTimetableStore = createDraftStore({
  storage: deviceStorage(),
  cloud: telegramCloud(),
  keys: MY_TIMETABLE_KEYS,
  maxAgeMs: Infinity,
  cloudDelayMs: 0
});
const MAX_TIMETABLE_TEXT = 512 * 1024;
let myTimetable = null;

function countExtras(extras) {
  return { sameCounts: extras.sameCounts, globalCount: extras.globalCount, dayCounts: extras.dayCounts };
}

// What "my timetable" keeps: the profile and the schedule, not the design.
function timetableOnly(config) {
  return {
    schemaVersion: config.schemaVersion || 3,
    isConfigured: true,
    profile: { ...(config.profile || {}) },
    schedule: config.schedule
  };
}

function summarizeTimetable(config) {
  const profile = (config && config.profile) || {};
  const schedule = (config && config.schedule) || {};
  return {
    group: String(profile.group || "").trim(),
    lessons: Array.isArray(schedule.slots) ? schedule.slots.length : 0,
    subjects: Array.isArray(schedule.subjects)
      ? schedule.subjects.filter(subject => subject && String(subject.name || "").trim()).length
      : 0
  };
}

/** A preset code (SP1:…) or the bot's StudentPlanner-config.json as text; null when it is no timetable. */
function parseTimetableText(text) {
  const value = String(text || "").trim();
  if (!value || value.length > MAX_TIMETABLE_TEXT) return null;
  try {
    const config = value.startsWith("SP1:") ? decodePreset(value) : JSON.parse(value);
    presetSchedule(config);
    return config;
  } catch (error) {
    return null;
  }
}

async function loadMyTimetable() {
  try {
    myTimetable = await myTimetableStore.load();
  } catch (error) {
    myTimetable = null;
  }
  devTools.refresh();
  return myTimetable;
}

async function saveMyTimetable(config, extras) {
  const record = makeDraft(timetableOnly(config), countExtras(extras), { savedAt: Date.now() });
  myTimetableStore.save(record);
  // The device copy is written at once; a failing cloud must not hold up the panel.
  await myTimetableStore.flush();
  myTimetable = record;
  return record;
}

function applyMyTimetable(record) {
  try {
    applyTimetablePart(record.config);
  } catch (error) {
    return false;
  }
  applyCountExtras(record.extras || {});
  // The dev panel's sample data, if any, is replaced and not brought back.
  mockSnapshot = null;
  refreshWizardUi();
  return true;
}

// For the admin: an empty wizard starts from their own timetable.
function autoFillMyTimetable() {
  if (!myTimetable || mockSnapshot || state.step !== 1) return false;
  let current;
  try {
    current = buildConfig();
  } catch (error) {
    return false;
  }
  return hasContent(current) ? false : applyMyTimetable(myTimetable);
}

function currentConfigWithContent() {
  try {
    const config = buildConfig();
    return hasContent(config) ? config : null;
  } catch (error) {
    return null;
  }
}

// A test widget is the wizard as it is; while the wizard is still empty (the
// draft question not answered yet) it is the admin's own timetable with the
// wizard's design. null: the server's sample timetable.
function adminTestConfig() {
  const config = currentConfigWithContent();
  if (config || !myTimetable) return config;
  try {
    const design = buildConfig();
    return { ...design, profile: { ...design.profile, ...myTimetable.config.profile }, schedule: myTimetable.config.schedule };
  } catch (error) {
    return null;
  }
}

const myTimetableHooks = {
  myTimetable: () => (myTimetable
    ? { ...summarizeTimetable(myTimetable.config), when: draftTime(myTimetable.savedAt) }
    : null),
  fillMyTimetable: () => Boolean(myTimetable) && applyMyTimetable(myTimetable),
  async rememberMyTimetable() {
    const config = currentConfigWithContent();
    if (!config) return false;
    await saveMyTimetable(config, draftExtras());
    return true;
  },
  async importMyTimetable(text) {
    const config = parseTimetableText(text);
    if (!config) return false;
    applyMyTimetable(await saveMyTimetable(config, {}));
    return true;
  },
  async forgetMyTimetable() {
    myTimetable = null;
    await myTimetableStore.clear();
  },
  describeTest() {
    const config = adminTestConfig();
    return config ? summarizeTimetable(config) : null;
  }
};

function draftExtras() {
  return {
    step: state.step,
    sameCounts: state.sameCounts,
    globalCount: state.globalCount,
    dayCounts: state.dayCounts,
    gradeEntries: state.gradeEntries
  };
}

function persistDraft() {
  let config;
  try {
    config = buildConfig();
  } catch (error) {
    return;
  }
  if (!hasContent(config)) return;
  const extras = draftExtras();
  const key = JSON.stringify([config, extras, draftCreatedAt]);
  if (key === lastDraftKey) return;
  lastDraftKey = key;
  draftStore.save(makeDraft(config, extras, { savedAt: Date.now(), createdAt: draftCreatedAt }));
}

function saveDraftNow() {
  clearTimeout(draftTimer);
  draftTimer = null;
  if (draftPaused || state.submitting || mockSnapshot) return;
  persistDraft();
}

function scheduleDraftSave() {
  if (draftPaused) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraftNow, 700);
}

function flushDraft() {
  if (draftTimer) saveDraftNow();
  draftStore.flush();
}

function markDraftCreated() {
  // A test widget made from the admin sample data is not the person's timetable.
  if (mockSnapshot) return;
  draftCreatedAt = Date.now();
  draftPaused = false;
  hideDraftBanner();
  persistDraft();
  draftStore.flush();
}

function draftTime(savedAt) {
  try {
    return new Intl.DateTimeFormat(state.lang, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
      .format(new Date(savedAt));
  } catch (error) {
    return new Date(savedAt).toLocaleString();
  }
}

function renderDraftBanner() {
  const draft = offeredDraft;
  if (!draft) return;
  const group = String(draft.config.profile && draft.config.profile.group || "").trim();
  const when = draftTime(draft.savedAt);
  const created = draft.createdAt > 0;
  el.draftText.textContent = created
    ? tr("draftCreated", group, when)
    : tr("draftFound", group, when, draft.extras.step || 1);
  el.draftResume.textContent = created ? tr("draftEdit") : tr("draftResume");
  el.draftDiscard.textContent = created ? tr("draftNew") : tr("draftDiscard");
}

function showDraftBanner(draft) {
  offeredDraft = draft;
  renderDraftBanner();
  el.draftBanner.classList.remove("hidden");
}

function hideDraftBanner() {
  offeredDraft = null;
  el.draftBanner.classList.add("hidden");
}

// Going on without choosing means a new timetable: from now on it is the one kept.
function leaveDraftOffer() {
  if (!offeredDraft) return;
  hideDraftBanner();
  draftCreatedAt = 0;
  draftPaused = false;
  scheduleDraftSave();
}

// The per-day lesson counts that the timetable itself cannot hold.
function applyCountExtras(extras) {
  if (typeof extras.sameCounts === "boolean") state.sameCounts = extras.sameCounts;
  if (extras.globalCount) state.globalCount = extras.globalCount;
  if (extras.dayCounts) state.dayCounts = { ...state.dayCounts, ...extras.dayCounts };
}

function restoreDraft(draft) {
  try {
    applyPreset(draft.config, { silent: true });
  } catch (error) {
    return false;
  }
  const extras = draft.extras || {};
  applyCountExtras(extras);
  if (typeof extras.gradeEntries === "string") state.gradeEntries = extras.gradeEntries;
  draftCreatedAt = draft.createdAt || 0;
  refreshWizardUi();
  goTo(extras.step || 1);
  return true;
}

function scrollToStylePicker() {
  const picker = document.getElementById("stylePicker");
  if (picker) picker.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function offerDraft() {
  const [draft] = await Promise.all([draftStore.load().catch(() => null), loadMyTimetable()]);
  // Someone who already went on to step 2 while the cloud answered is making a new timetable.
  if (draft && hasContent(draft.config) && state.step === 1) {
    if (OPEN_STYLES && restoreDraft(draft)) {
      // Opened from the "new styles" message: the saved timetable, straight at the styles.
      hideDraftBanner();
      draftPaused = false;
      await loadCatalog();
      state.themeTab = "new";
      goTo(5);
      scrollToStylePicker();
    } else {
      showDraftBanner(draft);
    }
  } else {
    autoFillMyTimetable();
    draftPaused = false;
    // Keeps what was typed while the stored draft was loading.
    scheduleDraftSave();
  }
}

el.draftResume.addEventListener("click", () => {
  const draft = offeredDraft;
  hideDraftBanner();
  haptics.tap();
  if (draft) restoreDraft(draft);
  draftPaused = false;
});

el.draftDiscard.addEventListener("click", () => {
  hideDraftBanner();
  haptics.tap();
  lastDraftKey = "";
  draftCreatedAt = 0;
  draftStore.clear().catch(() => {});
  // An admin starts again from their own timetable; the design is theirs to choose.
  autoFillMyTimetable();
  draftPaused = false;
});

// Every change in the wizard is saved shortly after the person stops typing.
for (const type of ["input", "change", "click"]) document.addEventListener(type, scheduleDraftSave, true);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushDraft();
});
window.addEventListener("pagehide", flushDraft);

// -----------------------------------------------------------------------
// Init
// -----------------------------------------------------------------------

initTelegramChrome();
const appearance = initAppearance({ tr });
const devTools = initDevTools({
  tr,
  hooks: {
    getState: () => state,
    applyMock: applyMockData,
    clearMock: clearMockData,
    isMockActive: () => Boolean(mockSnapshot),
    sync: async () => {
      const [session, admin] = await Promise.all([trackMiniAppSession(), loadAdminTools()]);
      return session && admin;
    },
    fetchDiag: fetchAdminDiag,
    sendTest: sendAdminTest,
    ...myTimetableHooks,
    getAppearance: () => (window.SPAppearance ? window.SPAppearance.load(window.localStorage) : null),
    onStorageChanged: () => appearance.reload(),
    alert: message => showAlert(message)
  }
});

el.groupInput.value = state.group;
el.roomInput.value = state.defaultRoom;
el.startInput.value = state.startTime;
el.durationInput.value = state.duration;
el.breakInput.value = state.breakMin;
el.sameCounts.checked = state.sameCounts;
el.sameWeeks.checked = state.sameWeeks;

ensureTimetables();
applyTranslations();
renderDayChips();
renderCountArea();
renderExtraBreaks();
renderBellPreview();
renderSubjects();
goTo(1);
trackMiniAppSession();
loadAdminTools();
offerDraft();
loadCatalog().then(() => {
  if (!knownTheme(state.theme)) state.theme = "aurora";
  if (state.step === 5) renderStyleCustomizer();
});
// A car picture arrived: draw the cards and the preview again with it.
onCarPictureLoaded(() => {
  if (state.step === 5) paintCatalog();
});

const bootSkeleton = document.getElementById("bootSkeleton");
if (bootSkeleton) bootSkeleton.classList.add("hidden");

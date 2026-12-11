// Developer tools core: event log, redaction, feature flags, storage helpers,
// mock data and the diagnostic report. Loaded as a classic script in <head> so
// the network/console hooks catch events from the very first request, and the
// feature flags (grid overlay, outlines, "dev flags on" badge) apply before the
// page renders. Also requireable from Node for tests. No DOM rendering here and
// nothing is ever sent over the network: the log lives only in memory.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && root.document) {
    root.SPDevTools = api;
    api.boot(root);
  }
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  const LOG_LIMIT = 300;
  const MESSAGE_LIMIT = 500;
  const FLAGS_KEY = "sp_devflags_v1";
  const APP_KEY_PREFIX = "sp_";
  const FLAG_KEYS = ["grid", "outlines", "slowNet"];
  const SLOW_NET_MS = 1500;
  const REDACTED = "[redacted]";

  // Object keys whose values must never leave the device in a report.
  const SECRET_KEY = /token|secret|passw|init_?data|^hash$|^auth|cookie|api_?key|authorization|signature|private|credential|session_?id/i;
  // Personal data (AGENTS.md §6): never in the log or the report.
  const PERSONAL_KEY = /^(name|first_?name|last_?name|username|birthday|group|phone|email|teacher|note|message|custom_?text|grade_?entries|photo_?url)$/i;

  // ---------------------------------------------------------------------
  // Redaction
  // ---------------------------------------------------------------------

  /** Masks token-like substrings in free text (bot tokens, initData, bearer tokens, long hashes). */
  function redactString(value) {
    return String(value == null ? "" : value)
      .replace(/\b\d{5,}:[A-Za-z0-9_-]{20,}\b/g, REDACTED)                     // Telegram bot token
      .replace(/(tgWebAppData|initData|init_data)=[^&#\s"']*/gi, `$1=${REDACTED}`) // raw initData in URLs
      .replace(/\b(hash|signature|token|secret|password|api_?key|auth_date|query_id)=[^&#\s"']*/gi, `$1=${REDACTED}`)
      .replace(/(bearer|token)\s+[A-Za-z0-9._~+/=-]{12,}/gi, `$1 ${REDACTED}`)
      .replace(/\b[a-f0-9]{48,}\b/gi, REDACTED);                                 // HMAC hashes / hex secrets
  }

  /** Deep copy with secret keys removed and personal keys masked; strings pass through redactString. */
  function redact(value, depth = 0) {
    if (depth > 8) return "[depth]";
    if (typeof value === "string") return redactString(value);
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.slice(0, 200).map(item => redact(item, depth + 1));
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_KEY.test(key)) out[key] = REDACTED;
      else if (PERSONAL_KEY.test(key)) out[key] = item ? "[personal]" : item;
      else out[key] = redact(item, depth + 1);
    }
    return out;
  }

  /** Keeps only the path of a URL; query values are masked and the fragment (Telegram initData) dropped. */
  function sanitizeUrl(input, base) {
    const raw = String(input == null ? "" : input);
    let url;
    try {
      url = new URL(raw, base || "http://local.invalid");
    } catch (error) {
      return redactString(raw.split("#")[0].split("?")[0]).slice(0, 200);
    }
    const sameOrigin = !base || url.origin === new URL(base).origin || url.hostname === "local.invalid";
    const keys = [...new Set([...url.searchParams.keys()])];
    const query = keys.length ? `?${keys.map(key => `${encodeURIComponent(key)}=…`).join("&")}` : "";
    return `${sameOrigin ? "" : url.origin}${url.pathname}${query}`.slice(0, 200);
  }

  function describeValue(value) {
    if (value instanceof Error) return `${value.name || "Error"}: ${value.message || ""}`;
    if (typeof value === "string") return value;
    if (value === undefined) return "undefined";
    try {
      return JSON.stringify(redact(value));
    } catch (error) {
      return String(value);
    }
  }

  /** Turns console arguments into one short, redacted line. */
  function formatArgs(args) {
    const text = Array.from(args || []).map(describeValue).join(" ");
    const clean = redactString(text);
    return clean.length > MESSAGE_LIMIT ? `${clean.slice(0, MESSAGE_LIMIT)}…` : clean;
  }

  // ---------------------------------------------------------------------
  // Event log
  // ---------------------------------------------------------------------

  /** In-memory ring buffer of log entries with change subscribers. */
  function createLogStore({ limit = LOG_LIMIT, now = () => Date.now() } = {}) {
    let entries = [];
    let seq = 0;
    const listeners = new Set();

    function notify() {
      for (const listener of listeners) {
        try { listener(); } catch (error) { /* a broken listener must not break logging */ }
      }
    }

    return {
      add(entry) {
        const level = ["info", "warn", "error"].includes(entry && entry.level) ? entry.level : "info";
        const kind = ["net", "console", "error", "event"].includes(entry && entry.kind) ? entry.kind : "event";
        const message = redactString(entry && entry.message).slice(0, MESSAGE_LIMIT + 1);
        seq += 1;
        entries.push({ id: seq, ts: now(), level, kind, message });
        if (entries.length > limit) entries = entries.slice(entries.length - limit);
        notify();
      },
      list() { return entries.slice(); },
      clear() { entries = []; notify(); },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      get size() { return entries.length; }
    };
  }

  /** filter: { level: "all" | "errors" | "net", text } */
  function filterLogs(entries, filter = {}) {
    const text = String(filter.text || "").trim().toLowerCase();
    return entries.filter(entry => {
      if (filter.level === "errors" && entry.level !== "error" && entry.level !== "warn") return false;
      if (filter.level === "net" && entry.kind !== "net") return false;
      return !text || entry.message.toLowerCase().includes(text) || entry.kind.includes(text);
    });
  }

  function formatTime(ts) {
    const date = new Date(ts);
    const pad = (n, size = 2) => String(n).padStart(size, "0");
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
  }

  function formatLogs(entries) {
    return entries.map(entry =>
      `${formatTime(entry.ts)} ${entry.level.toUpperCase().padEnd(5)} [${entry.kind}] ${entry.message}`
    ).join("\n");
  }

  // ---------------------------------------------------------------------
  // Hooks: console, global errors, fetch
  // ---------------------------------------------------------------------

  /**
   * Wraps console.error/warn, global error events and fetch so their events land
   * in `store`. Idempotent. The `isLogging` guard stops recursion when something
   * inside the logger itself (a listener, a getter, a toString) calls console.error.
   */
  function install(target, store, { getFlags = () => ({}), delay } = {}) {
    if (!target || target.__spDevInstalled) return false;
    target.__spDevInstalled = true;
    let isLogging = false;
    const wait = delay || (ms => new Promise(resolve => setTimeout(resolve, ms)));

    function record(entry) {
      if (isLogging) return;
      isLogging = true;
      try {
        store.add(entry);
      } catch (error) {
        // Never let a logging failure surface to the app.
      } finally {
        isLogging = false;
      }
    }

    const consoleRef = target.console;
    if (consoleRef) {
      for (const level of ["error", "warn"]) {
        const original = typeof consoleRef[level] === "function" ? consoleRef[level] : null;
        if (!original) continue;
        consoleRef[level] = function (...args) {
          if (!isLogging) {
            let message = "";
            isLogging = true;
            try { message = formatArgs(args); } catch (error) { message = "[unprintable]"; } finally { isLogging = false; }
            record({ level, kind: "console", message });
          }
          return original.apply(this, args);
        };
      }
    }

    if (typeof target.addEventListener === "function") {
      target.addEventListener("error", event => {
        const where = event && event.filename ? ` (${sanitizeUrl(event.filename)}:${event.lineno || 0})` : "";
        record({ level: "error", kind: "error", message: `${(event && event.message) || "Script error"}${where}` });
      });
      target.addEventListener("unhandledrejection", event => {
        record({ level: "error", kind: "error", message: `Unhandled rejection: ${formatArgs([event && event.reason])}` });
      });
      target.addEventListener("online", () => record({ level: "info", kind: "event", message: "Network: online" }));
      target.addEventListener("offline", () => record({ level: "warn", kind: "event", message: "Network: offline" }));
    }

    const originalFetch = typeof target.fetch === "function" ? target.fetch.bind(target) : null;
    if (originalFetch) {
      const base = target.location && target.location.href;
      target.fetch = async function (input, init) {
        const method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
        const url = sanitizeUrl(typeof input === "string" ? input : input && input.url, base);
        const started = Date.now();
        let flags = {};
        try { flags = getFlags() || {}; } catch (error) { flags = {}; }
        if (flags.slowNet) await wait(SLOW_NET_MS);
        try {
          const response = await originalFetch(input, init);
          const ms = Date.now() - started;
          record({
            level: response.ok ? "info" : response.status >= 500 ? "error" : "warn",
            kind: "net",
            message: `${method} ${url} → ${response.status} · ${ms} ms${flags.slowNet ? " (slow)" : ""}`
          });
          return response;
        } catch (error) {
          const ms = Date.now() - started;
          const reason = error && error.name === "TimeoutError" ? "timeout" : (error && error.name) || "network error";
          record({ level: "error", kind: "net", message: `${method} ${url} ✕ ${reason} · ${ms} ms` });
          throw error;
        }
      };
    }
    return true;
  }

  // ---------------------------------------------------------------------
  // Feature flags
  // ---------------------------------------------------------------------

  const FLAG_DEFAULTS = Object.freeze({ grid: false, outlines: false, slowNet: false });
  const FLAG_BADGE = { grid: "grid", outlines: "outlines", slowNet: "slow net" };

  function normalizeFlags(input) {
    const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const out = { ...FLAG_DEFAULTS };
    for (const key of FLAG_KEYS) if (typeof source[key] === "boolean") out[key] = source[key];
    return out;
  }

  function loadFlags(storage) {
    try {
      const raw = storage && storage.getItem(FLAGS_KEY);
      return normalizeFlags(raw ? JSON.parse(raw) : null);
    } catch (error) {
      return { ...FLAG_DEFAULTS };
    }
  }

  function saveFlags(storage, flags) {
    const clean = normalizeFlags(flags);
    try {
      if (storage) {
        if (activeFlags(clean).length) storage.setItem(FLAGS_KEY, JSON.stringify(clean));
        else storage.removeItem(FLAGS_KEY);
      }
    } catch (error) {
      // Storage unavailable: flags still apply for this session.
    }
    return clean;
  }

  function activeFlags(flags) {
    return FLAG_KEYS.filter(key => flags && flags[key]);
  }

  /**
   * Reflects flags as attributes on <html>. CSS draws the overlays and the
   * "dev flags on" badge from them, so this works before <body> exists.
   */
  function applyFlags(flags, doc) {
    const rootEl = doc && doc.documentElement;
    if (!rootEl) return;
    const ds = rootEl.dataset;
    const active = activeFlags(flags);
    for (const key of FLAG_KEYS) {
      const attr = `spDev${key[0].toUpperCase()}${key.slice(1)}`;
      if (flags[key]) ds[attr] = "on"; else delete ds[attr];
    }
    if (active.length) ds.spDevFlags = `🧪 DEV · ${active.map(key => FLAG_BADGE[key]).join(" · ")}`;
    else delete ds.spDevFlags;
  }

  // ---------------------------------------------------------------------
  // Storage inspector
  // ---------------------------------------------------------------------

  function storageKeys(storage) {
    const keys = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key != null) keys.push(key);
      }
    } catch (error) {
      return [];
    }
    return keys.sort();
  }

  /** [{ key, bytes, app }] — bytes approximate UTF-16 (2 bytes per char), like browser quotas. */
  function listStorage(storage) {
    if (!storage) return [];
    return storageKeys(storage).map(key => {
      let value = "";
      try { value = storage.getItem(key) || ""; } catch (error) { value = ""; }
      return { key, bytes: (key.length + value.length) * 2, app: key.startsWith(APP_KEY_PREFIX) };
    });
  }

  function storageBytes(storage) {
    return listStorage(storage).reduce((sum, item) => sum + item.bytes, 0);
  }

  /** Removes this app's keys (`sp_*`) and keeps the Telegram SDK's own; returns the removed count. */
  function clearAppKeys(storage) {
    let removed = 0;
    for (const item of listStorage(storage)) {
      if (!item.app) continue;
      try { storage.removeItem(item.key); removed += 1; } catch (error) { /* ignore */ }
    }
    return removed;
  }

  /** Value preview for the inspector: redacted and truncated. */
  function previewValue(storage, key, limit = 400) {
    let value = "";
    try { value = storage.getItem(key) || ""; } catch (error) { return ""; }
    try {
      value = JSON.stringify(redact(JSON.parse(value)), null, 1);
    } catch (error) {
      value = redactString(value);
    }
    return value.length > limit ? `${value.slice(0, limit)}…` : value;
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }

  // ---------------------------------------------------------------------
  // Mock data
  // ---------------------------------------------------------------------

  const MOCK_SUBJECTS = [
    ["Mathematics", "Ivanenko O.", "204"],
    ["Ukrainian", "Kovalenko M.", "112"],
    ["English", "Smith J.", "301"],
    ["Physics", "Petrenko A.", "Lab 2"],
    ["History", "Shevchuk T.", "105"],
    ["Biology", "Melnyk I.", "Lab 1"],
    ["Computer Science", "Bondar V.", "PC-1"],
    ["PE", "Tkachenko S.", "Gym"]
  ];

  /** A complete, valid wizard state patch: 8 subjects, Mon–Fri, 6 lessons, both weeks filled. */
  function buildMockState(palette) {
    const colors = Array.isArray(palette) && palette.length ? palette : ["#2481CC"];
    const subjects = MOCK_SUBJECTS.map(([name, teacher, room], index) => ({
      id: `subj_${index + 1}`,
      name,
      teacher,
      room,
      url: "",
      note: "",
      color: colors[index % colors.length]
    }));
    const activeDays = [1, 2, 3, 4, 5];
    const lessons = 6;
    const timetables = { 1: {}, 2: {} };
    for (const week of [1, 2]) {
      for (let day = 0; day <= 6; day++) {
        timetables[week][day] = activeDays.includes(day)
          ? Array.from({ length: lessons }, (_, slot) => subjects[(day * 3 + slot + (week - 1) * 2) % subjects.length].id)
          : [];
      }
    }
    return {
      group: "TEST-10A",
      defaultRoom: "204",
      name: "Test Student",
      activeDays,
      sameCounts: true,
      globalCount: lessons,
      dayCounts: { 0: lessons, 1: lessons, 2: lessons, 3: lessons, 4: lessons, 5: lessons, 6: lessons },
      sameWeeks: true,
      week: 1,
      startTime: "08:30",
      duration: 45,
      breakMin: 10,
      extraBreaks: [{ afterSlot: 3, minutes: 10 }],
      subjects,
      subjectSeq: subjects.length,
      colorCursor: subjects.length,
      timetables
    };
  }

  // ---------------------------------------------------------------------
  // Report
  // ---------------------------------------------------------------------

  /** Non-personal summary of the wizard state: counts and option ids only. */
  function summarizeState(state) {
    const s = state && typeof state === "object" ? state : {};
    const timetables = s.timetables || {};
    let filledSlots = 0;
    for (const week of Object.values(timetables)) {
      for (const list of Object.values(week || {})) {
        if (Array.isArray(list)) filledSlots += list.filter(Boolean).length;
      }
    }
    return {
      step: s.step,
      platform: s.platform,
      lang: s.lang,
      activeDays: Array.isArray(s.activeDays) ? s.activeDays.length : 0,
      lessonsPerDay: s.sameCounts ? s.globalCount : "per-day",
      alternatingWeeks: s.sameWeeks === false,
      subjects: Array.isArray(s.subjects) ? s.subjects.length : 0,
      filledSlots,
      theme: s.theme,
      accent: s.accent,
      hasName: Boolean(s.name),
      hasBirthday: Boolean(s.birthday),
      mockData: Boolean(s.mockActive)
    };
  }

  function buildReport({ generatedAt, build, device, server, flags, appearance, storage, state, logs } = {}) {
    const report = {
      kind: "student-planner-diagnostics",
      generatedAt: generatedAt || new Date().toISOString(),
      build: build || {},
      device: device || {},
      server: server || null,
      flags: normalizeFlags(flags),
      appearance: appearance || null,
      storage: storage || {},
      state: summarizeState(state),
      logs: formatLogs((logs || []).slice(-100)).split("\n").filter(Boolean)
    };
    return redact(report);
  }

  function reportText(report) {
    return redactString(JSON.stringify(report, null, 2));
  }

  // ---------------------------------------------------------------------
  // Boot (browser only)
  // ---------------------------------------------------------------------

  let sharedStore = null;
  let currentFlags = { ...FLAG_DEFAULTS };

  function boot(win) {
    sharedStore = createLogStore();
    let storage = null;
    try { storage = win.localStorage; } catch (error) { storage = null; }
    currentFlags = loadFlags(storage);
    applyFlags(currentFlags, win.document);
    install(win, sharedStore, { getFlags: () => currentFlags });
    sharedStore.add({ level: "info", kind: "event", message: "App boot" });
  }

  return {
    LOG_LIMIT,
    FLAGS_KEY,
    FLAG_KEYS,
    FLAG_DEFAULTS,
    SLOW_NET_MS,
    redact,
    redactString,
    sanitizeUrl,
    formatArgs,
    createLogStore,
    filterLogs,
    formatLogs,
    install,
    normalizeFlags,
    loadFlags,
    saveFlags,
    activeFlags,
    applyFlags,
    listStorage,
    storageBytes,
    clearAppKeys,
    previewValue,
    formatBytes,
    buildMockState,
    summarizeState,
    buildReport,
    reportText,
    boot,
    get store() { return sharedStore; },
    get flags() { return { ...currentFlags }; },
    setFlags(win, flags) {
      let storage = null;
      try { storage = win.localStorage; } catch (error) { storage = null; }
      currentFlags = saveFlags(storage, flags);
      applyFlags(currentFlags, win.document);
      return { ...currentFlags };
    }
  };
});

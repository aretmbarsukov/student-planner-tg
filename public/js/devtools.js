// Developer tools sheet (admin only). Pure logic lives in devtools-core.js
// (loaded in <head>); this module renders the sheet and wires its controls.
// The open button stays hidden until the server confirms the user is an admin.

import { tg, haptics, confirmAction } from "./telegram.js";
import { escapeHtml } from "./util.js";

const core = window.SPDevTools;

const TABS = [
  { id: "diag", icon: "🔎" },
  { id: "data", icon: "🗄" },
  { id: "flags", icon: "🧪" },
  { id: "bot", icon: "🤖" },
  { id: "service", icon: "⚙️" }
];
const LOG_FILTERS = ["all", "errors", "net"];
const FLAG_ICONS = { grid: "📏", outlines: "🔲", slowNet: "🐢" };
const TEST_STATES = [
  ["in_lesson", "devTestInLesson"],
  ["big_break", "devTestBreak"],
  ["weekend_recap", "devTestWeekend"],
  ["exam_tomorrow", "devTestExam"]
];
const LOG_RENDER_LIMIT = 150;

/**
 * hooks: {
 *   getState(): wizard state, applyMock(), clearMock(), isMockActive(),
 *   sync(): Promise<boolean>, fetchDiag(): Promise<object|null>,
 *   sendTest(state, platform): Promise<void>, getAppearance(): object|null,
 *   onStorageChanged(): storage keys were removed here (re-sync cached settings),
 *   alert(message)
 * }
 */
export function initDevTools({ tr, hooks }) {
  const openButton = document.getElementById("devToolsBtn");
  const backdrop = document.getElementById("devBackdrop");
  const sheet = document.getElementById("devSheet");
  const noop = { enable() {}, refreshLabels() {} };
  if (!core || !core.store || !openButton || !backdrop || !sheet) return noop;

  const ui = {
    tab: "diag",
    logFilter: "all",
    logText: "",
    ping: null,          // { ok, ms, at } | null
    server: null,        // /api/admin/diag payload
    adminStats: null,    // { total, activeToday }
    openKey: null,       // storage key whose value preview is expanded
    report: "",
    busy: new Set()
  };
  let enabled = false;
  let logRenderQueued = false;

  // -------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------

  const t = key => escapeHtml(tr(key));

  function storageOf(kind) {
    try { return kind === "session" ? window.sessionStorage : window.localStorage; } catch (error) { return null; }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      // Telegram webviews may block the async clipboard API.
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch (fallbackError) { ok = false; }
      area.remove();
      return ok;
    }
  }

  async function copyAndTell(text) {
    const ok = await copyText(text);
    if (ok) haptics.success(); else haptics.error();
    hooks.alert(tr(ok ? "devCopied" : "devCopyFailed"));
  }

  async function withBusy(id, task) {
    if (ui.busy.has(id)) return;
    ui.busy.add(id);
    render();
    try {
      await task();
    } finally {
      ui.busy.delete(id);
      render();
    }
  }

  function busyAttr(id) {
    return ui.busy.has(id) ? " disabled aria-busy=\"true\"" : "";
  }

  function section(icon, titleKey, hintKey, body) {
    return `<section class="ap-section dev-section">
      <h4 class="ap-section-title"><span class="ap-icon" aria-hidden="true">${icon}</span>${t(titleKey)}</h4>
      ${hintKey ? `<p class="hint">${t(hintKey)}</p>` : ""}
      ${body}
    </section>`;
  }

  function kv(rows) {
    return `<dl class="dev-kv">${rows.map(([label, value]) =>
      `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value == null || value === "" ? "—" : String(value))}</dd>`
    ).join("")}</dl>`;
  }

  function formatUptime(seconds) {
    const s = Number(seconds) || 0;
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
  }

  // -------------------------------------------------------------------
  // Data collection
  // -------------------------------------------------------------------

  function deviceInfo() {
    const memory = window.performance && window.performance.memory;
    return {
      telegramVersion: tg && tg.version,
      telegramPlatform: tg && tg.platform,
      colorScheme: tg && tg.colorScheme,
      inTelegram: Boolean(tg && tg.initData),
      viewport: `${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio || 1}x`,
      language: navigator.language,
      online: navigator.onLine,
      userAgent: String(navigator.userAgent || "").slice(0, 160),
      jsHeapMb: memory ? Math.round(memory.usedJSHeapSize / 1048576 * 10) / 10 : null,
      jsHeapLimitMb: memory ? Math.round(memory.jsHeapSizeLimit / 1048576) : null
    };
  }

  function storageSummary() {
    const local = core.listStorage(storageOf("local"));
    const session = core.listStorage(storageOf("session"));
    return {
      localBytes: local.reduce((sum, item) => sum + item.bytes, 0),
      sessionBytes: session.reduce((sum, item) => sum + item.bytes, 0),
      local: local.map(({ key, bytes }) => ({ key, bytes })),
      session: session.map(({ key, bytes }) => ({ key, bytes }))
    };
  }

  function buildReportText() {
    const report = core.buildReport({
      build: { client: "miniapp", serverVersion: ui.server && ui.server.version },
      device: deviceInfo(),
      server: ui.server,
      flags: core.flags,
      appearance: hooks.getAppearance(),
      storage: storageSummary(),
      state: { ...hooks.getState(), mockActive: hooks.isMockActive() },
      logs: core.store.list()
    });
    return core.reportText(report);
  }

  async function ping() {
    const started = performance.now();
    try {
      const response = await fetch("/health", { cache: "no-store", signal: AbortSignal.timeout(8000) });
      ui.ping = { ok: response.ok, ms: Math.round(performance.now() - started), at: Date.now(), status: response.status };
    } catch (error) {
      ui.ping = { ok: false, ms: null, at: Date.now(), status: error && error.name === "TimeoutError" ? "timeout" : "offline" };
    }
    if (ui.ping.ok) haptics.success(); else haptics.error();
  }

  async function refreshServer() {
    ui.server = await hooks.fetchDiag();
  }

  // -------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------

  function logListHtml() {
    const entries = core.filterLogs(core.store.list(), { level: ui.logFilter, text: ui.logText });
    if (!entries.length) return `<div class="dev-empty">${t("devLogEmpty")}</div>`;
    return entries.slice(-LOG_RENDER_LIMIT).reverse().map(entry => {
      const time = new Date(entry.ts).toLocaleTimeString([], { hour12: false });
      return `<div class="dev-log-row lvl-${entry.level}">
        <span class="dev-log-time">${escapeHtml(time)}</span>
        <span class="dev-log-kind">${escapeHtml(entry.kind)}</span>
        <span class="dev-log-msg">${escapeHtml(entry.message)}</span>
      </div>`;
    }).join("");
  }

  function renderDiag() {
    const filters = `<div class="ap-seg dev-seg" role="radiogroup">${LOG_FILTERS.map(id =>
      `<button type="button" role="radio" aria-checked="${ui.logFilter === id}" class="${ui.logFilter === id ? "active" : ""}" data-dev-log-filter="${id}">${t("devLogFilter_" + id)}</button>`
    ).join("")}</div>`;
    const log = section("📜", "devLog", "devLogHint", `${filters}
      <input class="input dev-search" type="search" data-dev-log-text placeholder="${t("devLogSearch")}" value="${escapeHtml(ui.logText)}" autocomplete="off">
      <div class="dev-log" data-dev-log-list aria-live="polite">${logListHtml()}</div>
      <div class="dev-actions">
        <button type="button" class="btn secondary" data-dev-action="log-copy">📋 ${t("devCopy")}</button>
        <button type="button" class="btn secondary" data-dev-action="log-clear">🧹 ${t("devClear")}</button>
      </div>`);

    const pingText = !ui.ping
      ? t("devPingNever")
      : ui.ping.ok
        ? `${escapeHtml(tr("devOnline"))} · ${ui.ping.ms} ms`
        : `${escapeHtml(tr("devOffline"))} · ${escapeHtml(String(ui.ping.status))}`;
    const dot = !ui.ping ? "idle" : ui.ping.ok ? (ui.ping.ms > 800 ? "slow" : "ok") : "down";
    const network = section("📡", "devNetwork", "devNetworkHint", `
      <div class="dev-status"><span class="dev-dot ${dot}"></span><span>${pingText}</span>
        <span class="dev-status-sub">${escapeHtml(navigator.onLine ? tr("devBrowserOnline") : tr("devBrowserOffline"))}</span></div>
      <div class="dev-actions">
        <button type="button" class="btn secondary" data-dev-action="ping"${busyAttr("ping")}>📶 ${t("devPing")}</button>
        <button type="button" class="btn primary" data-dev-action="sync"${busyAttr("sync")}>🔄 ${t("devSync")}</button>
      </div>`);

    const device = deviceInfo();
    const storage = storageSummary();
    const server = ui.server;
    const infoRows = [
      [tr("devInfoServerVersion"), server && server.version],
      [tr("devInfoTelegram"), device.inTelegram ? `${device.telegramPlatform || "?"} · v${device.telegramVersion || "?"}` : tr("devInfoBrowser")],
      [tr("devInfoViewport"), device.viewport],
      [tr("devInfoLanguage"), device.language],
      [tr("devInfoHeap"), device.jsHeapMb == null ? tr("devNA") : `${device.jsHeapMb} MB / ${device.jsHeapLimitMb} MB`],
      [tr("devInfoStorage"), `${core.formatBytes(storage.localBytes)} local · ${core.formatBytes(storage.sessionBytes)} session`],
      [tr("devInfoLogs"), `${core.store.size} / ${core.LOG_LIMIT}`]
    ];
    if (server) {
      infoRows.push(
        [tr("devInfoNode"), `${server.node} · ${server.platform}`],
        [tr("devInfoUptime"), formatUptime(server.uptimeSec)],
        [tr("devInfoServerMem"), `RSS ${server.memoryMb.rss} MB · heap ${server.memoryMb.heapUsed}/${server.memoryMb.heapTotal} MB`],
        [tr("devInfoMode"), `${server.mode}${server.botConfigured ? "" : " ⚠️"}`],
        [tr("devInfoUsers"), `${server.users.total} · ${tr("devInfoActiveToday")} ${server.users.activeToday} · iOS ${server.users.ios} · Android ${server.users.android}`]
      );
    } else if (ui.adminStats) {
      infoRows.push([tr("devInfoUsers"), `${ui.adminStats.total} · ${tr("devInfoActiveToday")} ${ui.adminStats.activeToday}`]);
    }
    const info = section("ℹ️", "devInfo", "devInfoHint", `${kv(infoRows)}
      <div class="dev-actions"><button type="button" class="btn secondary" data-dev-action="server-refresh"${busyAttr("server")}>↻ ${t("devRefresh")}</button></div>`);

    return log + network + info;
  }

  function storageListHtml(kind) {
    const storage = storageOf(kind);
    const items = core.listStorage(storage);
    if (!items.length) return `<div class="dev-empty">${t("devStorageEmpty")}</div>`;
    return items.map(item => {
      const id = `${kind}:${item.key}`;
      const open = ui.openKey === id;
      const preview = open ? `<pre class="dev-pre">${escapeHtml(core.previewValue(storage, item.key))}</pre>` : "";
      return `<div class="dev-store-row${item.app ? " is-app" : ""}">
        <button type="button" class="dev-store-key" data-dev-store-view="${escapeHtml(id)}" aria-expanded="${open}">
          <span>${open ? "▾" : "▸"} ${escapeHtml(item.key)}</span><span class="dev-store-size">${core.formatBytes(item.bytes)}</span>
        </button>
        <button type="button" class="dev-icon-btn" data-dev-store-del="${escapeHtml(id)}" aria-label="${t("devDelete")}" title="${t("devDelete")}">✕</button>
        ${preview}
      </div>`;
    }).join("");
  }

  function renderData() {
    const storage = section("🗄", "devStorage", "devStorageHint", `
      <div class="dev-subtitle">localStorage</div>
      <div class="dev-store">${storageListHtml("local")}</div>
      <div class="dev-subtitle">sessionStorage</div>
      <div class="dev-store">${storageListHtml("session")}</div>
      <div class="dev-actions"><button type="button" class="btn secondary dev-danger" data-dev-action="storage-clear">🧹 ${t("devStorageClearApp")}</button></div>`);

    const mockActive = hooks.isMockActive();
    const mock = section("🧩", "devMock", "devMockHint", `
      <div class="dev-status"><span class="dev-dot ${mockActive ? "ok" : "idle"}"></span><span>${t(mockActive ? "devMockOn" : "devMockOff")}</span></div>
      <div class="dev-actions">
        <button type="button" class="btn primary" data-dev-action="mock-fill"${mockActive ? " disabled" : ""}>✨ ${t("devMockFill")}</button>
        <button type="button" class="btn secondary" data-dev-action="mock-clear"${mockActive ? "" : " disabled"}>↺ ${t("devMockClear")}</button>
      </div>`);
    return storage + mock;
  }

  function renderFlags() {
    const flags = core.flags;
    const rows = core.FLAG_KEYS.map(key => `<label class="toggle-row">
        <span class="toggle-label">${FLAG_ICONS[key]} ${t("devFlag_" + key)}<small class="dev-flag-hint">${t("devFlagHint_" + key)}</small></span>
        <span class="switch"><input type="checkbox" data-dev-flag="${key}"${flags[key] ? " checked" : ""}><i></i></span>
      </label>`).join("");
    const active = core.activeFlags(flags).length;
    return section("🧪", "devFlags", "devFlagsHint", `<div class="ap-toggles">${rows}</div>
      ${active ? `<div class="dev-actions"><button type="button" class="btn secondary" data-dev-action="flags-off">⏻ ${t("devFlagsAllOff")}</button></div>` : ""}`);
  }

  function renderBot() {
    const states = TEST_STATES.map(([id, key]) =>
      `<button class="choice-card" type="button" data-dev-test="${id}"${busyAttr("test")}>${t(key)}</button>`).join("");
    const delivery = `<button class="choice-card" type="button" data-dev-delivery="ios"${busyAttr("test")}>🍎 ${t("devTestIos")}</button>
      <button class="choice-card" type="button" data-dev-delivery="android"${busyAttr("test")}>🤖 ${t("devTestAndroid")}</button>`;
    return section("🎛", "devTestStates", "devTestStatesHint", `<div class="choice-grid">${states}</div>`)
      + section("📦", "devTestDelivery", "devTestDeliveryHint", `<div class="choice-grid">${delivery}</div>`);
  }

  function renderService() {
    const report = section("🧾", "devReport", "devReportHint", `
      <div class="dev-actions">
        <button type="button" class="btn primary" data-dev-action="report-copy">📋 ${t("devCopy")}</button>
        <button type="button" class="btn secondary" data-dev-action="report-download">⬇️ ${t("devDownload")}</button>
      </div>
      ${ui.report ? `<textarea class="input dev-report" readonly rows="8" data-dev-report>${escapeHtml(ui.report)}</textarea>` : ""}`);
    const reset = section("🧨", "devReset", "devResetHint", `
      <button type="button" class="btn secondary block dev-danger" data-dev-action="hard-reset">⚠️ ${t("devResetButton")}</button>`);
    return report + reset;
  }

  function render() {
    if (!backdrop.classList.contains("show") && !backdrop.classList.contains("opening")) return;
    const scroll = sheet.scrollTop;
    const tabs = `<div class="ap-seg dev-tabs" role="tablist">${TABS.map(tab =>
      `<button type="button" role="tab" aria-selected="${ui.tab === tab.id}" class="${ui.tab === tab.id ? "active" : ""}" data-dev-tab="${tab.id}">
        <span class="ap-seg-icon">${tab.icon}</span><span>${t("devTab_" + tab.id)}</span></button>`
    ).join("")}</div>`;
    const body = { diag: renderDiag, data: renderData, flags: renderFlags, bot: renderBot, service: renderService }[ui.tab]();
    sheet.innerHTML = `
      <div class="sheet-handle"></div>
      <div class="ap-head">
        <h3 id="devTitle">🛠 ${t("devTitle")}</h3>
        <button type="button" class="ap-done" data-dev-close>${t("apDone")}</button>
      </div>
      ${tabs}
      <div class="dev-body">${body}</div>`;
    sheet.scrollTop = scroll;
    // On narrow screens the tab strip scrolls sideways: keep the active tab visible.
    const strip = sheet.querySelector(".dev-tabs");
    const active = strip && strip.querySelector(".active");
    if (active && strip.scrollWidth > strip.clientWidth) {
      strip.scrollLeft = Math.max(0, active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2);
    }
  }

  // Live log: patch only the list so the search field keeps focus.
  function scheduleLogRender() {
    if (logRenderQueued || ui.tab !== "diag" || !backdrop.classList.contains("show")) return;
    logRenderQueued = true;
    requestAnimationFrame(() => {
      logRenderQueued = false;
      const list = sheet.querySelector("[data-dev-log-list]");
      if (list) list.innerHTML = logListHtml();
    });
  }
  core.store.subscribe(scheduleLogRender);

  function open() {
    if (!enabled) return;
    backdrop.classList.remove("hidden");
    backdrop.classList.add("opening");
    render();
    requestAnimationFrame(() => {
      backdrop.classList.add("show");
      backdrop.classList.remove("opening");
    });
    backdrop.setAttribute("aria-hidden", "false");
    haptics.tap();
    if (!ui.server) withBusy("server", refreshServer);
  }

  function close() {
    backdrop.classList.remove("show");
    backdrop.setAttribute("aria-hidden", "true");
    setTimeout(() => {
      if (!backdrop.classList.contains("show")) backdrop.classList.add("hidden");
    }, 200);
  }

  // -------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------

  function downloadReport(text) {
    try {
      const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `student-planner-diagnostics-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.warn("Report download is not supported here", error);
    }
    // Downloads are often blocked inside Telegram: also show the text to copy.
    ui.report = text;
    render();
  }

  function hardReset() {
    confirmAction(tr("devResetConfirm"), () => {
      core.setFlags(window, core.FLAG_DEFAULTS);
      core.clearAppKeys(storageOf("local"));
      core.clearAppKeys(storageOf("session"));
      core.store.clear();
      haptics.success();
      window.location.reload();
    });
  }

  const actions = {
    "log-copy": () => copyAndTell(core.formatLogs(core.filterLogs(core.store.list(), { level: ui.logFilter, text: ui.logText })) || "—"),
    "log-clear": () => { core.store.clear(); haptics.select(); },
    ping: () => withBusy("ping", ping),
    sync: () => withBusy("sync", async () => {
      const ok = await hooks.sync();
      await Promise.all([ping(), refreshServer()]);
      core.store.add({ level: ok ? "info" : "warn", kind: "event", message: `Manual sync ${ok ? "done" : "failed"}` });
      hooks.alert(tr(ok ? "devSyncDone" : "devSyncFailed"));
    }),
    "server-refresh": () => withBusy("server", refreshServer),
    "storage-clear": () => confirmAction(tr("devStorageClearConfirm"), () => {
      const removed = core.clearAppKeys(storageOf("local")) + core.clearAppKeys(storageOf("session"));
      core.setFlags(window, core.FLAG_DEFAULTS);
      notifyStorageChanged();
      core.store.add({ level: "warn", kind: "event", message: `Storage: removed ${removed} app keys` });
      ui.openKey = null;
      haptics.success();
      render();
    }),
    "mock-fill": () => {
      hooks.applyMock();
      core.store.add({ level: "info", kind: "event", message: "Mock data applied" });
      haptics.success();
      render();
    },
    "mock-clear": () => {
      hooks.clearMock();
      core.store.add({ level: "info", kind: "event", message: "Mock data cleared" });
      haptics.success();
      render();
    },
    "flags-off": () => {
      core.setFlags(window, core.FLAG_DEFAULTS);
      haptics.select();
      render();
    },
    "report-copy": () => {
      ui.report = buildReportText();
      render();
      return copyAndTell(ui.report);
    },
    "report-download": () => downloadReport(buildReportText()),
    "hard-reset": hardReset
  };

  function notifyStorageChanged() {
    try {
      if (typeof hooks.onStorageChanged === "function") hooks.onStorageChanged();
    } catch (error) {
      console.warn("Storage change hook failed", error);
    }
  }

  function deleteStorageKey(id) {
    const [kind, ...rest] = id.split(":");
    const key = rest.join(":");
    const storage = storageOf(kind);
    if (!storage) return;
    confirmAction(tr("devDeleteConfirm", key), () => {
      try { storage.removeItem(key); } catch (error) { /* ignore */ }
      if (key === core.FLAGS_KEY) core.setFlags(window, core.FLAG_DEFAULTS);
      notifyStorageChanged();
      core.store.add({ level: "warn", kind: "event", message: `Storage: removed ${kind}/${key}` });
      if (ui.openKey === id) ui.openKey = null;
      haptics.success();
      render();
    });
  }

  async function sendTest(stateName, platform) {
    await withBusy("test", async () => {
      try {
        await hooks.sendTest(stateName, platform);
        haptics.success();
        hooks.alert(tr("testSent"));
      } catch (error) {
        haptics.error();
        hooks.alert(tr("errorGeneric"));
      }
    });
  }

  openButton.addEventListener("click", open);
  backdrop.addEventListener("click", event => {
    if (event.target === backdrop) close();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && backdrop.classList.contains("show")) close();
  });

  sheet.addEventListener("click", event => {
    const target = event.target;
    if (target.closest("[data-dev-close]")) return close();
    const tab = target.closest("[data-dev-tab]");
    if (tab) {
      ui.tab = tab.dataset.devTab;
      ui.report = "";
      haptics.select();
      sheet.scrollTop = 0;
      return render();
    }
    const filter = target.closest("[data-dev-log-filter]");
    if (filter) {
      ui.logFilter = filter.dataset.devLogFilter;
      haptics.select();
      return render();
    }
    const view = target.closest("[data-dev-store-view]");
    if (view) {
      ui.openKey = ui.openKey === view.dataset.devStoreView ? null : view.dataset.devStoreView;
      return render();
    }
    const del = target.closest("[data-dev-store-del]");
    if (del) return deleteStorageKey(del.dataset.devStoreDel);
    const test = target.closest("[data-dev-test], [data-dev-delivery]");
    if (test && !test.disabled) {
      return sendTest(test.dataset.devTest || "in_lesson", test.dataset.devDelivery || null);
    }
    const action = target.closest("[data-dev-action]");
    if (action && !action.disabled && actions[action.dataset.devAction]) {
      return actions[action.dataset.devAction]();
    }
    return undefined;
  });

  sheet.addEventListener("input", event => {
    if (event.target.matches("[data-dev-log-text]")) {
      ui.logText = event.target.value;
      scheduleLogRender();
    }
  });

  sheet.addEventListener("change", event => {
    const input = event.target.closest("[data-dev-flag]");
    if (!input) return;
    const flags = core.setFlags(window, { ...core.flags, [input.dataset.devFlag]: input.checked });
    core.store.add({ level: "info", kind: "event", message: `Flag ${input.dataset.devFlag}: ${flags[input.dataset.devFlag] ? "on" : "off"}` });
    haptics.select();
    render();
  });

  function refreshLabels() {
    openButton.setAttribute("aria-label", tr("devTitle"));
    openButton.title = tr("devTitle");
    if (backdrop.classList.contains("show")) render();
  }

  /** Called once the server has confirmed admin rights. */
  function enable(stats) {
    enabled = true;
    ui.adminStats = stats || null;
    openButton.hidden = false;
    refreshLabels();
  }

  refreshLabels();
  return { enable, refreshLabels };
}

// "Appearance" sheet: lets the user tailor the Mini App look with a live preview.
// The model, persistence and application live in appearance-core.js (loaded in
// <head>); this module only renders the sheet and wires its controls.

import { tg, haptics, confirmAction } from "./telegram.js";
import { escapeHtml } from "./util.js";

const core = window.SPAppearance;

const THEME_ICONS = { auto: "📱", light: "☀️", dark: "🌙", oled: "⚫" };
const CARD_ICONS = { outline: "▢", shadow: "◼", flat: "▭" };
const DENSITY_ICONS = { compact: "▤", normal: "☰", spacious: "≡" };
const TEXT_ICONS = { small: "A", normal: "A", large: "A" };
const TEXT_ICON_SIZE = { small: 12, normal: 15, large: 19 };

export function initAppearance({ tr }) {
  const backdrop = document.getElementById("appearanceBackdrop");
  const sheet = document.getElementById("appearanceSheet");
  const openButton = document.getElementById("appearanceBtn");
  if (!core || !backdrop || !sheet || !openButton) return { refreshLabels() {}, reload() {} };

  let settings = core.load(window.localStorage);
  syncTelegramChrome(settings);

  function update(patch) {
    settings = core.save(window.localStorage, { ...settings, ...patch });
    core.apply(settings, document);
    syncTelegramChrome(settings);
    haptics.select();
    render();
  }

  function telegramAccent() {
    const color = tg && tg.themeParams && tg.themeParams.button_color;
    return /^#[0-9a-f]{6}$/i.test(color || "") ? color : core.ACCENTS.telegram;
  }

  function segmented(key, icons, labelPrefix, iconStyle) {
    return `<div class="ap-seg" role="radiogroup">${core.OPTIONS[key].map(value => {
      const style = iconStyle ? ` style="${iconStyle(value)}"` : "";
      return `<button type="button" role="radio" aria-checked="${settings[key] === value}" class="${settings[key] === value ? "active" : ""}" data-ap-key="${key}" data-ap-value="${value}">
        <span class="ap-seg-icon"${style}>${icons[value]}</span><span>${escapeHtml(tr(labelPrefix + value))}</span></button>`;
    }).join("")}</div>`;
  }

  function section(icon, titleKey, hintKey, body) {
    return `<section class="ap-section">
      <h4 class="ap-section-title"><span class="ap-icon" aria-hidden="true">${icon}</span>${escapeHtml(tr(titleKey))}</h4>
      <p class="hint">${escapeHtml(tr(hintKey))}</p>
      ${body}
    </section>`;
  }

  function toggle(key, labelKey) {
    return `<label class="toggle-row"><span class="toggle-label">${escapeHtml(tr(labelKey))}</span>
      <span class="switch"><input type="checkbox" data-ap-toggle="${key}"${settings[key] ? " checked" : ""}><i></i></span></label>`;
  }

  function previewCard() {
    const times = settings.showLessonTimes ? `<div class="ap-lesson-time">08:30 – 09:15</div>` : "";
    const hint = settings.showHints ? `<p class="hint">${escapeHtml(tr("apPreviewHint"))}</p>` : "";
    return `<div class="ap-preview" aria-live="polite">
      <div class="ap-preview-label">👀 ${escapeHtml(tr("apPreview"))}</div>
      <div class="card">
        <div class="ap-lesson">
          <span class="ap-lesson-bar"></span>
          <div class="ap-lesson-body">
            ${times}
            <div class="ap-lesson-title">${escapeHtml(tr("apPreviewSubject"))}</div>
            <div class="ap-lesson-meta">${escapeHtml(tr("apPreviewMeta"))}</div>
          </div>
          <span class="switch"><input type="checkbox" checked tabindex="-1" aria-hidden="true"><i></i></span>
        </div>
        ${hint}
        <div class="ap-preview-actions">
          <button type="button" class="btn primary" tabindex="-1">${escapeHtml(tr("apPreviewButton"))}</button>
          <span class="chip active">${escapeHtml(tr("apPreviewChip"))}</span>
        </div>
      </div>
    </div>`;
  }

  function render() {
    const swatches = core.OPTIONS.accent.map(id => {
      const color = id === "telegram" ? telegramAccent() : core.ACCENTS[id];
      const selected = settings.accent === id;
      return `<button type="button" class="ap-swatch${selected ? " selected" : ""}" style="background:${color}"
        data-ap-key="accent" data-ap-value="${id}" aria-pressed="${selected}" aria-label="${escapeHtml(tr("apAccent_" + id))}"
        title="${escapeHtml(tr("apAccent_" + id))}">${selected ? "✓" : ""}</button>`;
    }).join("");

    sheet.innerHTML = `
      <div class="sheet-handle"></div>
      <div class="ap-head">
        <h3 id="appearanceTitle">${escapeHtml(tr("apTitle"))}</h3>
        <button type="button" class="ap-done" data-ap-close>${escapeHtml(tr("apDone"))}</button>
      </div>
      ${previewCard()}
      ${section("🎨", "apAccent", "apAccentHint", `<div class="ap-swatches">${swatches}</div>`)}
      ${section("🌓", "apTheme", "apThemeHint", segmented("theme", THEME_ICONS, "apTheme_"))}
      ${section("🃏", "apCards", "apCardsHint", segmented("cardStyle", CARD_ICONS, "apCard_")
        + `<div style="height:8px"></div>` + segmented("radius", { 8: "◻", 12: "▢", 16: "▢", 22: "◯" }, "apRadius_"))}
      ${section("📐", "apDensity", "apDensityHint", segmented("density", DENSITY_ICONS, "apDensity_"))}
      ${section("🔤", "apText", "apTextHint", segmented("textSize", TEXT_ICONS, "apText_",
        value => `font-size:${TEXT_ICON_SIZE[value]}px;font-weight:800`))}
      ${section("👁", "apDetails", "apDetailsHint", `<div class="ap-toggles">
        ${toggle("showHints", "apShowHints")}
        ${toggle("showStepPills", "apShowPills")}
        ${toggle("showLessonTimes", "apShowTimes")}
        ${toggle("animations", "apAnimations")}
      </div>`)}
      <button type="button" class="btn secondary block ap-reset" data-ap-reset>↺ ${escapeHtml(tr("apReset"))}</button>`;
  }

  function open() {
    render();
    backdrop.classList.remove("hidden");
    requestAnimationFrame(() => backdrop.classList.add("show"));
    backdrop.setAttribute("aria-hidden", "false");
    haptics.tap();
  }

  function close() {
    backdrop.classList.remove("show");
    backdrop.setAttribute("aria-hidden", "true");
    setTimeout(() => {
      if (!backdrop.classList.contains("show")) backdrop.classList.add("hidden");
    }, 200);
  }

  openButton.addEventListener("click", open);
  backdrop.addEventListener("click", event => {
    if (event.target === backdrop) close();
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && backdrop.classList.contains("show")) close();
  });

  sheet.addEventListener("click", event => {
    if (event.target.closest("[data-ap-close]")) {
      close();
      return;
    }
    if (event.target.closest("[data-ap-reset]")) {
      confirmAction(tr("apResetConfirm"), () => {
        settings = core.reset(window.localStorage);
        core.apply(settings, document);
        syncTelegramChrome(settings);
        haptics.success();
        render();
      });
      return;
    }
    const option = event.target.closest("[data-ap-key]");
    if (option && settings[option.dataset.apKey] !== option.dataset.apValue) {
      update({ [option.dataset.apKey]: option.dataset.apValue });
    }
  });

  sheet.addEventListener("change", event => {
    const input = event.target.closest("[data-ap-toggle]");
    if (input) update({ [input.dataset.apToggle]: input.checked });
  });

  function refreshLabels() {
    openButton.setAttribute("aria-label", tr("apTitle"));
    openButton.title = tr("apTitle");
    if (backdrop.classList.contains("show")) render();
  }

  /** Storage changed elsewhere (dev tools): drop the cached copy so it is not written back. */
  function reload() {
    settings = core.reload(window.localStorage, document);
    syncTelegramChrome(settings);
    if (backdrop.classList.contains("show")) render();
  }

  refreshLabels();
  return { refreshLabels, reload };
}

/** Matches the Telegram header/background to a forced theme; "auto" restores the client default. */
function syncTelegramChrome(settings) {
  if (!tg) return;
  const color = core.THEME_PAGE_BG[settings.theme];
  try {
    if (color) {
      tg.setHeaderColor(color);
      tg.setBackgroundColor(color);
    } else {
      tg.setHeaderColor("secondary_bg_color");
      tg.setBackgroundColor("secondary_bg_color");
    }
  } catch (error) {
    // Unsupported on old clients: purely cosmetic.
  }
}

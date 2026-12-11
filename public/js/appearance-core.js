// Mini App appearance settings: model, validation, persistence and application.
// Loaded as a classic (non-module) script in <head> so saved settings are applied
// before <body> renders (no flash of the default look). Also requireable from
// Node for tests. No dependencies, no network.
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) {
    root.SPAppearance = api;
    if (root.document) api.apply(api.load(root.localStorage), root.document);
  }
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  const STORAGE_KEY = "sp_appearance_v1";

  // Saturated shades picked for >= 4.5:1 contrast with white button text.
  // "telegram" keeps the client's own button color (#2481CC by default).
  const ACCENTS = {
    telegram: "#2481CC",
    indigo: "#5856D6",
    purple: "#8944AB",
    pink: "#D6336C",
    red: "#D93A2F",
    orange: "#C2410C",
    green: "#15803D",
    teal: "#0E7490"
  };

  const OPTIONS = {
    accent: Object.keys(ACCENTS),
    theme: ["auto", "light", "dark", "oled"],
    cardStyle: ["outline", "shadow", "flat"],
    radius: ["8", "12", "16", "22"],
    density: ["compact", "normal", "spacious"],
    textSize: ["small", "normal", "large"]
  };

  const DEFAULTS = Object.freeze({
    accent: "telegram",
    theme: "auto",
    cardStyle: "outline",
    radius: "16",
    density: "normal",
    textSize: "normal",
    showHints: true,
    showStepPills: true,
    showLessonTimes: true,
    animations: true
  });

  const BOOLEAN_KEYS = ["showHints", "showStepPills", "showLessonTimes", "animations"];

  // Page background per forced theme, used for the Telegram header color.
  const THEME_PAGE_BG = { light: "#F2F2F7", dark: "#000000", oled: "#000000" };
  const TEXT_SCALE = { small: 0.92, normal: 1, large: 1.1 };

  /** Returns a full, valid settings object; unknown or malformed values fall back to defaults. */
  function normalize(input) {
    const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const result = {};
    Object.keys(OPTIONS).forEach(key => {
      const value = source[key] == null ? "" : String(source[key]);
      result[key] = OPTIONS[key].includes(value) ? value : DEFAULTS[key];
    });
    BOOLEAN_KEYS.forEach(key => {
      result[key] = typeof source[key] === "boolean" ? source[key] : DEFAULTS[key];
    });
    return result;
  }

  function load(storage) {
    try {
      const raw = storage && storage.getItem(STORAGE_KEY);
      return normalize(raw ? JSON.parse(raw) : null);
    } catch (error) {
      // Storage disabled (private mode) or corrupted JSON: use defaults.
      return normalize(null);
    }
  }

  function save(storage, settings) {
    const clean = normalize(settings);
    try {
      if (storage) storage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch (error) {
      // Quota/disabled storage: settings still apply for this session.
    }
    return clean;
  }

  function reset(storage) {
    try {
      if (storage) storage.removeItem(STORAGE_KEY);
    } catch (error) {
      // Ignore: defaults are returned either way.
    }
    return normalize(null);
  }

  /**
   * Re-reads the stored settings and applies them. Used when storage changed
   * behind the Appearance sheet (dev tools inspector), so the page and the
   * sheet's cached copy follow what is actually stored.
   */
  function reload(storage, doc) {
    return apply(load(storage), doc);
  }

  /** Applies settings to <html> via data attributes and CSS variables. */
  function apply(settings, doc) {
    const clean = normalize(settings);
    if (!doc || !doc.documentElement) return clean;
    const html = doc.documentElement;
    html.dataset.spTheme = clean.theme;
    html.dataset.spCard = clean.cardStyle;
    html.dataset.spDensity = clean.density;
    html.dataset.spHints = clean.showHints ? "on" : "off";
    html.dataset.spPills = clean.showStepPills ? "on" : "off";
    html.dataset.spTimes = clean.showLessonTimes ? "on" : "off";
    html.dataset.spMotion = clean.animations ? "on" : "off";
    html.style.setProperty("--card-radius", clean.radius + "px");
    html.style.setProperty("--text-scale", String(TEXT_SCALE[clean.textSize]));
    if (clean.accent === "telegram") {
      html.style.removeProperty("--button");
      html.style.removeProperty("--link");
      html.style.removeProperty("--button-text");
    } else {
      html.style.setProperty("--button", ACCENTS[clean.accent]);
      html.style.setProperty("--link", ACCENTS[clean.accent]);
      html.style.setProperty("--button-text", "#FFFFFF");
    }
    return clean;
  }

  function relativeLuminance(hex) {
    const channels = [1, 3, 5].map(index => parseInt(hex.substr(index, 2), 16) / 255)
      .map(value => (value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)));
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }

  /** WCAG contrast ratio of an accent against white text. */
  function contrastWithWhite(hex) {
    return 1.05 / (relativeLuminance(hex) + 0.05);
  }

  return {
    STORAGE_KEY,
    ACCENTS,
    OPTIONS,
    DEFAULTS,
    THEME_PAGE_BG,
    normalize,
    load,
    save,
    reset,
    reload,
    apply,
    contrastWithWhite
  };
});

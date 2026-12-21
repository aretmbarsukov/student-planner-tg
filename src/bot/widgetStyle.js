"use strict";

// «🎨 Widget look» in the bot: themes, cars, layout, background dim and accent.
// Saves only user_widget_style (src/data/widgetStyles.js); the timetable stays on
// the phone and is never asked again. A linked widget fetches the new look itself.

const { InlineKeyboard } = require("grammy");
const { WEBAPP_URL } = require("../config");
const { langForContext, replaceBotMenu } = require("./ui");
const { escapeHtml } = require("../utils/strings");
const widgetStyles = require("../data/widgetStyles");
const { loadThemePack, CLASSIC_THEME_IDS, catalogIdsOf, sanitizeStyleTweaks } = require("../schedule/themes");

const TEXTS = {
  uk: {
    title: "🎨 <b>Оформлення віджета</b>",
    intro: "Змінюй вигляд скільки завгодно: розклад зберігається і не вводиться заново.",
    current: "Зараз",
    none: "ще не обрано (стиль із конструктора)",
    tabNew: "✨ Нові", tabClassic: "🎨 Класичні", tabAuto: "🏎 Авто / Креслення",
    tabLayout: "🧩 Макет", tabDim: "🌗 Затемнення фону", tabAccent: "🎯 Акцент",
    get: "🔄 Оновити / Отримати віджет", back: "← Назад", menu: "← Меню",
    saved: "✅ Стиль оновлено — твій розклад збережено!",
    same: "Цей стиль уже обрано.",
    pickFirst: "Спершу обери стиль.",
    onlyCatalog: "Макет, затемнення й акцент діють для нових стилів і авто.",
    onlyCars: "Затемнення фону діє для стилів «🏎 Авто / Креслення».",
    getText: "Натисни кнопку один раз на телефоні з віджетом: він під'єднається до бота і далі сам підтягуватиме стиль. Якщо у тебе ще немає віджета, створи його в конструкторі.",
    getButton: "📲 Під'єднати віджет",
    unavailable: "Під'єднання недоступне: сервер без публічної адреси. Застосуй стиль у конструкторі.",
    syncNote: "Віджет оновиться протягом ~30 хв або одразу, коли відкриєш застосунок / скрипт."
  },
  ru: {
    title: "🎨 <b>Оформление виджета</b>",
    intro: "Меняй вид сколько угодно: расписание сохраняется и не вводится заново.",
    current: "Сейчас",
    none: "ещё не выбрано (стиль из конструктора)",
    tabNew: "✨ Новые", tabClassic: "🎨 Классические", tabAuto: "🏎 Авто / Чертежи",
    tabLayout: "🧩 Макет", tabDim: "🌗 Затемнение фона", tabAccent: "🎯 Акцент",
    get: "🔄 Обновить / Получить виджет", back: "← Назад", menu: "← Меню",
    saved: "✅ Стиль обновлён — твоё расписание сохранено!",
    same: "Этот стиль уже выбран.",
    pickFirst: "Сначала выбери стиль.",
    onlyCatalog: "Макет, затемнение и акцент действуют для новых стилей и авто.",
    onlyCars: "Затемнение фона действует для стилей «🏎 Авто / Чертежи».",
    getText: "Нажми кнопку один раз на телефоне с виджетом: он подключится к боту и дальше сам будет подтягивать стиль. Если виджета ещё нет, создай его в конструкторе.",
    getButton: "📲 Подключить виджет",
    unavailable: "Подключение недоступно: у сервера нет публичного адреса. Примени стиль в конструкторе.",
    syncNote: "Виджет обновится в течение ~30 мин или сразу, когда откроешь приложение / скрипт."
  },
  en: {
    title: "🎨 <b>Widget look</b>",
    intro: "Change the look as often as you like: your timetable is kept and never asked again.",
    current: "Now",
    none: "not picked yet (the builder's style)",
    tabNew: "✨ New", tabClassic: "🎨 Classic", tabAuto: "🏎 Cars / Blueprints",
    tabLayout: "🧩 Layout", tabDim: "🌗 Background dim", tabAccent: "🎯 Accent",
    get: "🔄 Update / Get the widget", back: "← Back", menu: "← Menu",
    saved: "✅ Style updated — your timetable is kept!",
    same: "This style is already on.",
    pickFirst: "Pick a style first.",
    onlyCatalog: "Layout, dim and accent work with the new styles and cars.",
    onlyCars: "Background dim works with the “🏎 Cars / Blueprints” styles.",
    getText: "Tap the button once on the phone with the widget: it links to the bot and then fetches the style by itself. No widget yet? Make one in the builder.",
    getButton: "📲 Link the widget",
    unavailable: "Linking is unavailable: the server has no public address. Apply the style in the builder.",
    syncNote: "The widget updates within ~30 min, or at once when you open the app / script."
  },
  es: {
    title: "🎨 <b>Aspecto del widget</b>",
    intro: "Cambia el aspecto cuanto quieras: tu horario se conserva y no se vuelve a pedir.",
    current: "Ahora",
    none: "aún sin elegir (el estilo del editor)",
    tabNew: "✨ Nuevos", tabClassic: "🎨 Clásicos", tabAuto: "🏎 Coches / Planos",
    tabLayout: "🧩 Diseño", tabDim: "🌗 Oscurecer fondo", tabAccent: "🎯 Acento",
    get: "🔄 Actualizar / Obtener widget", back: "← Atrás", menu: "← Menú",
    saved: "✅ Estilo actualizado — ¡tu horario se conserva!",
    same: "Este estilo ya está puesto.",
    pickFirst: "Primero elige un estilo.",
    onlyCatalog: "Diseño, oscurecido y acento funcionan con los estilos nuevos y los coches.",
    onlyCars: "Oscurecer el fondo funciona con los estilos «🏎 Coches / Planos».",
    getText: "Pulsa el botón una vez en el móvil con el widget: se vincula al bot y luego trae el estilo solo. ¿Aún sin widget? Créalo en el editor.",
    getButton: "📲 Vincular el widget",
    unavailable: "No se puede vincular: el servidor no tiene dirección pública. Aplica el estilo en el editor.",
    syncNote: "El widget se actualiza en ~30 min, o al instante al abrir la app / el script."
  }
};

const CLASSIC_NAMES = {
  uk: {
    system: "Автоматична (iOS)", minimal_light: "Мінімальна світла", minimal_dark: "Мінімальна темна",
    oled: "Чистий OLED", swiss_grid: "Швейцарська сітка", aurora: "Aurora Glass", sunset: "Sunset Glass",
    mint: "Mint Breeze", paper: "Теплий папір", sakura: "Сакура", nord: "Північний холод", cyber: "Кібер-неон",
    matrix: "Матриця", rgb_gamer: "RGB геймер", ocean: "Глибокий океан", solaris: "Соляріс",
    latte: "Еспресо лате", light: "Apple Light", dark: "Apple Dark", graphite: "Graphite"
  },
  ru: {
    system: "Автоматическая (iOS)", minimal_light: "Минимальная светлая", minimal_dark: "Минимальная тёмная",
    oled: "Чистый OLED", swiss_grid: "Швейцарская сетка", aurora: "Aurora Glass", sunset: "Sunset Glass",
    mint: "Mint Breeze", paper: "Тёплая бумага", sakura: "Сакура", nord: "Северный холод", cyber: "Кибер-неон",
    matrix: "Матрица", rgb_gamer: "RGB геймер", ocean: "Глубокий океан", solaris: "Солярис",
    latte: "Эспрессо латте", light: "Apple Light", dark: "Apple Dark", graphite: "Graphite"
  },
  en: {
    system: "Automatic (iOS)", minimal_light: "Minimal Light", minimal_dark: "Minimal Dark",
    oled: "Pure OLED", swiss_grid: "Swiss Grid", aurora: "Aurora Glass", sunset: "Sunset Glass",
    mint: "Mint Breeze", paper: "Warm Paper", sakura: "Sakura", nord: "Nordic Frost", cyber: "Cyber Neon",
    matrix: "Matrix", rgb_gamer: "RGB Gamer", ocean: "Deep Ocean", solaris: "Solaris",
    latte: "Espresso Latte", light: "Apple Light", dark: "Apple Dark", graphite: "Graphite"
  },
  es: {
    system: "Automático (iOS)", minimal_light: "Minimal clara", minimal_dark: "Minimal oscura",
    oled: "OLED puro", swiss_grid: "Cuadrícula suiza", aurora: "Aurora Glass", sunset: "Sunset Glass",
    mint: "Brisa menta", paper: "Papel cálido", sakura: "Sakura", nord: "Frío nórdico", cyber: "Neón cyber",
    matrix: "Matrix", rgb_gamer: "RGB gamer", ocean: "Océano profundo", solaris: "Solaris",
    latte: "Latte espresso", light: "Apple Light", dark: "Apple Dark", graphite: "Graphite"
  }
};

const text = (lang, key) => (TEXTS[lang] || TEXTS.uk)[key];
const mark = (on, label) => (on ? `✅ ${label}` : label);

function pack() {
  try {
    return loadThemePack().pack;
  } catch (_error) {
    return { themes: [], bgPresets: [], strings: {} };
  }
}

function packText(lang, key) {
  const strings = pack().strings || {};
  return (strings[lang] && strings[lang][key]) || (strings.uk && strings.uk[key]) || key;
}

function catalogTheme(id) {
  return (pack().themes || []).find(theme => theme && theme.id === id) || null;
}

function themeLabel(lang, id) {
  const theme = catalogTheme(id);
  if (theme) return `${theme.emoji || ""} ${(theme.name && (theme.name[lang] || theme.name.uk)) || id}`.trim();
  return (CLASSIC_NAMES[lang] || CLASSIC_NAMES.uk)[id] || id;
}

const carPresets = () => (Array.isArray(pack().bgPresets) ? pack().bgPresets : []);
const autoThemeId = () => catalogIdsOf("auto")[0] || null;
const isCarStyle = style => Boolean(style && catalogTheme(style.theme) && catalogTheme(style.theme).bgPreset === true);

/** One line about the current look, e.g. "🏎 BMW M5 · Card · Medium". */
function describeStyle(lang, style) {
  if (!style) return text(lang, "none");
  const parts = [];
  if (isCarStyle(style)) {
    const car = carPresets().find(item => item.id === style.tweaks.bgPreset);
    parts.push(`🏎 ${car ? car.name : themeLabel(lang, style.theme)}`);
    parts.push(`${packText(lang, "tw_dim")}: ${packText(lang, `dim_${style.tweaks.bgDim}`)}`);
  } else {
    parts.push(themeLabel(lang, style.theme));
  }
  if (catalogTheme(style.theme)) {
    parts.push(packText(lang, `layout_${style.tweaks.layout}`));
    const accent = style.tweaks.accent === "theme"
      ? packText(lang, isCarStyle(style) ? "tw_accent_car" : "tw_accent_theme")
      : packText(lang, `accent_${style.tweaks.accent}`);
    parts.push(`${packText(lang, "tw_accent")}: ${accent}`);
  }
  return parts.join(" · ");
}

function screenText(lang, style, extra = "") {
  return [
    text(lang, "title"),
    "",
    text(lang, "intro"),
    `${text(lang, "current")}: <b>${escapeHtml(describeStyle(lang, style))}</b>`,
    extra ? `\n${extra}` : ""
  ].join("\n").trim();
}

function homeKeyboard(lang) {
  return new InlineKeyboard()
    .text(text(lang, "tabNew"), "ws:tab:new").text(text(lang, "tabClassic"), "ws:tab:classic").row()
    .text(text(lang, "tabAuto"), "ws:tab:auto").row()
    .text(text(lang, "tabLayout"), "ws:tab:layout").text(text(lang, "tabDim"), "ws:tab:dim").row()
    .text(text(lang, "tabAccent"), "ws:tab:accent").row()
    .text(text(lang, "get"), "ws:get").row()
    .text(text(lang, "menu"), `menu:${lang}`);
}

// Two buttons per row, the chosen one marked.
function grid(keyboard, items) {
  items.forEach((item, index) => {
    keyboard.text(mark(item.on, item.label), item.data);
    if (index % 2 === 1) keyboard.row();
  });
  if (items.length % 2 === 1) keyboard.row();
  return keyboard;
}

function tabKeyboard(lang, tab, style) {
  const keyboard = new InlineKeyboard();
  const tweaks = style ? style.tweaks : sanitizeStyleTweaks({});
  if (tab === "new") {
    grid(keyboard, catalogIdsOf("new").map(id => ({ label: themeLabel(lang, id), data: `ws:t:${id}`, on: style && style.theme === id })));
  } else if (tab === "classic") {
    grid(keyboard, CLASSIC_THEME_IDS.map(id => ({ label: themeLabel(lang, id), data: `ws:t:${id}`, on: style && style.theme === id })));
  } else if (tab === "auto") {
    grid(keyboard, carPresets().map(car => ({
      label: `${car.emoji || "🏎"} ${car.name}`,
      data: `ws:car:${car.id}`,
      on: isCarStyle(style) && tweaks.bgPreset === car.id
    })));
  } else if (tab === "layout") {
    grid(keyboard, ["card", "full"].map(id => ({ label: packText(lang, `layout_${id}`), data: `ws:lay:${id}`, on: style && tweaks.layout === id })));
  } else if (tab === "dim") {
    keyboard.text(mark(style && tweaks.bgDim === "low", packText(lang, "dim_low")), "ws:dim:low")
      .text(mark(style && tweaks.bgDim === "medium", packText(lang, "dim_medium")), "ws:dim:medium")
      .text(mark(style && tweaks.bgDim === "high", packText(lang, "dim_high")), "ws:dim:high").row();
  } else if (tab === "accent") {
    const own = packText(lang, isCarStyle(style) ? "tw_accent_car" : "tw_accent_theme");
    keyboard.text(mark(style && tweaks.accent === "theme", own), "ws:acc:theme").row();
    const accents = Object.keys((pack().tweaks && pack().tweaks.accents) || {});
    grid(keyboard, accents.map(id => ({ label: packText(lang, `accent_${id}`), data: `ws:acc:${id}`, on: style && tweaks.accent === id })));
  }
  return keyboard.text(text(lang, "back"), "ws:home").text(text(lang, "menu"), `menu:${lang}`);
}

const TAB_TITLES = { new: "tabNew", classic: "tabClassic", auto: "tabAuto", layout: "tabLayout", dim: "tabDim", accent: "tabAccent" };

function tabNote(lang, tab, style) {
  if (["layout", "accent"].includes(tab) && style && !catalogTheme(style.theme)) return text(lang, "onlyCatalog");
  if (tab === "dim" && style && !isCarStyle(style)) return text(lang, "onlyCars");
  return "";
}

async function showTab(ctx, lang, tab, style) {
  const note = [`<b>${escapeHtml(text(lang, TAB_TITLES[tab]))}</b>`, tabNote(lang, tab, style)].filter(Boolean).join("\n");
  await replaceBotMenu(ctx, screenText(lang, style, note), { parse_mode: "HTML", reply_markup: tabKeyboard(lang, tab, style) });
}

async function showHome(ctx, lang, style) {
  await replaceBotMenu(ctx, screenText(lang, style), { parse_mode: "HTML", reply_markup: homeKeyboard(lang) });
}

/** The new style for a pressed button, or null when the button is unknown. */
function nextStyle(style, kind, value) {
  const tweaks = style ? { ...style.tweaks } : { ...sanitizeStyleTweaks({}) };
  if (kind === "t") {
    if (![...CLASSIC_THEME_IDS, ...catalogIdsOf("new"), ...catalogIdsOf("auto")].includes(value)) return null;
    return { theme: value, tweaks };
  }
  if (kind === "car") {
    const auto = autoThemeId();
    if (!auto || !carPresets().some(car => car.id === value)) return null;
    return { theme: auto, tweaks: { ...tweaks, bgPreset: value } };
  }
  if (!style) return { pickFirst: true };
  if (kind === "lay" && ["card", "full"].includes(value)) return { theme: style.theme, tweaks: { ...tweaks, layout: value } };
  if (kind === "dim" && ["low", "medium", "high"].includes(value)) return { theme: style.theme, tweaks: { ...tweaks, bgDim: value } };
  if (kind === "acc") {
    const accents = Object.keys((pack().tweaks && pack().tweaks.accents) || {});
    if (value === "theme" || accents.includes(value)) return { theme: style.theme, tweaks: { ...tweaks, accent: value } };
  }
  return null;
}

const TAB_OF = { t: null, car: "auto", lay: "layout", dim: "dim", acc: "accent" };

function styleLinkUrl(token, lang) {
  if (!/^https:\/\//.test(WEBAPP_URL || "")) return null;
  return `${WEBAPP_URL.replace(/\/+$/, "")}/style-link?t=${encodeURIComponent(token)}&lang=${encodeURIComponent(lang)}`;
}

function registerWidgetStyleMenu(bot) {
  const current = ctx => {
    const record = widgetStyles.getWidgetStyle(ctx.from.id);
    return record ? record.style : null;
  };

  bot.callbackQuery("ws:home", async ctx => {
    const lang = langForContext(ctx);
    await ctx.answerCallbackQuery();
    await showHome(ctx, lang, current(ctx));
  });

  bot.callbackQuery(/^ws:tab:(new|classic|auto|layout|dim|accent)$/, async ctx => {
    const lang = langForContext(ctx);
    await ctx.answerCallbackQuery();
    await showTab(ctx, lang, ctx.match[1], current(ctx));
  });

  // One tap saves: the toast confirms that only the look changed.
  bot.callbackQuery(/^ws:(t|car|lay|dim|acc):([a-z0-9_]{1,40})$/, async ctx => {
    const lang = langForContext(ctx);
    const [, kind, value] = ctx.match;
    const before = current(ctx);
    const next = nextStyle(before, kind, value);
    if (!next) {
      await ctx.answerCallbackQuery();
      return;
    }
    if (next.pickFirst) {
      await ctx.answerCallbackQuery({ text: text(lang, "pickFirst") });
      return;
    }
    const result = widgetStyles.saveWidgetStyle(ctx.from.id, next);
    if (!result.ok) {
      await ctx.answerCallbackQuery();
      return;
    }
    await ctx.answerCallbackQuery({ text: text(lang, result.changed ? "saved" : "same") });
    const tab = TAB_OF[kind] || (catalogIdsOf("new").includes(next.theme) ? "new" : "classic");
    await showTab(ctx, lang, tab, result.record.style);
  });

  bot.callbackQuery("ws:get", async ctx => {
    const lang = langForContext(ctx);
    await ctx.answerCallbackQuery();
    const token = widgetStyles.ensureStyleToken(ctx.from.id);
    const url = token ? styleLinkUrl(token, lang) : null;
    const keyboard = new InlineKeyboard();
    if (url) keyboard.url(text(lang, "getButton"), url).row();
    keyboard.text(text(lang, "back"), "ws:home").text(text(lang, "menu"), `menu:${lang}`);
    const body = url ? `${text(lang, "getText")}\n\n${text(lang, "syncNote")}` : text(lang, "unavailable");
    await replaceBotMenu(ctx, `${text(lang, "title")}\n\n${escapeHtml(body)}`, { parse_mode: "HTML", reply_markup: keyboard });
  });
}

module.exports = { registerWidgetStyleMenu, nextStyle, describeStyle, tabKeyboard, homeKeyboard, styleLinkUrl, TEXTS };

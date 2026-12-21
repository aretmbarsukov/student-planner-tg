"use strict";

const { escapeHtml } = require("../utils/strings");

const TEXTS = {
  uk: {
    title: "Оформлення віджета",
    lead: "Під'єднай віджет до бота один раз: далі стиль із меню «🎨 Оформлення віджета» підтягуватиметься сам. Розклад не змінюється і не вводиться заново.",
    ios: "📱 iPhone (Scriptable)",
    android: "🤖 Android",
    note: "На iPhone відкриється Scriptable зі скриптом StudentPlanner. Якщо скрипт називається інакше, перейменуй його на StudentPlanner."
  },
  ru: {
    title: "Оформление виджета",
    lead: "Подключи виджет к боту один раз: дальше стиль из меню «🎨 Оформление виджета» будет подтягиваться сам. Расписание не меняется и не вводится заново.",
    ios: "📱 iPhone (Scriptable)",
    android: "🤖 Android",
    note: "На iPhone откроется Scriptable со скриптом StudentPlanner. Если скрипт называется иначе, переименуй его в StudentPlanner."
  },
  en: {
    title: "Widget look",
    lead: "Link the widget to the bot once: after that the style from “🎨 Widget look” comes over by itself. Your timetable is kept and never asked again.",
    ios: "📱 iPhone (Scriptable)",
    android: "🤖 Android",
    note: "On iPhone this opens the StudentPlanner script in Scriptable. If the script has another name, rename it to StudentPlanner."
  },
  es: {
    title: "Aspecto del widget",
    lead: "Vincula el widget al bot una vez: después el estilo de «🎨 Aspecto del widget» llegará solo. Tu horario se conserva y no se vuelve a pedir.",
    ios: "📱 iPhone (Scriptable)",
    android: "🤖 Android",
    note: "En iPhone se abre el script StudentPlanner en Scriptable. Si el script tiene otro nombre, cámbialo a StudentPlanner."
  }
};

/** The links that hand the style token to the iPhone script and the Android app. */
function styleLinks(token, origin) {
  const t = encodeURIComponent(token);
  return {
    ios: `scriptable:///run/StudentPlanner?styleToken=${t}`,
    android: `studentplanner://style?t=${t}&server=${encodeURIComponent(origin)}`
  };
}

// No script at all: two plain links, so the page needs no nonce.
function renderStyleLinkPage({ token, origin, lang }) {
  const text = TEXTS[lang] || TEXTS.uk;
  const links = styleLinks(token, origin);
  return `<!doctype html>
<html lang="${escapeHtml(TEXTS[lang] ? lang : "uk")}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>Student Planner · ${escapeHtml(text.title)}</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#080A0F;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px;text-align:center}
    .card{max-width:420px;width:100%;background:rgba(20,24,33,.85);border:1px solid rgba(215,220,229,.18);border-radius:22px;padding:24px;box-sizing:border-box}
    a.btn{display:block;margin-top:12px;padding:13px 18px;border-radius:14px;background:#3B82F6;color:#fff;text-decoration:none;font-weight:700;font-size:15px}
    a.sec{background:rgba(255,255,255,.09)}
    p{color:#A3AAB8;font-size:14px;line-height:1.45}
  </style>
</head>
<body>
  <div class="card">
    <h2>🎨 ${escapeHtml(text.title)}</h2>
    <p>${escapeHtml(text.lead)}</p>
    <a class="btn" href="${escapeHtml(links.ios)}">${escapeHtml(text.ios)}</a>
    <a class="btn sec" href="${escapeHtml(links.android)}">${escapeHtml(text.android)}</a>
    <p>${escapeHtml(text.note)}</p>
  </div>
</body>
</html>`;
}

module.exports = { renderStyleLinkPage, styleLinks };

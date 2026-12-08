"use strict";

const { escapeHtml, jsonForInlineScript } = require("../utils/strings");

// Standalone "open schedule / copy JSON" page used by Android deep links.
// `nonce` authorizes exactly one inline script; values are embedded through
// jsonForInlineScript so "</script>" cannot break out.
function renderImportPage({ deepLink, copyText, nonce }) {
  return `<!doctype html>
<html lang="uk">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Student Planner Import</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#0b1020;color:#f5f7ff;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px;text-align:center}
    .card{max-width:420px;width:100%;background:#141b33;border:1px solid rgba(255,255,255,.12);border-radius:22px;padding:24px;box-sizing:border-box}
    a.btn,button.btn{display:block;width:100%;box-sizing:border-box;margin-top:12px;padding:13px 18px;border-radius:14px;border:0;background:#2481cc;color:#fff;text-decoration:none;font-weight:700;font-size:15px;cursor:pointer}
    button.sec{background:rgba(255,255,255,.09);color:#e4e9ff}
    p{color:#b6c0e0;font-size:14px;line-height:1.45}
  </style>
</head>
<body>
  <div class="card">
    <h2>Student Planner</h2>
    <p>Натисни кнопку нижче, щоб відкрити розклад у застосунку одним дотиком.</p>
    <a class="btn" href="${escapeHtml(deepLink)}">Відкрити в Student Planner</a>
    <button class="btn sec" type="button" id="copyBtn">Скопіювати конфігурацію</button>
    <p id="msg"></p>
  </div>
  <script nonce="${nonce}">
    function copyJson() {
      navigator.clipboard.writeText(${jsonForInlineScript(copyText)}).then(() => {
        document.getElementById("msg").textContent = "Скопійовано! Тепер відкрий Student Planner і натисни «Вставити з буфера».";
      }).catch(() => {});
    }
    document.getElementById("copyBtn").addEventListener("click", copyJson);
    window.location.href = ${jsonForInlineScript(deepLink)};
  </script>
</body>
</html>`;
}

module.exports = { renderImportPage };

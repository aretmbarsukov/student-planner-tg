"use strict";

function boundedString(value, maxLength) {
  return String(value == null ? "" : value).slice(0, maxLength);
}

// Embed a value inside a <script> block without allowing "</script>" or
// HTML comment sequences to break out of the JavaScript context.
function jsonForInlineScript(value) {
  return JSON.stringify(value === undefined ? null : value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

module.exports = { boundedString, jsonForInlineScript, escapeHtml };

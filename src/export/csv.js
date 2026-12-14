"use strict";

const { readUsers, visitCount } = require("../data/users");

const CSV_HEADER = [
  "Telegram ID",
  "Username",
  "First name",
  "Last name",
  "Language",
  "Platform",
  "First seen (UTC)",
  "Last seen (UTC)",
  "Configs generated",
  "Visits"
];

function csvTimestamp(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 16).replace("T", " ");
}

function userRow(user) {
  return [
    user.id,
    user.username || "",
    user.firstName || "",
    user.lastName || "",
    user.lang || "",
    user.platform || "",
    csvTimestamp(user.firstSeen),
    csvTimestamp(user.lastSeen),
    Number(user.configsGenerated) || 0,
    visitCount(user)
  ];
}

function csvCell(value) {
  let text = value === undefined || value === null ? "" : String(value);
  // Prevent spreadsheet formula injection (=, +, -, @, tab, CR).
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildUsersCsv(users = readUsers()) {
  const rows = users.map(userRow);
  // BOM keeps Cyrillic readable when Excel opens the file by double-click.
  return `\uFEFF${[CSV_HEADER, ...rows]
    .map(row => row.map(csvCell).join(","))
    .join("\r\n")}\r\n`;
}

module.exports = { CSV_HEADER, userRow, csvCell, buildUsersCsv };

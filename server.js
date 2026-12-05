/**
 * Student Planner — Telegram Bot + Mini App backend
 * RESTORED - please use History to get full file if this is still stub
 * See commit b78711f7680172a3326c34736efc6a727f705954
 */
const express = require("express");
const path = require("path");
const fs = require("fs");
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static(PUBLIC_DIR));
app.get("/health", (_req, res) => res.json({ ok: true }));

// CRITICAL: The full server was lost. To restore:
// 1. Go to GitHub -> server.js -> History
// 2. Open commit b78711f7680172a3326c34736efc6a727f705954
// 3. Copy full server.js content and replace this file

if (require.main === module) {
  app.listen(PORT, "0.0.0.0", () => {
    console.log("Server on port", PORT);
    console.error("WARNING: This is a STUB. Restore full server.js from git history commit b78711f");
  });
}
module.exports = { app };

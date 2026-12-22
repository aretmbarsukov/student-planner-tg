"use strict";

// Sends one message to many chats within Telegram's limits. Nothing here starts
// by itself: an admin confirms each run (src/bot/broadcastStyles.js).
const fs = require("fs");
const path = require("path");
const { saveJsonFile } = require("../utils/jsonFile");

// Telegram allows about 30 messages a second in all; 60 ms keeps well below that.
const DEFAULT_DELAY_MS = 60;
const MAX_ATTEMPTS = 4;
const MAX_RETRY_AFTER_S = 120;
const SAVE_EVERY = 25;

const sleepFor = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * What a failed send means: "retry" after a wait, "blocked" (the person blocked
 * the bot or the chat is gone: no point in trying again) or "failed".
 */
function classifyError(error) {
  const code = Number(error && error.error_code);
  const description = String((error && error.description) || "").toLowerCase();
  if (code === 429) {
    const after = Number(error.parameters && error.parameters.retry_after);
    return { kind: "retry", waitMs: (Number.isFinite(after) && after > 0 ? Math.min(after, MAX_RETRY_AFTER_S) : 5) * 1000 + 250 };
  }
  if (code === 403) return { kind: "blocked" };
  if (code === 400 && /chat not found|user not found|peer_id_invalid|have no rights/.test(description)) return { kind: "blocked" };
  if (code >= 500 || !code) return { kind: "retry", waitMs: null };
  return { kind: "failed" };
}

/** Ids already reached by this campaign, kept so a second run never sends twice. */
function createDeliveryLog(filePath) {
  let ids = new Set();
  try {
    const saved = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (saved && Array.isArray(saved.delivered)) ids = new Set(saved.delivered.map(String));
  } catch (error) {
    if (error.code !== "ENOENT") console.error("Broadcast log unreadable:", error.code || error.name);
  }
  return {
    has: id => ids.has(String(id)),
    add: id => ids.add(String(id)),
    size: () => ids.size,
    save: () => {
      try {
        saveJsonFile(filePath, { delivered: [...ids] });
      } catch (error) {
        console.error("Broadcast log not saved:", error.code || error.name);
      }
    }
  };
}

function deliveryLogPath(dataDir, campaign) {
  if (!/^[a-z0-9_]{1,40}$/.test(campaign)) throw new Error("Invalid campaign id");
  return path.join(dataDir, `broadcast-${campaign}.json`);
}

/**
 * Sends one message, again after a passing failure. Resolves with "sent", "blocked"
 * or "failed". `sleep` also gets whether Telegram itself asked to wait (429).
 */
async function sendToOne({ api, id, text, options, sleep = sleepFor, onRetry = () => {} }) {
  for (let attempt = 1; ; attempt++) {
    try {
      await api.sendMessage(id, text, options);
      return "sent";
    } catch (error) {
      const verdict = classifyError(error);
      if (verdict.kind !== "retry" || attempt === MAX_ATTEMPTS) {
        if (verdict.kind === "blocked") return "blocked";
        console.error("Broadcast send failed:", error.error_code || error.name || "error");
        return "failed";
      }
      onRetry();
      await sleep(verdict.waitMs !== null ? verdict.waitMs : 1000 * 2 ** (attempt - 1), verdict.waitMs !== null);
    }
  }
}

/**
 * Sends message(recipient) to every recipient, one after another.
 * Returns { total, sent, skipped, blocked, failed, retries, ms }.
 */
async function runBroadcast({
  api,
  recipients,
  message,
  log = null,
  delayMs = DEFAULT_DELAY_MS,
  sleep = sleepFor,
  now = Date.now,
  onProgress = null
}) {
  const started = now();
  const report = { total: recipients.length, sent: 0, skipped: 0, blocked: 0, failed: 0, retries: 0, ms: 0 };
  const seen = new Set();
  for (const recipient of recipients) {
    const id = String(recipient.id);
    // The same person twice in the list, or reached by an earlier run.
    if (seen.has(id) || (log && log.has(id))) {
      report.skipped++;
      continue;
    }
    seen.add(id);
    const { text, options } = message(recipient);
    const outcome = await sendToOne({ api, id, text, options, sleep, onRetry: () => { report.retries++; } });
    report[outcome]++;
    if (outcome === "sent" && log) {
      log.add(id);
      if (report.sent % SAVE_EVERY === 0) log.save();
    }
    if (onProgress) onProgress(report);
    await sleep(delayMs);
  }
  if (log) log.save();
  report.ms = now() - started;
  return report;
}

module.exports = { runBroadcast, sendToOne, classifyError, createDeliveryLog, deliveryLogPath, DEFAULT_DELAY_MS };

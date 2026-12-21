"use strict";

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// fetch() with a per-attempt timeout and bounded exponential backoff.
// Retries only network failures, timeouts and transient HTTP statuses; a
// final non-OK response is returned as-is so callers decide how to report it.
async function fetchWithRetry(url, options = {}, {
  retries = 2,
  timeoutMs = 15000,
  baseDelayMs = 500,
  fetchImpl = fetch
} = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await delay(baseDelayMs * 2 ** (attempt - 1));
    try {
      const response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
      if (!RETRYABLE_STATUS.has(response.status) || attempt === retries) return response;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error("Request failed");
}

// How long Telegram asked to wait after a 429 ("Too Many Requests"), in ms;
// 0 when it did not ask. Capped so one answer cannot stall a retry for hours.
function retryAfterMs(error, maxMs = 60000) {
  const seconds = Number(error && error.parameters && error.parameters.retry_after);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, maxMs) : 0;
}

module.exports = { fetchWithRetry, retryAfterMs, RETRYABLE_STATUS };

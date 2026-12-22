// Requests of the Mini App to its server. The same pages run on two hosts: the
// Express server answers plain HTTP, Telegram Serverless only answers calls made
// through the Telegram SDK. Callers get a fetch()-like response from both.

import { tg } from "./telegram.js";
import { timeoutSignal } from "./util.js";

const SERVERLESS_HOST = /\.tgcloud\.ai$/;
const POLL_MS = 1200;

function onServerless() {
  return SERVERLESS_HOST.test(window.location.hostname) && Boolean(tg && tg.Serverless);
}

const toResponse = ({ status, body }) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// Rejects like fetch(): a TypeError without a network, a TimeoutError after the deadline.
function callEndpoint(name, input, deadline) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Object.assign(new Error("The operation timed out."), { name: "TimeoutError" })),
      Math.max(0, deadline - Date.now())
    );
    tg.Serverless.call(name, input, (error, result) => {
      clearTimeout(timer);
      if (!error) resolve(result);
      else if (error.status > 0) resolve({ status: error.status, body: { ok: false, error: error.message } });
      else reject(new TypeError(error.message));
    });
  });
}

async function serverlessFetch(path, { method = "GET", body } = {}, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const url = new URL(path, window.location.origin);
  // The platform sends and checks the signed user itself.
  const { initData: _initData, ...fields } = body ? JSON.parse(body) : {};
  let answer = await callEndpoint("app", {
    method, path: url.pathname, query: Object.fromEntries(url.searchParams), body: fields
  }, deadline);
  // Slow work runs in the background there: ask for its result until it is ready.
  while (answer.status === 202) {
    await new Promise(resolve => setTimeout(resolve, POLL_MS));
    try {
      answer = await callEndpoint("job", { id: answer.body.job }, deadline);
    } catch (error) {
      // A short loss of the network must not hide a delivery that goes on.
      if (!(error instanceof TypeError) || Date.now() >= deadline) throw error;
    }
  }
  return toResponse(answer);
}

/**
 * fetch() that ends after `timeoutMs`, so a stalled network never leaves a page
 * waiting forever.
 */
export function apiFetch(path, options = {}, timeoutMs = 20000) {
  if (!onServerless()) return fetch(path, { ...options, signal: timeoutSignal(timeoutMs) });
  try {
    return serverlessFetch(path, options, timeoutMs);
  } catch (error) {
    return Promise.reject(error);
  }
}

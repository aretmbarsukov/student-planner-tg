// Keeps the builder's draft on this device (at once) and in the person's
// Telegram CloudStorage (a moment later), so an unfinished timetable can be
// continued later or on another phone. Cloud calls have a timeout and a few
// retries; when the cloud is missing or failing, the device copy still works.
import {
  DRAFT_KEYS, MAX_AGE_MS, encodeDraft, decodeDraft, toCloudItems, fromCloudItems,
  chunkKeys, isChunkKey, parseMeta, staleChunkKeys, newest
} from "./draft-core.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createDraftStore({
  storage,
  cloud = null,
  keys = DRAFT_KEYS,
  maxAgeMs = MAX_AGE_MS,
  cloudDelayMs = 1500,
  retryDelaysMs = [1000, 3000],
  timeoutMs = 4000,
  now = () => Date.now()
} = {}) {
  let lastText = null;
  let pending = null;
  let timer = null;
  let chain = Promise.resolve();

  function call(method, ...args) {
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (error, result) => {
        if (done) return;
        done = true;
        clearTimeout(guard);
        if (error) reject(error instanceof Error ? error : new Error(String(error)));
        else resolve(result);
      };
      const guard = setTimeout(() => finish(new Error("CloudStorage timeout")), timeoutMs);
      try {
        cloud[method](...args, finish);
      } catch (error) {
        finish(error);
      }
    });
  }

  function readLocal() {
    try {
      return decodeDraft(storage.getItem(keys.local), now(), maxAgeMs);
    } catch (error) {
      return null;
    }
  }

  async function readCloud() {
    const meta = parseMeta(await call("getItem", keys.meta));
    if (!meta) return null;
    const parts = chunkKeys(meta.n, keys.prefix);
    const result = await call("getItems", parts);
    const values = Array.isArray(result)
      ? Object.fromEntries(parts.map((key, index) => [key, result[index]]))
      : result;
    const text = fromCloudItems(JSON.stringify(meta), values, keys.prefix);
    return text ? decodeDraft(text, now(), maxAgeMs) : null;
  }

  async function writeCloudOnce(items) {
    for (const [key, value] of items.chunks) await call("setItem", key, value);
    // The meta record goes last: a reader never sees it before its parts.
    await call("setItem", keys.meta, items.meta);
    const stale = staleChunkKeys(await call("getKeys"), items.chunks.length, keys.prefix);
    if (stale.length) await call("removeItems", stale);
  }

  async function writeWithRetry(job) {
    const items = toCloudItems(job.text, job.savedAt, keys.prefix);
    if (!items) return false;
    for (let attempt = 0; ; attempt++) {
      try {
        await writeCloudOnce(items);
        return true;
      } catch (error) {
        if (attempt >= retryDelaysMs.length) return false;
        await sleep(retryDelaysMs[attempt]);
        // A newer draft is waiting: that one is written instead.
        if (pending) return false;
      }
    }
  }

  async function removeCloudCopy() {
    const stored = await call("getKeys");
    const ours = (Array.isArray(stored) ? stored : []).filter(key => key === keys.meta || isChunkKey(key, keys.prefix));
    if (ours.length) await call("removeItems", ours);
  }

  function startWrite() {
    timer = null;
    const job = pending;
    pending = null;
    if (job && cloud) chain = chain.then(() => writeWithRetry(job)).catch(() => false);
    return chain;
  }

  return {
    /** Saves at once on the device; returns false when nothing changed. */
    save(draft) {
      const text = encodeDraft(draft);
      if (text === lastText) return false;
      lastText = text;
      try {
        storage.setItem(keys.local, text);
      } catch (error) {
        // Private mode or a full storage: the cloud copy is still tried.
      }
      if (cloud) {
        pending = { text, savedAt: draft.savedAt };
        clearTimeout(timer);
        timer = setTimeout(startWrite, cloudDelayMs);
      }
      return true;
    },

    /** Writes a waiting cloud copy now (before the Mini App is hidden). */
    flush() {
      if (timer) {
        clearTimeout(timer);
        return startWrite();
      }
      return chain;
    },

    /** The newest valid draft from the device or the cloud, or null. */
    async load() {
      const local = readLocal();
      const remote = cloud ? await readCloud().catch(() => null) : null;
      return newest(local, remote);
    },

    clear() {
      clearTimeout(timer);
      timer = null;
      pending = null;
      lastText = null;
      try {
        storage.removeItem(keys.local);
      } catch (error) {
        // Nothing stored on this device.
      }
      if (!cloud) return Promise.resolve();
      // Queued with the writes: after one still running (it would bring the keys
      // back), before any later one (its new draft must stay). Best effort: an
      // old cloud copy is also ignored after two months.
      chain = chain.then(removeCloudCopy).catch(() => false);
      return chain;
    }
  };
}

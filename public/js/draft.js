// Keeps the builder's draft on this device (at once) and in the person's
// Telegram CloudStorage (a moment later), so an unfinished timetable can be
// continued later or on another phone. Cloud calls have a timeout and a few
// retries; when the cloud is missing or failing, the device copy still works.
import {
  LOCAL_KEY, META_KEY, encodeDraft, decodeDraft, toCloudItems, fromCloudItems,
  chunkKeys, parseMeta, staleChunkKeys, newest
} from "./draft-core.js";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createDraftStore({
  storage,
  cloud = null,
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
      return decodeDraft(storage.getItem(LOCAL_KEY), now());
    } catch (error) {
      return null;
    }
  }

  async function readCloud() {
    const meta = parseMeta(await call("getItem", META_KEY));
    if (!meta) return null;
    const keys = chunkKeys(meta.n);
    const result = await call("getItems", keys);
    const values = Array.isArray(result)
      ? Object.fromEntries(keys.map((key, index) => [key, result[index]]))
      : result;
    const text = fromCloudItems(JSON.stringify(meta), values);
    return text ? decodeDraft(text, now()) : null;
  }

  async function writeCloudOnce(items) {
    for (const [key, value] of items.chunks) await call("setItem", key, value);
    // The meta record goes last: a reader never sees it before its parts.
    await call("setItem", META_KEY, items.meta);
    const stale = staleChunkKeys(await call("getKeys"), items.chunks.length);
    if (stale.length) await call("removeItems", stale);
  }

  async function writeWithRetry(job) {
    const items = toCloudItems(job.text, job.savedAt);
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
    const keys = await call("getKeys");
    const ours = (Array.isArray(keys) ? keys : []).filter(key => key === META_KEY || /^draft_\d+$/.test(key));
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
        storage.setItem(LOCAL_KEY, text);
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
        storage.removeItem(LOCAL_KEY);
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

"use strict";

const MAX_WAIT_MS = 5000;

let current = null;

// The backup service reports here that it is loading the saved data.
// `done` resolves to its result, `isReady` tells whether the data is loaded.
function trackRestore(done, isReady) {
  current = done && { done, isReady };
}

// After a sleep the first request arrives before the saved data is back. Waits
// for it, but not forever; resolves to false when it is still missing.
async function waitForRestore(maxWaitMs = MAX_WAIT_MS) {
  if (!current || current.isReady()) return true;
  const { done, isReady } = current;
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(resolve, maxWaitMs, "timeout"); });
  const result = await Promise.race([done, timeout]);
  clearTimeout(timer);
  // A damaged copy will never load, so the local data is all there is.
  return isReady() || result === "invalid";
}

module.exports = { trackRestore, waitForRestore };

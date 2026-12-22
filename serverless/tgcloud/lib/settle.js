// The platform stops a run when its handler returns, and has no timers. The bot's
// code starts work it does not wait for and sleeps between retries, so a run has
// to wait for all requests that are still open and to move short sleeps on itself.

const LONGEST_SLEEP_MS = 5000;
const TICKS = 25;
const IDLE_ROUNDS = 8;

export function createScheduler() {
  const open = new Set();
  const timers = new Map();
  let nextId = 1;

  function track(promise) {
    const settled = Promise.resolve(promise).then(() => {}, () => {});
    open.add(settled);
    settled.then(() => open.delete(settled));
    return promise;
  }

  // Longer timers are for work that runs as a task or a schedule here.
  function setTimeout(run, ms = 0, ...args) {
    const id = nextId++;
    if (ms <= LONGEST_SLEEP_MS) timers.set(id, { ms, run: () => run(...args) });
    return { id, unref() {}, ref() {} };
  }

  function clearTimeout(timer) {
    if (timer) timers.delete(timer.id);
  }

  /** Resolves with the result of `main` once nothing that it has started is left. */
  async function settle(main) {
    let finished = false;
    const result = Promise.resolve(main).finally(() => { finished = true; });
    result.catch(() => {});
    let idle = 0;
    while (idle < IDLE_ROUNDS) {
      for (let i = 0; i < TICKS; i++) await null;
      if (open.size) {
        await Promise.race(open);
        idle = 0;
      } else if (++idle >= IDLE_ROUNDS && timers.size) {
        // Everybody waits for a sleep to end: end the shortest one.
        const [id, timer] = [...timers].sort((a, b) => a[1].ms - b[1].ms)[0];
        timers.delete(id);
        timer.run();
        idle = 0;
      }
    }
    if (!finished) throw new Error('The run waits for something that never comes');
    return result;
  }

  return { track, settle, setTimeout, clearTimeout };
}

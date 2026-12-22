// Phones ask the server on Render for their style and for a shared timetable, so
// it gets every change from here. It may sleep and need a minute to wake up.

const RETRY_DELAYS_S = [45, 60, 120, 300, 900, 1800];

export function createPhoneSync({ kv, fetch, loadModule, addJob, takeJob, enqueue }) {
  const settings = async () => {
    const { PHONES_URL: url, INTERNAL_SYNC_SECRET: secret } = await kv.get('env') || {};
    return url && secret ? { url, secret } : null;
  };

  /** Puts changed styles and new share links in the queue. */
  async function add({ styles, presets }) {
    if (styles.length + presets.length === 0 || !await settings()) return;
    await addJob('sync', { styles, presets, attempt: 0 }, enqueue);
  }

  async function send({ styles, presets }, { url, secret }) {
    const { signSync } = loadModule('src/security/syncSignature.js');
    const body = JSON.stringify({ styles, presets });
    const time = String(Date.now());
    const response = await fetch(`${url}/internal/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Time': time, 'X-Sync-Signature': signSync({ secret, time, body }) },
      body
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  }

  /** Sends one job. The next attempt is planned first: a waking server may outlast this task. */
  async function run({ job }) {
    const input = await takeJob(job);
    const target = input && await settings();
    if (!target) return;
    const delay = RETRY_DELAYS_S[input.attempt];
    const retry = delay ? await addJob('sync', { ...input, attempt: input.attempt + 1 }, enqueue, { delay }) : null;
    try {
      await send(input, target);
    } catch (error) {
      console.warn(`Phone sync: attempt ${input.attempt + 1} failed:`, /^HTTP \d+$/.test(error.message) ? error.message : error.name);
      return;
    }
    if (retry) await takeJob(retry);
  }

  return { add, run };
}

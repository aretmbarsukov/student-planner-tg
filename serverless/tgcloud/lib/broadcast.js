// The style broadcast in batches: one task sends for a while and starts the next.
// Every person is noted before the message goes out, so a run that is cut off is
// continued without sending anything twice.

const STORE = 'broadcast';
const STATE = ['state', 'broadcast'];
const BATCH_MS = 15000;
const BATCH_SIZE = 200;
const STALE_MS = 4 * 60 * 1000;
const PENDING_KEY = 'broadcast:pending';
const PENDING_TTL_S = 60 * 60;

class Pause extends Error {
  constructor(ms) {
    super('Telegram asked to wait');
    this.ms = ms;
  }
}

export const isBroadcastUpdate = update =>
  /^(admin:broadcast_styles$|bcast:)/.test(update.callback_query?.data || '') ||
  /^\/broadcast_styles\b/.test(update.message?.text || '');

export function createBroadcast({ store, kv, withBot, newId }) {
  const readState = () => store.get(...STATE);

  /** Options for registerStyleBroadcast; `save` keeps the open confirmations. */
  async function prepare(enqueue) {
    const [open, rows, state] = await Promise.all([kv.get(PENDING_KEY), store.readAll(STORE), readState()]);
    const pending = new Map(open || []);
    const reached = new Set(rows.filter(row => row.status === 'sent' || row.status === 'sending').map(row => row.id));
    return {
      options: {
        pending,
        makeLog: () => ({ has: id => reached.has(String(id)) }),
        isRunning: () => Boolean(state),
        startRun: async adminChat => {
          // Whoever was not reached last time gets another chance.
          for (const row of rows) if (!reached.has(row.id)) await store.remove(STORE, row.id);
          const run = newId();
          await store.put(...STATE, { run, adminChat, startedAt: Date.now(), beatAt: Date.now(), retries: 0 });
          await enqueue('broadcast', { run });
        }
      },
      save: () => kv.set(PENDING_KEY, [...pending], { ttl: PENDING_TTL_S })
    };
  }

  async function sendOne({ recipient, state, bot, require }) {
    const { styleMessage } = require('src/bot/broadcastStyles.js');
    const { sendToOne } = require('src/services/broadcast.js');
    const id = String(recipient.id);
    if (!await store.claim(STORE, id, { id, run: state.run, status: 'sending' })) return;
    try {
      const status = await sendToOne({
        api: bot.api,
        id,
        ...styleMessage(recipient),
        onRetry: () => { state.retries += 1; },
        // A task cannot sleep: after a limit the next task goes on later.
        sleep: async (ms, isLimit) => { if (isLimit) throw new Pause(ms); }
      });
      await store.put(STORE, id, { id, run: state.run, status });
    } catch (error) {
      if (error instanceof Pause) await store.remove(STORE, id);
      throw error;
    }
  }

  async function finish({ state, bot, require }) {
    // Only one task can remove the state, so the report comes once.
    if (!await store.remove(...STATE)) return;
    const rows = (await store.readAll(STORE)).filter(row => row.run === state.run);
    const count = status => rows.filter(row => row.status === status).length;
    const report = {
      total: state.total,
      skipped: state.skipped,
      sent: count('sent'),
      blocked: count('blocked'),
      failed: count('failed') + count('sending'),
      retries: state.retries,
      ms: Date.now() - state.startedAt
    };
    const { reportText } = require('src/bot/broadcastStyles.js');
    await bot.api.sendMessage(state.adminChat, reportText(report), { parse_mode: 'HTML' });
  }

  /** One batch of the running broadcast. */
  async function runBatch({ run }, enqueue) {
    const state = await readState();
    if (!state || state.run !== run) return;
    await withBot({ userId: state.adminChat, everything: true, limits: {} }, async ({ require, bot }) => {
      const people = require('src/bot/broadcastStyles.js').recipients();
      const known = new Set((await store.readAll(STORE)).map(row => row.id));
      const waiting = people.filter(person => !known.has(String(person.id)));
      if (state.total === undefined) Object.assign(state, { total: people.length, skipped: people.length - waiting.length });

      const until = Date.now() + BATCH_MS;
      let sent = 0;
      let pauseMs = 0;
      try {
        for (const recipient of waiting.slice(0, BATCH_SIZE)) {
          if (Date.now() > until) break;
          await sendOne({ recipient, state, bot, require });
          sent += 1;
        }
      } catch (error) {
        if (!(error instanceof Pause)) throw error;
        pauseMs = error.ms;
      }
      if (sent >= waiting.length) return finish({ state, bot, require });
      await store.put(...STATE, { ...state, beatAt: Date.now() });
      return enqueue('broadcast', { run }, { delay: Math.ceil(pauseMs / 1000) });
    });
  }

  /** Goes on with a broadcast whose task was cut off. */
  async function resume(enqueue) {
    const state = await readState();
    if (!state || Date.now() - state.beatAt < STALE_MS) return;
    await store.put(...STATE, { ...state, beatAt: Date.now() });
    await enqueue('broadcast', { run: state.run });
  }

  /**
   * For people who got the message while the bot ran elsewhere: that log did not
   * move here. Without this they would get it again.
   */
  async function markEveryoneReached() {
    const people = await store.readAll('users');
    for (const { id } of people) await store.claim(STORE, id, { id: String(id), run: 'before', status: 'sent' });
    return people.length;
  }

  return { prepare, runBatch, resume, markEveryoneReached };
}

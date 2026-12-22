// The work that the server does with timers. tasks/tick.js runs it every five
// minutes (tgcloud.jsonc).

const REPORT_KEY = 'report-state';
const MISSED_PAUSE_KEY = 'missed:pause';
const MISSED_PAUSE_S = 60 * 60;
// Each question may take several seconds, and a task has 30.
const MISSED_PER_RUN = 3;
const LEFTOVER_MS = 60 * 60 * 1000;

export function createSchedule({ store, kv, withBot, withAssistant, broadcast, reportPath }) {
  // Tasks run at most once: what a lost one leaves behind holds personal data.
  async function removeLeftovers() {
    for (const name of ['jobs', 'parts']) {
      for (const { id, value } of await store.entries(name)) {
        if (!(Date.now() - value.at < LEFTOVER_MS)) await store.remove(name, id);
      }
    }
  }

  // Gives `work` all records and the time of the last report; without an owner it does not run.
  async function withOwner(work) {
    const saved = await kv.get(REPORT_KEY, { consistent: true });
    const extraFiles = saved ? { [reportPath]: JSON.stringify(saved) } : {};
    return withBot({ userId: 0, everything: true, limits: {}, extraFiles }, async tools => {
      const { memory, require } = tools;
      const { OWNER_ID } = require('src/config.js');
      if (!OWNER_ID) return null;
      const saveReport = async () => {
        if (memory.isWritten(reportPath)) await kv.set(REPORT_KEY, JSON.parse(memory.read(reportPath)));
      };
      const result = await work({ ...tools, ownerId: OWNER_ID, saveReport });
      await saveReport();
      return result;
    });
  }

  // Returns whether questions wait for the AI.
  async function ownerWork() {
    const attempts = new Map(await kv.get('feedback:attempts') || []);
    return withOwner(async ({ require, bot, flush, ownerId, saveReport }) => {
      const always = { api: bot.api, isReady: () => true };
      await require('src/services/dailyReport.js')
        .createDailyReport({ ...always, ownerId: Number(ownerId), onSent: saveReport }).check();
      await saveReport();
      await require('src/services/feedback.js').createFeedbackAsker({
        ...always,
        ownerId,
        attempts,
        save: async () => { await flush(); return true; },
        keepAwake: async () => {}
      }).check();
      if (attempts.size > 0) await kv.set('feedback:attempts', [...attempts], { ttl: 24 * 60 * 60 });

      const { isMissed } = require('src/bot/assistant.js');
      return require('src/config.js').AI_ASSISTANT_ENABLED && require('src/data/inbox.js').listRecords().some(record => isMissed(record));
    });
  }

  /**
   * Merges the pinned copy in the owner's chat into the database and saves the
   * result there: the same file and the same rules as on the server, which reads
   * it after a restart. The first run on a bot therefore takes over its people.
   */
  async function saveBackup() {
    if (!await kv.add('backup:busy', 1, { ttl: 60 })) return;
    try {
      // Changes that come from now on belong to the next copy.
      await kv.delete('backup:due');
      const done = await withOwner(async ({ require, bot, ownerId }) => {
        const backup = require('src/services/usersBackup.js').createUsersBackup({
          api: bot.api, ownerId: Number(ownerId), botId: bot.botInfo.id, retryDelaysMs: [500]
        });
        const result = await backup.start();
        return (result === 'restored' || result === 'empty') && backup.saveNow();
      });
      if (done === false) await kv.set('backup:due', 1);
    } finally {
      await kv.delete('backup:busy');
    }
  }

  async function tick(enqueue) {
    await removeLeftovers();
    await broadcast.resume(enqueue);
    if (await kv.get('backup:due')) await enqueue('backup', {});
    if (await ownerWork() && !await kv.get(MISSED_PAUSE_KEY)) await enqueue('missed', {});
  }

  /** Asks the AI again about questions that it could not answer before. */
  async function answerMissed() {
    if (!await kv.add('missed:busy', 1, { ttl: 60 })) return;
    try {
      const finished = await withAssistant({}, state =>
        withBot({ userId: 0, everything: true, limits: {} }, ({ require, bot, flush, createAssistant }) => {
          const desk = require('src/bot/assistant.js').createQuestionDesk({ assistant: createAssistant(state) });
          // The mark is saved before sending: one lost answer is better than two.
          const sendMessage = async (...args) => { await flush(); return bot.api.sendMessage(...args); };
          return desk.answerMissed({ sendMessage }, MISSED_PER_RUN);
        }));
      if (!finished) await kv.set(MISSED_PAUSE_KEY, 1, { ttl: MISSED_PAUSE_S });
    } finally {
      await kv.delete('missed:busy');
    }
  }

  return { tick, answerMissed, saveBackup };
}

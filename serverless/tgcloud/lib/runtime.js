// Runs one Telegram update through the bot's own code (../src, packed by
// scripts/build.js). Every run gets a fresh copy of the modules, so nothing of one
// person can leak into the run of another. The SDK comes in as arguments.
import { Buffer, crypto, path, createMemoryFs } from './node-shims.js';
import { createScheduler } from './settle.js';
import { createRouter, parseRequest } from './router.js';
import { createPartsDesk } from './json-parts.js';
import { createBroadcast, isBroadcastUpdate } from './broadcast.js';
import { createSchedule } from './schedule.js';
import { createPhoneSync } from './phone-sync.js';

const ROOT = '/app';
const LISTS = { users: 'users.json', styles: 'widget-styles.json', inbox: 'inbox.json', answers: 'answers.json' };
const DAY_S = 24 * 60 * 60;
const SESSION_TTL_S = 30 * DAY_S;
const FILE_URL = /^https:\/\/api\.telegram\.org\/file\/bot[^/]*\/id\/(.+)$/;

// Requests of the Mini App that send files: they run as a task, too.
const SLOW_REQUEST = /^\/api\/(generate|admin\/test)$/;
const LOCK_TTL_S = 60;
const JOB_TTL_S = 10 * 60;
// A task ends after 30 seconds at the latest, so by then the AI has not answered.
const RESCUE_DELAY_S = 45;
const JOB_ID = /^[A-Za-z0-9_-]{22}$/;
// The platform sends the requests, so the code never sees a real token.
const NO_TOKEN = '0:serverless';

// Everything else (files, AI, exports, broadcasts) is too slow for a handler,
// which the platform stops after about 3 seconds.
const QUICK_BUTTON = /^(ws:|lang:|menu:|platform:|prompt:|ai:menu:|fb:(bad|idea|write)$)/;
const QUICK_COMMAND = /^\/(start|help|language)(@\w+)?(\s|$)/;

export function isQuick(update) {
  if (update.callback_query) return QUICK_BUTTON.test(update.callback_query.data || '');
  return QUICK_COMMAND.test(update.message?.text || '');
}

// A text for the AI: neither a command nor a timetable.
const isQuestion = ({ message }) => Boolean(message?.text) && message.chat.type === 'private' &&
  !message.text.startsWith('/') && !message.text.includes('{');

export function createRuntime({ api, store: realStore, kv: realKv, fetch, enqueue: realEnqueue, InputFile, modules, files }) {
  // A run ends when nothing it has started is left, so the scheduler must know of
  // the requests to the database and the queue, too.
  const active = new Set();
  const tracked = call => (...args) => {
    const result = call(...args);
    for (const scheduler of active) scheduler.track(result);
    return result;
  };
  const trackedAll = target => new Proxy({}, { get: (_target, name) => tracked((...args) => target[name](...args)) });
  const store = trackedAll(realStore);
  const kv = trackedAll(realKv);

  // Telegram may send an update again; each one is handled once.
  const isNew = update => kv.add(`update:${update.update_id}`, 1, { ttl: DAY_S });

  async function botInfo() {
    const saved = await kv.get('bot:me');
    if (saved) return saved;
    const me = await api.getMe();
    await kv.set('bot:me', me, { ttl: DAY_S });
    return me;
  }

  // One run's own copy of the code with its globals.
  function load({ env, memory, scheduler, limits, replaced = {} }) {
    const signals = { timeout: () => undefined };
    class AbortController {
      signal = { aborted: false, addEventListener() {}, removeEventListener() {} };
      abort() { this.signal.aborted = true; }
    }

    async function request(url, { signal: _signal, ...options } = {}) {
      const file = FILE_URL.exec(String(url));
      if (file) {
        const bytes = await api.getFileContent(file[1]);
        return { ok: true, status: 200, arrayBuffer: async () => bytes };
      }
      const response = await fetch(String(url), options);
      return {
        ok: response.ok,
        status: response.status,
        headers: response.headers,
        text: () => scheduler.track(response.text()),
        json: () => scheduler.track(response.json()),
        arrayBuffer: () => scheduler.track((async () => {
          const parts = [];
          for await (const part of response.body) parts.push(part);
          return Buffer.concat(parts);
        })())
      };
    }

    const nodeProcess = {
      env,
      version: 'Telegram Serverless',
      platform: 'cloud',
      uptime: () => 0,
      memoryUsage: () => ({ rss: 0, heapUsed: 0, heapTotal: 0 })
    };
    const cache = new Map();
    const provided = {
      fs: memory.fs,
      path,
      crypto,
      vm: {},
      dotenv: { config() {} },
      // Limits must survive the run, unlike the in-memory ones of a server.
      'src/utils/limiter.js': limits,
      ...replaced
    };

    function requireFrom(directory, name) {
      if (provided[name]) return provided[name];
      const base = name.startsWith('.') ? path.join(directory, name).slice(ROOT.length + 1) : name;
      const id = [base, `${base}.js`, `${base}/index.js`].find(item => provided[item] || modules[item]);
      if (!id) throw new Error(`Module ${name} is not packed`);
      if (provided[id]) return provided[id];
      if (cache.has(id)) return cache.get(id).exports;
      const module = { exports: {} };
      cache.set(id, module);
      const folder = path.dirname(`${ROOT}/${id}`);
      modules[id](
        module, module.exports, next => requireFrom(folder, next), folder,
        nodeProcess, Buffer, (...args) => scheduler.track(request(...args)),
        scheduler.setTimeout, scheduler.clearTimeout,
        () => ({ unref() {} }), () => {},
        signals, AbortController, class URL {}, class Blob {}, class Response {}
      );
      return module.exports;
    }
    return name => requireFrom(ROOT, name);
  }

  // Counts a person's recent actions; kept in the saved session of the person.
  function createLimits(saved) {
    let index = 0;
    return {
      createLimiter({ max, windowMs }) {
        const key = `${index++}`;
        const recent = () => (saved[key] || []).filter(time => time > Date.now() - windowMs);
        return {
          isLimited: () => recent().length >= max,
          record() { saved[key] = [...recent(), Date.now()]; }
        };
      }
    };
  }

  function toPlain(value, GrammyFile) {
    if (value instanceof GrammyFile) return new InputFile(value.toRaw(), value.filename || 'file');
    if (Array.isArray(value)) return value.map(item => toPlain(item, GrammyFile));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value)
      .filter(([, item]) => item !== undefined && typeof item !== 'function')
      .map(([key, item]) => [key, toPlain(item, GrammyFile)]));
  }

  // grammY builds the requests, the platform sends them: there is no bot token here.
  function connect(bot, GrammyFile, scheduler, { setsCommands = false } = {}) {
    bot.api.config.use((_previous, method, payload) => scheduler.track((async () => {
      // Set once by tasks/setup.js instead of in every run.
      if (method === 'setMyCommands' && !setsCommands) return { ok: true, result: true };
      if (method === 'getFile') return { ok: true, result: { file_id: payload.file_id, file_path: `id/${payload.file_id}` } };
      try {
        return { ok: true, result: await api[method](toPlain(payload, GrammyFile)) };
      } catch (error) {
        if (!error || !error.code || !error.description) throw error;
        return { ok: false, error_code: error.code, description: error.description, parameters: error.parameters || {} };
      }
    })()));
  }

  async function readLists(userId, everything) {
    const read = name => (everything ? store.readAll(name) : name === 'answers' ? [] : store.readOwn(name, userId));
    const lists = await Promise.all(Object.keys(LISTS).map(read));
    return Object.fromEntries(Object.keys(LISTS).map((name, i) => [name, lists[i]]));
  }

  // Runs `work` with the bot's code and the records it needs, then saves what it
  // has changed. `everything` loads all people's records: for exports, statistics, the AI.
  async function withBot({ userId, everything, limits, replaced, extraFiles = {} }, work) {
    const [lists, me, env] = await Promise.all([readLists(userId, everything), botInfo(), kv.get('env')]);
    const fileOf = name => `${ROOT}/data/${LISTS[name]}`;
    const memory = createMemoryFs({
      ...Object.fromEntries(Object.entries(files).map(([name, text]) => [`${ROOT}/${name}`, text])),
      ...Object.fromEntries(Object.keys(LISTS).map(name => [fileOf(name), JSON.stringify(lists[name])])),
      ...extraFiles
    });
    const scheduler = createScheduler();
    const require = load({ env: { ...env, BOT_TOKEN: NO_TOKEN }, memory, scheduler, limits: createLimits(limits), replaced });
    const { Bot, InputFile: GrammyFile } = require('grammy');
    const bot = new Bot(NO_TOKEN, { botInfo: me });
    connect(bot, GrammyFile, scheduler);
    const changedStyles = new Map();
    async function flush() {
      let changed = 0;
      for (const name of Object.keys(LISTS)) {
        if (!memory.isWritten(fileOf(name))) continue;
        const now = JSON.parse(memory.read(fileOf(name)));
        const records = await store.saveChanges(name, lists[name], now);
        changed += records.length;
        if (name === 'styles') for (const record of records) changedStyles.set(record.id, record);
        lists[name] = now;
      }
      if (changed > 0) await kv.set('backup:due', 1);
    }
    // Without a wait for a free place: the question is asked again later instead.
    const createAssistant = state => {
      const model = require('src/assistant/model.js');
      Object.assign(state, { ...model.createAssistantState(), ...state });
      return model.createAssistant({ state, maxWaitMs: 0, sleep: async () => { throw new Error('No time to wait'); } });
    };
    active.add(scheduler);
    try {
      return await scheduler.settle(work({ require, bot, flush, memory, createAssistant }));
    } finally {
      active.delete(scheduler);
      await flush();
      await phoneSync.add({
        styles: [...changedStyles.values()],
        presets: memory.writtenIn(`${ROOT}/data/presets`).map(file => ({
          id: path.basename(file).replace(/\.json$/, ''), json: memory.read(file)
        }))
      });
    }
  }

  // Reads `keys`, lets `work` change the values and saves the changed ones.
  async function withSaved(keys, work) {
    const saved = await kv.getMany(Object.keys(keys));
    const values = Object.keys(keys).map((_key, i) => copy(saved[i] || {}));
    try {
      return await work(...values);
    } finally {
      for (const [i, [key, ttl]] of Object.entries(keys).entries()) {
        if (JSON.stringify(values[i]) !== JSON.stringify(saved[i] || {})) await kv.set(key, values[i], { ttl });
      }
    }
  }

  // The limits of the AI services count for all people together.
  const withAssistant = (keys, work) => withSaved({ 'ai:state': DAY_S, ...keys }, work);

  const newId = () => crypto.randomBytes(16).toString('base64url');
  const loadModule = name => load({
    env: {}, memory: createMemoryFs({}), scheduler: createScheduler(), limits: createLimits({})
  })(name);
  const parts = createPartsDesk({ store, loadModule });
  const phoneSync = createPhoneSync({
    kv, fetch, loadModule, addJob, takeJob, enqueue: tracked((...args) => realEnqueue(...args))
  });
  const broadcast = createBroadcast({ store, kv, withBot, newId });
  const schedule = createSchedule({ store, kv, withBot, withAssistant, broadcast, reportPath: `${ROOT}/data/report-state.json` });

  // What src/bot/handlers.js keeps in the memory of a server.
  function hostOptions({ require, createAssistant, ai, recent, userId, noAi, broadcastOptions }) {
    const joined = require('src/bot/jsonParts.js').createJsonParts();
    const same = id => String(id) === String(userId);
    return {
      assistant: noAi ? { isEnabled: () => false } : createAssistant(ai),
      memory: { get: id => (same(id) ? recent.items : undefined), set: (id, items) => { if (same(id)) recent.items = items; } },
      // The parts are joined before the run, so whatever arrives here is all there is.
      jsonParts: { add: (...args) => { const part = joined.add(...args); return part?.wait ? { done: args[2] } : part; } },
      broadcast: broadcastOptions
    };
  }

  async function run(update, { everything = false, noAi = false, enqueue } = {}) {
    const event = update.callback_query || update.message;
    if (!event?.from) return;
    const userId = event.from.id;
    const chatId = (event.message || event).chat?.id ?? userId;
    const prepared = enqueue && isBroadcastUpdate(update) ? await broadcast.prepare(enqueue) : null;
    const keys = { [`limits:${userId}`]: DAY_S, [`menu:${chatId}`]: SESSION_TTL_S, [`recent:${userId}`]: DAY_S };
    await withAssistant(keys, (ai, limits, menu, recent) =>
      withBot({ userId, everything, limits }, async ({ require, bot, createAssistant }) => {
        const ui = require('src/bot/ui.js');
        for (const messageId of menu.ids || []) ui.rememberBotMenuMessage(chatId, messageId);
        require('src/bot/handlers.js').registerHandlers(bot, hostOptions({
          require, createAssistant, ai, recent, userId, noAi, broadcastOptions: prepared?.options
        }));
        try {
          await bot.handleUpdate(update).catch(error => bot.errorHandler(error));
        } finally {
          menu.ids = ui.botMenuMessageIds(chatId);
          if (prepared) await prepared.save();
        }
      }));
  }

  // The queue takes 32 KB at most, so it gets a number and the database the input.
  async function addJob(task, input, enqueue, options) {
    const job = newId();
    await store.put('jobs', job, { at: Date.now(), input });
    try {
      await enqueue(task, { job }, options);
    } catch (error) {
      await store.remove('jobs', job);
      throw error;
    }
    return job;
  }

  /** The input of the job, once: a second run of the same job gets null. */
  async function takeJob(job) {
    const saved = await store.get('jobs', String(job));
    return saved && await store.remove('jobs', job) ? saved.input : null;
  }

  // The photos of one album are separate updates, and one answer is enough.
  const isFirstOfAlbum = async ({ message }) => !message?.media_group_id || Boolean(message.document) ||
    kv.add(`album:${message.media_group_id}`, 1, { ttl: DAY_S });

  // A second tap on a slow button while the first one is still at work.
  async function lockButton({ callback_query: query }) {
    if (!query) return { free: true, lock: null };
    const lock = `busy:${query.from.id}:${query.data}`;
    if (await kv.add(lock, 1, { ttl: LOCK_TTL_S })) return { free: true, lock };
    await api.answerCallbackQuery({ callback_query_id: query.id });
    return { free: false, lock: null };
  }

  /** Handles an update at once when that is quick, else in a background task. */
  async function receive(update, enqueue) {
    if (!await isNew(update) || !await isFirstOfAlbum(update)) return;
    if (isQuick(update)) {
      await run(update);
      return;
    }
    const whole = await parts.collect(update, enqueue);
    if (!whole) return;
    const { free, lock } = await lockButton(whole);
    if (!free) return;
    try {
      await addJob('update', { update: whole, lock }, enqueue);
    } catch (error) {
      if (lock) await kv.delete(lock);
      throw error;
    }
  }

  /** The background part of a slow update. */
  async function runUpdateJob({ job }, enqueue) {
    const input = await takeJob(job);
    if (!input) return;
    const { update, lock } = input;
    // The platform may cut a slow AI answer off: then the question goes to the owner.
    const rescue = isQuestion(update) ? await addJob('rescue', { update }, enqueue, { delay: RESCUE_DELAY_S }) : null;
    try {
      await run(update, { everything: true, enqueue });
      if (rescue) await takeJob(rescue);
    } finally {
      if (lock) await kv.delete(lock);
    }
  }

  /** Passes a question on when its own task has not finished. */
  async function rescueQuestion({ job }) {
    const input = await takeJob(job);
    if (input) await run(input.update, { everything: true, noAi: true });
  }

  /** Tells a person that the end of the timetable has not arrived. */
  async function runPartsCheck({ chatId }) {
    const message = await parts.takeExpired(chatId);
    if (!message) return;
    await withBot({ userId: message.from.id, limits: {} }, async ({ require, bot }) => {
      const lang = require('src/bot/ui.js').langForContext({ from: message.from });
      await bot.api.sendMessage(chatId, require('src/i18n.js').tr(lang, 'jsonIncomplete'), { parse_mode: 'HTML' });
    });
  }

  // The per-person version of src/security/rateLimit.js: there are no IP addresses here.
  const createRateLimit = hits => ({
    rateLimit: ({ windowMs, max }) => (req, res, next) => {
      const key = `${req.method} ${req.path}`;
      const now = Date.now();
      if (!hits[key] || hits[key].reset <= now) hits[key] = { count: 0, reset: now + windowMs };
      hits[key].count += 1;
      return hits[key].count > max ? res.status(429).json({ ok: false, error: 'Too many requests' }) : next();
    }
  });

  /** Answers one request of the Mini App with src/web/routes.js: { status, body }. */
  async function handleRequest(request, user) {
    const everything = request.path.startsWith('/api/admin/');
    return withSaved({ [`web-limits:${user.id}`]: DAY_S }, hits => {
      const replaced = {
        // The platform has checked the signature already.
        'src/security/initData.js': { verifyInitData: () => ({ ok: true, user }) },
        'src/security/rateLimit.js': createRateLimit(hits)
      };
      return withBot({ userId: user.id, everything, limits: {}, replaced }, async ({ require, bot }) => {
        const router = createRouter();
        router.app.get('/health', (_req, res) => res.json({ ok: true }));
        require('src/web/routes.js').registerRoutes(router.app, { bot });
        return router.handle(request);
      });
    });
  }

  // Two taps must not send the same thing twice; the server keeps this in its memory.
  const lockOf = (request, user) => `busy:${user.id}:${request.path}`;
  const sendsMessages = request => request.method === 'POST' &&
    (SLOW_REQUEST.test(request.path) || (request.path === '/api/admin/inbox' && request.body.action === 'reply'));
  const busy = { status: 409, body: { ok: false, error: 'busy' } };

  /** One call of the Mini App. Slow work is put in the queue; its answer comes from readJob. */
  async function receiveRequest(input, user, enqueue) {
    const request = parseRequest(input, user);
    if (!request) return { status: 400, body: { ok: false, error: 'Invalid request' } };
    if (!sendsMessages(request)) return handleRequest(request, user);
    const lock = lockOf(request, user);
    if (!await kv.add(lock, 1, { ttl: LOCK_TTL_S })) return busy;
    let queued = false;
    try {
      if (!SLOW_REQUEST.test(request.path)) return await handleRequest(request, user);
      const job = await addJob('request', { request, user }, enqueue);
      queued = true;
      return { status: 202, body: { ok: true, job } };
    } finally {
      if (!queued) await kv.delete(lock);
    }
  }

  /** The background part of a slow request. */
  async function runRequestJob({ job }) {
    const input = await takeJob(job);
    if (!input) return;
    const { request, user } = input;
    let answer = { status: 500, body: { ok: false, error: 'Internal error' } };
    try {
      answer = await handleRequest(request, user);
    } finally {
      await kv.set(`job:${job}`, { userId: user.id, answer }, { ttl: JOB_TTL_S });
      await kv.delete(lockOf(request, user));
    }
  }

  /** The answer of a slow request, or 202 while it is not ready. */
  async function readJob(input, user) {
    const id = String(input?.id || '');
    if (!JOB_ID.test(id)) return { status: 400, body: { ok: false, error: 'Invalid request' } };
    const saved = await kv.get(`job:${id}`);
    return saved && saved.userId === user.id ? saved.answer : { status: 202, body: { ok: true, job: id } };
  }

  /** Once after a deploy: the list of commands in Telegram. */
  async function setCommands() {
    const scheduler = createScheduler();
    const memory = createMemoryFs(Object.fromEntries(Object.entries(files).map(([name, text]) => [`${ROOT}/${name}`, text])));
    const require = load({ env: await kv.get('env') || {}, memory, scheduler, limits: createLimits({}) });
    const { Bot, InputFile: GrammyFile } = require('grammy');
    const bot = new Bot(NO_TOKEN, { botInfo: await botInfo() });
    connect(bot, GrammyFile, scheduler, { setsCommands: true });
    await scheduler.settle((async () => require('src/bot/handlers.js').registerHandlers(bot))());
  }

  const withQueue = work => (input, enqueue) => work(input, tracked(enqueue));
  return {
    run, receive, runUpdateJob: withQueue(runUpdateJob), rescueQuestion, runPartsCheck, setCommands,
    receiveRequest, runRequestJob, readJob,
    runBroadcastBatch: withQueue(broadcast.runBatch),
    tick: schedule.tick,
    answerMissed: schedule.answerMissed,
    saveBackup: schedule.saveBackup,
    runPhoneSync: phoneSync.run,
    markEveryoneReached: broadcast.markEveryoneReached
  };
}

const copy = value => JSON.parse(JSON.stringify(value));

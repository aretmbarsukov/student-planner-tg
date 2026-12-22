// Connects the runtime to the platform.
import { api, db, fetch, InputFile, kv, tasks } from 'sdk';
import { modules } from './generated/app.js';
import { files } from './generated/files.js';
import { createRuntime } from './runtime.js';
import { createStore } from './store.js';

export const enqueue = (task, input, options) => tasks.enqueue(task, input, options);

export const createBotRuntime = (extraFiles = {}) => createRuntime({
  api, kv, fetch, enqueue, InputFile, modules, store: createStore(db), files: { ...files, ...extraFiles }
});

export const receive = update => createBotRuntime().receive(update, enqueue);

/** Answers a request of the Mini App, or starts a background task for it. */
export const receiveRequest = (input, user) => createBotRuntime().receiveRequest(input, user, enqueue);

// Every five minutes: the daily report, the feedback question, unfinished work.
import { createBotRuntime, enqueue } from '../lib/bot.js';

export default () => createBotRuntime().tick(enqueue);

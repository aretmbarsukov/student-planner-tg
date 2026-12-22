// The Mini App asks here for the result of a request that runs in the background.
import { createBotRuntime } from '../lib/bot.js';

export default (input, ctx) => createBotRuntime().readJob(input, ctx.initData.user);

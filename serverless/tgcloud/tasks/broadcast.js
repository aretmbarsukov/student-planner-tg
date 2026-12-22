// One batch of a broadcast that an admin has confirmed.
import { createBotRuntime, enqueue } from '../lib/bot.js';

export default input => createBotRuntime().runBroadcastBatch(input, enqueue);

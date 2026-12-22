// Updates that need more than the 3 seconds of a handler: files, AI, exports.
import { createBotRuntime, enqueue } from '../lib/bot.js';
import { files } from '../lib/generated/template.js';

export default input => createBotRuntime(files).runUpdateJob(input, enqueue);

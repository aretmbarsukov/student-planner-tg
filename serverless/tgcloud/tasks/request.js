// Requests of the Mini App that send files: a new widget and the admin's tests.
import { createBotRuntime } from '../lib/bot.js';
import { files } from '../lib/generated/template.js';

export default input => createBotRuntime(files).runRequestJob(input);

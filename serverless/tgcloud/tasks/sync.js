// Changed styles and new share links for the server that phones ask.
import { createBotRuntime } from '../lib/bot.js';

export default input => createBotRuntime().runPhoneSync(input);

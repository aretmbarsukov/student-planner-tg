// The saved copy in the owner's chat: for the server on Render and for a way back.
import { createBotRuntime } from '../lib/bot.js';

export default () => createBotRuntime().saveBackup();

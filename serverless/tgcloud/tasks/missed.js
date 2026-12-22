// Questions that the AI could not answer before.
import { createBotRuntime } from '../lib/bot.js';

export default () => createBotRuntime().answerMissed();

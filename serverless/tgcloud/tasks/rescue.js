// Runs after a question whose own task was cut off (lib/runtime.js).
import { createBotRuntime } from '../lib/bot.js';

export default input => createBotRuntime().rescueQuestion(input);

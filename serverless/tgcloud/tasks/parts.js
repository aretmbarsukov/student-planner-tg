// The end of a timetable sent in several messages has had its time to arrive.
import { createBotRuntime } from '../lib/bot.js';

export default input => createBotRuntime().runPartsCheck(input);

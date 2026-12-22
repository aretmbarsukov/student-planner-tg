// Run by hand once, after the people have been taken over from the server, when
// "12 new styles" was already sent from there: npx tgcloud run tasks/broadcast_reached
import { createBotRuntime } from '../lib/bot.js';

export default async () => {
  console.log(`Marked as reached: ${await createBotRuntime().markEveryoneReached()}`);
};

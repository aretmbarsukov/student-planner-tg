import { receive } from '../lib/bot.js';

export default (_message, ctx) => receive(ctx.update);

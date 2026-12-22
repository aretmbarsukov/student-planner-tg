import { receive } from '../lib/bot.js';

export default (_query, ctx) => receive(ctx.update);

// All requests of the Mini App (public/js/api.js), answered by src/web/routes.js.
import { receiveRequest } from '../lib/bot.js';

export default (input, ctx) => receiveRequest(input, ctx.initData.user);

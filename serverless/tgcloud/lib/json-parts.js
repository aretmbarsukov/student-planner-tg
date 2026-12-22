// A long timetable arrives in several messages, and each of them is a run of its
// own here: the parts wait in the database until src/bot/jsonParts.js, which
// decides what belongs together, has the whole JSON.

const STORE = 'parts';
const WAIT_MS = 8000;
const CHECK_DELAY_S = 9;
const FRESH_MS = 60 * 1000;

export function createPartsDesk({ store, loadModule }) {
  const recentParts = async chatId => (await store.readOwn(STORE, chatId))
    .filter(part => Date.now() - part.at < FRESH_MS)
    .sort((a, b) => a.message.message_id - b.message.message_id);

  function join(messages) {
    const parts = loadModule('src/bot/jsonParts.js').createJsonParts();
    let result = null;
    for (const { chat, message_id: id, text } of messages) result = parts.add(chat.id, id, text);
    return result;
  }

  /**
   * The update to handle now: the same one, or one with the whole JSON in it.
   * null while parts are missing.
   */
  async function collect(update, enqueue) {
    const { message } = update;
    if (!message?.text || message.text.startsWith('/')) return update;
    const chatId = message.chat.id;
    if ((await recentParts(chatId)).length === 0 && !join([message])?.wait) return update;

    await store.put(STORE, `${chatId}-${message.message_id}`, { at: Date.now(), message });
    const result = join((await recentParts(chatId)).map(part => part.message));
    if (result?.wait) {
      await enqueue('parts', { chatId }, { delay: CHECK_DELAY_S });
      return null;
    }
    // Two last parts may both see the whole text: the one that removes it goes on.
    if (await store.removeOwn(STORE, chatId) === 0) return null;
    return result ? { ...update, message: { ...message, text: result.done } } : update;
  }

  /** The first message of a JSON whose end has not come, once; null otherwise. */
  async function takeExpired(chatId) {
    const parts = await store.readOwn(STORE, chatId);
    if (parts.length === 0 || parts.some(part => Date.now() - part.at < WAIT_MS)) return null;
    return await store.removeOwn(STORE, chatId) > 0 ? parts[0].message : null;
  }

  return { collect, takeExpired };
}

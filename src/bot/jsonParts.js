"use strict";

// Telegram cuts a message longer than 4096 characters into several messages, and
// a schedule pasted from ChatGPT is often longer. The parts sent in one chat are
// joined here until every { and [ of the JSON is closed again.

const WAIT_MS = 8000;
// Telegram cuts near its 4096-character limit, so a shorter text is a whole
// message: when its JSON is broken, the person hears it at once.
const MIN_CUT_PART = 3000;
const MAX_PARTS = 12;
const MAX_CHARS = 60000;
const MAX_CHATS = 200;

// Counts the brackets still open after the first "{" of the text, ignoring the
// brackets inside strings, and tells whether the text ends inside a string.
function scan(text) {
  const start = text.indexOf("{");
  if (start === -1) return { started: false, depth: 0, inString: false };
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
    } else if (char === "\"") {
      inString = true;
    } else if (char === "{" || char === "[") {
      depth++;
    } else if (char === "}" || char === "]") {
      depth--;
    }
  }
  return { started: true, depth, inString };
}

// The end of a cut JSON without its "{": it starts with a quote or a bracket and
// has a "key": pair. Questions with quotes do not look like this.
function looksLikeJsonTail(text) {
  return /^\s*["\]},[]/.test(text) && /"\s*:/.test(text);
}

function createJsonParts({ waitMs = WAIT_MS, onTimeout = () => {} } = {}) {
  const chats = new Map();

  function remove(chatId) {
    const entry = chats.get(chatId);
    if (!entry) return null;
    clearTimeout(entry.timer);
    chats.delete(chatId);
    return entry;
  }

  function joined(entry) {
    const texts = [...entry.parts].sort((a, b) => a[0] - b[0]).map(([, text]) => text);
    let text = texts[0];
    for (const next of texts.slice(1)) {
      // A cut inside a string most likely dropped the space it was made at.
      text += scan(text).inString ? " " : "\n";
      text += next;
    }
    return text;
  }

  // Returns null when the text is not part of a JSON, { wait: true } while parts
  // are missing, and { done: text } with the whole JSON once it is complete.
  function add(chatId, messageId, text, context = {}) {
    let entry = chats.get(chatId);
    if (!entry) {
      const state = scan(text);
      if (state.started && (state.depth <= 0 || text.length < MIN_CUT_PART)) return { done: text };
      if (!state.started && !looksLikeJsonTail(text)) return null;
      if (chats.size >= MAX_CHATS) remove(chats.keys().next().value);
      entry = { parts: new Map(), chars: 0, timer: null, context };
      chats.set(chatId, entry);
    }
    entry.parts.set(Number(messageId), text);
    entry.chars += text.length;
    const all = joined(entry);
    const state = scan(all);
    // Too many parts: give up and let the parser report the error as usual.
    if ((state.started && state.depth <= 0) || entry.parts.size >= MAX_PARTS || entry.chars >= MAX_CHARS) {
      remove(chatId);
      return { done: all };
    }
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      const expired = remove(chatId);
      if (expired) onTimeout(chatId, expired.context);
    }, waitMs);
    if (typeof entry.timer.unref === "function") entry.timer.unref();
    return { wait: true };
  }

  return { add, pending: chatId => chats.has(chatId) };
}

module.exports = { createJsonParts };

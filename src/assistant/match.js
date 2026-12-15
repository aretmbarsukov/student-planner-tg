"use strict";

// Finds the ready answers that mean the same as a question, even when it is
// written with typos, with another ending of a word, with Russian spelling
// instead of Ukrainian, or in Latin letters instead of Cyrillic ones.

const CYRILLIC = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", є: "e", ж: "zh", з: "z", и: "i", і: "i",
  й: "i", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "u", я: "a"
};
// Latin letters that are written differently but sound the same.
const LATIN = [[/ph/g, "f"], [/ck/g, "k"], [/c(?=[eiy])/g, "s"], [/c/g, "k"], [/q/g, "k"], [/w/g, "v"], [/x/g, "ks"], [/y/g, "i"]];
// Words that appear in every kind of question, greetings and thanks: they tell
// nothing about the topic.
const STOP_WORDS = new Set([
  "привіт", "привет", "вітаю", "здравствуйте", "здрасте", "hello", "hola", "дякую", "спасибі", "спасибо", "thanks",
  "thank", "gracias", "підкажіть", "подскажите", "допоможіть", "помогите", "help", "ayuda", "скажи", "скажіть",
  "хто", "кто", "who", "quien", "где", "куди", "куда", "where", "donde", "скільки", "сколько", "much", "many", "cuanto",
  "яка", "яке", "какая", "какое", "каким", "про", "about", "sobre", "він", "вона", "вони", "воно", "она", "они", "оно",
  "they", "she", "him", "her", "ella", "хочу", "можу", "могу", "want", "quiero", "зробити", "сделать", "робити", "делать",
  "буде", "будет", "will", "все", "всё", "усе", "всі", "дуже", "очень", "very", "muy", "просто", "дела", "справи", "ok", "окей",
  "сьогодні", "сегодня", "today", "hoy", "большое", "велике", "much", "це", "цей", "ця", "ці", "цього", "этот", "эта", "эти", "этого", "тот",
  "як", "как", "що", "что", "чому", "почему", "это", "або", "или", "мене", "мені", "меня", "мне", "мой", "мій", "моя",
  "моє", "мое", "тебе", "есть", "его", "її", "так", "там", "тут", "вже", "уже", "ещё", "ще", "еще", "будь", "ласка",
  "пожалуйста", "можна", "можно", "треба", "надо", "нужно", "the", "and", "for", "how", "what", "why", "can", "you",
  "your", "with", "this", "that", "not", "are", "does", "have", "que", "como", "por", "para", "una", "los", "las",
  "del", "con", "mis", "puedo", "есть", "які", "какие", "який", "какой", "якщо", "если", "коли", "когда"
].map(word => normalize(word)));

const MIN_WORD_LENGTH = 3;
const MAX_QUESTION_WORDS = 60;
// From this similarity two words count as the same word.
const WORD_MATCH = 0.6;
// Two words that differ by a typo must still be mostly the same.
const TYPO_MATCH = 0.8;
const MIN_SCORE = 1.2;
// An item fits only when it answers a fair part of the main words of the
// question, not one word of a question about something else. Only the main
// words count, so that a long message with many other words still fits.
const MIN_COVERAGE = 0.4;
const MAIN_WORDS = 3;
// A rare word of the question, found in the item as it is or with a typo,
// is enough by itself: a phone brand, "Auto Blocker", "PDF".
const RARE_SHARE = 0.05;
// A word that no item has: it may be about something else, or just filler.
const UNKNOWN_WORD_SHARE = 0.7;

function normalize(word) {
  let text = word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  for (const [pattern, replacement] of LATIN) text = text.replace(pattern, replacement);
  text = [...text].map(letter => CYRILLIC[letter] ?? letter).join("");
  return text.replace(/(.)\1+/g, "$1");
}

// The words of a text that can carry its meaning, normalized and without repeats.
function wordsOf(text) {
  const words = String(text ?? "").match(/[\p{L}\p{N}]+/gu) || [];
  const result = [];
  for (const raw of words) {
    const word = normalize(raw);
    if (word.length >= MIN_WORD_LENGTH && !STOP_WORDS.has(word) && !result.includes(word)) result.push(word);
  }
  return result;
}

function trigrams(word) {
  const padded = ` ${word} `;
  const grams = new Set();
  for (let i = 0; i + 3 <= padded.length; i++) grams.add(padded.slice(i, i + 3));
  return grams;
}

function dice(a, b) {
  let common = 0;
  for (const gram of a.grams) if (b.grams.has(gram)) common += 1;
  return (2 * common) / (a.grams.size + b.grams.size);
}

// Another ending of the same word: "встановити" and "встановлюється".
function sharedBeginning(a, b) {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) length += 1;
  return length >= 5 ? Math.min(0.9, length / Math.min(a.length, b.length)) : 0;
}

// Typos: a letter missing, added, replaced, or two letters swapped; one in a
// short word, two in a longer one.
function editSimilarity(a, b) {
  const shorter = Math.min(a.length, b.length);
  const allowed = shorter >= 6 ? 2 : 1;
  if (Math.abs(a.length - b.length) > allowed || shorter < 4) return 0;
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    rows[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  const distance = rows[a.length][b.length];
  const value = 1 - distance / Math.max(a.length, b.length);
  return distance > allowed || value < TYPO_MATCH ? 0 : value;
}

function similarity(a, b) {
  if (a.text === b.text) return 1;
  return Math.max(dice(a, b), sharedBeginning(a.text, b.text), editSimilarity(a.text, b.text));
}

const entry = text => ({ text, grams: trigrams(text) });

// The asked words with their weight: the earlier question counts half.
function askedWords(question, context) {
  const asked = new Map();
  for (const word of wordsOf(context).slice(0, MAX_QUESTION_WORDS)) asked.set(word, 0.5);
  for (const word of wordsOf(question).slice(0, MAX_QUESTION_WORDS)) asked.set(word, 1);
  return [...asked].map(([text, weight]) => ({ ...entry(text), weight }));
}

// Returns [{ item, score }], best first, without the items that do not fit.
// Rare words weigh more than words found in many items. Of two items that fit
// as well, the one with fewer words that were not asked about comes first: the
// general answer before one about a phone that was not named.
function rankByMeaning(question, items, { textOf, context = "", min = MIN_SCORE, weightOf = () => 1 }) {
  const documents = items.map(item => new Set(wordsOf(textOf(item))));
  const frequency = new Map();
  for (const words of documents) for (const word of words) frequency.set(word, (frequency.get(word) || 0) + 1);
  const vocabulary = [...frequency.keys()].map(entry);
  const rarity = word => Math.log(1 + items.length / frequency.get(word));
  const unknownWeight = Math.log(1 + items.length) * UNKNOWN_WORD_SHARE;
  const isRare = word => word.length >= 4 && frequency.get(word) <= Math.max(1, items.length * RARE_SHARE);

  const potentials = [];
  const matches = askedWords(question, context).map(asked => {
    const close = [];
    let top = 0;
    for (const known of vocabulary) {
      const value = similarity(asked, known);
      if (value < WORD_MATCH) continue;
      const weighted = value * rarity(known.text);
      close.push([known.text, weighted, asked.weight === 1 && value >= TYPO_MATCH && isRare(known.text)]);
      top = Math.max(top, weighted);
    }
    potentials.push(asked.weight * (top || unknownWeight));
    return { weight: asked.weight, close };
  });
  const possible = potentials.sort((a, b) => b - a).slice(0, MAIN_WORDS).reduce((sum, value) => sum + value, 0);

  return items
    .map((item, index) => {
      const words = documents[index];
      const found = new Set();
      let score = 0;
      let rare = false;
      for (const { weight, close } of matches) {
        let best = 0;
        let bestWord = null;
        for (const [word, value, isRareMatch] of close) {
          if (!words.has(word)) continue;
          if (value > best) [best, bestWord] = [value, word];
          rare ||= isRareMatch;
        }
        score += weight * best;
        if (bestWord) found.add(bestWord);
      }
      const covered = rare || (possible > 0 && score / possible >= MIN_COVERAGE);
      const total = [...words].reduce((sum, word) => sum + rarity(word), 0);
      const share = total > 0 ? [...found].reduce((sum, word) => sum + rarity(word), 0) / total : 0;
      const final = covered ? score * weightOf(item) : 0;
      return { item, score: final, order: final * (1 + share) };
    })
    .filter(result => result.score >= min)
    .sort((a, b) => b.order - a.order)
    .map(({ item, score }) => ({ item, score }));
}

module.exports = { rankByMeaning, wordsOf, MIN_SCORE };

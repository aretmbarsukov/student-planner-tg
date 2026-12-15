"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { rankByMeaning, wordsOf } = require("../src/assistant/match");

const ITEMS = [
  { id: "samsung", text: "Samsung блокує встановлення, самсунг, samsung, auto blocker, автоблокувальник, установить, устанавливается" },
  { id: "xiaomi", text: "Xiaomi віджет запізнюється, сяомі, ксиоми, xiaomi, redmi, poco, віджет, виджет, widget, обновляется, оновлюється" },
  { id: "widget", text: "Віджет не оновлюється, віджет, виджет, widget, обновляется, оновлюється, refresh" },
  { id: "photo", text: "Фото на фоні віджета, фон, фото, картинка, background, photo, віджет, виджет, widget" },
  { id: "weeks", text: "Чисельник і знаменник, чисельник, знаменник, числитель, знаменатель, верхняя неделя, нижняя неделя, week 1, week 2" }
];
const textOf = item => item.text;
const ranked = (question, options = {}) => rankByMeaning(question, ITEMS, { textOf, min: 0.5, ...options }).map(result => result.item.id);
const first = (question, options) => ranked(question, options)[0];

test("Cyrillic and Latin spellings of a word are the same word", () => {
  assert.deepEqual(wordsOf("Самсунг"), wordsOf("samsung"));
  assert.deepEqual(wordsOf("віджет"), wordsOf("виджет"));
  assert.deepEqual(wordsOf("встановлюється"), wordsOf("встановлюеться"));
  assert.deepEqual(wordsOf("instalación"), wordsOf("instalacion"));
});

test("a question with typos still finds its answer", () => {
  assert.equal(first("не устанавливаетса на самсунге"), "samsung");
  assert.equal(first("смасунг не дает поставить"), "samsung", "two letters swapped");
  assert.equal(first("сасунг блокирует"), "samsung", "a letter missing");
  assert.equal(first("виджет на ксиоми опаздывает"), "xiaomi");
  assert.equal(first("як поставити фотку на фон"), "photo");
  assert.equal(first("у нас числитель и знаменатль"), "weeks");
});

test("the most specific answer comes before a general one", () => {
  assert.equal(first("віджет не оновлюється на xiaomi redmi"), "xiaomi");
  assert.equal(first("віджет не оновлюється на техно"), "widget", "a phone without its own answer gets the general one");
});

test("one shared word is not enough when the rest is about something else", () => {
  assert.deepEqual(ranked("яка столиця франції"), [], "a typo of two letters in a short word is another word");
  assert.deepEqual(ranked("покажи кота і собаку з інтернету"), []);
  assert.deepEqual(ranked("привіт, дякую"), []);
});

test("a question about something else finds nothing", () => {
  assert.deepEqual(ranked("розв'яжи рівняння з математики"), []);
  assert.deepEqual(ranked(""), []);
  assert.deepEqual(ranked("як?"), []);
});

test("the previous question helps with a short follow-up", () => {
  assert.deepEqual(ranked("а на самсунгу?").slice(0, 1), ["samsung"]);
  assert.equal(first("а як там?", { context: "не встановлюється на самсунгу" }), "samsung");
});

test("very long questions are handled quickly", () => {
  const many = Array.from({ length: 160 }, (_, i) => ({ id: String(i), text: `Тема ${i} ${"слово".repeat(1)}${i} віджет фон фото налаштування встановлення` }));
  const started = Date.now();
  rankByMeaning("я".repeat(5) + " віджет не оновлюється ".repeat(80), many, { textOf, min: 0.5 });
  assert.ok(Date.now() - started < 1500, `took ${Date.now() - started} ms`);
});

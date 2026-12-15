"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createJsonParts } = require("../src/bot/jsonParts");
const { extractJson } = require("../src/schedule/generator");

// A schedule as ChatGPT writes it: pretty-printed and longer than one Telegram message.
const SUBJECTS = ["Українська мова", "Українська література", "Зарубіжна література", "Англійська мова",
  "Алгебра", "Геометрія", "Історія України", "Всесвітня історія", "Біологія", "Хімія", "Фізика", "Географія",
  "Інформатика", "Фізична культура", "Мистецтво", "Основи здоров'я", "Правознавство"];
const SCHEDULE = {
  profile: { group: "10-А", institution: "Ліцей №1", defaultRoom: "204" },
  schedule: {
    activeDays: [1, 2, 3, 4, 5],
    slots: Array.from({ length: 8 }, (_, index) => ({ start: `${8 + index}:30`.padStart(5, "0"), end: `${9 + index}:15`.padStart(5, "0") })),
    breaks: [{ afterSlot: 3, start: "11:15", end: "11:30", label: "Обід" }],
    subjects: SUBJECTS.map((name, index) => ({ name, teacher: "Коваленко Олена Петрівна", room: String(200 + index), color: "#38BDF8" })),
    timetable: Object.fromEntries([1, 2, 3, 4, 5].map(day => [day, SUBJECTS.slice(day, day + 8)])),
    timetableB: null,
    alternatingWeeks: false
  }
};
const LONG = JSON.stringify(SCHEDULE, null, 2);

// Cuts like a Telegram app: at most 4096 characters, at a line break if there is one.
function cutLikeTelegram(text, limit = 4096) {
  const parts = [];
  let rest = text;
  while (rest.length > limit) {
    let at = rest.lastIndexOf("\n", limit);
    if (at < limit / 2) at = rest.lastIndexOf(" ", limit);
    if (at < limit / 2) at = limit;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^[\n ]/, "");
  }
  parts.push(rest);
  return parts;
}

test("the test schedule is longer than one Telegram message", () => {
  assert.ok(LONG.length > 4096, `${LONG.length} characters`);
  assert.ok(cutLikeTelegram(LONG).length >= 2);
});

test("a complete JSON in one message is used at once", () => {
  const parts = createJsonParts();
  const text = JSON.stringify(SCHEDULE);
  assert.deepEqual(parts.add(1, 10, text), { done: text });
});

test("a short broken JSON is answered at once, it cannot be a cut part", () => {
  const parts = createJsonParts();
  assert.deepEqual(parts.add(1, 10, "{ broken"), { done: "{ broken" });
  assert.equal(parts.pending(1), false);
});

test("a text that is not JSON is left for the other handlers", () => {
  const parts = createJsonParts();
  assert.equal(parts.add(1, 10, "Як встановити віджет?"), null);
  assert.equal(parts.add(1, 11, "Що означає \"Невірний JSON\", допоможи"), null);
  assert.equal(parts.pending(1), false);
});

test("a schedule cut into several messages is joined back", () => {
  const parts = createJsonParts();
  const pieces = cutLikeTelegram(LONG);
  pieces.slice(0, -1).forEach((piece, index) => assert.deepEqual(parts.add(1, 10 + index, piece), { wait: true }));
  const result = parts.add(1, 10 + pieces.length - 1, pieces.at(-1));
  assert.deepEqual(extractJson(result.done), SCHEDULE);
  assert.equal(parts.pending(1), false);
});

test("parts that arrive out of order are put back in order", () => {
  const parts = createJsonParts();
  const [first, second] = cutLikeTelegram(LONG);
  assert.deepEqual(parts.add(1, 11, second), { wait: true }, "the tail alone is not a question for the AI");
  assert.deepEqual(extractJson(parts.add(1, 10, first).done), SCHEDULE);
});

test("a cut inside a text value gets its space back", () => {
  // Two different weeks make even the compact JSON longer than one message.
  const twoWeeks = { ...SCHEDULE, schedule: {
    ...SCHEDULE.schedule,
    subjects: SCHEDULE.schedule.subjects.map(subject => ({ ...subject, note: "Кабінет на другому поверсі, вхід з подвір'я" })),
    timetableB: SCHEDULE.schedule.timetable,
    alternatingWeeks: true
  } };
  const compact = JSON.stringify(twoWeeks);
  assert.ok(compact.length > 4096, `${compact.length} characters`);
  // Compact JSON has spaces only inside strings; Telegram cuts at the last one.
  const cut = compact.lastIndexOf(" ", 4096);
  const parts = createJsonParts();
  assert.deepEqual(parts.add(1, 10, compact.slice(0, cut)), { wait: true });
  assert.deepEqual(extractJson(parts.add(1, 11, compact.slice(cut + 1)).done), twoWeeks);
});

test("each chat has its own parts", () => {
  const parts = createJsonParts();
  const [first, second] = cutLikeTelegram(LONG);
  parts.add(1, 10, first);
  assert.deepEqual(parts.add(2, 10, JSON.stringify({ a: 1 })), { done: JSON.stringify({ a: 1 }) });
  assert.deepEqual(extractJson(parts.add(1, 11, second).done), SCHEDULE);
});

test("a JSON that never gets its end is reported once", async () => {
  const timedOut = [];
  const parts = createJsonParts({ waitMs: 20, onTimeout: (chatId, context) => timedOut.push([chatId, context]) });
  assert.deepEqual(parts.add(1, 10, LONG.slice(0, 4000), { lang: "uk" }), { wait: true });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(timedOut, [[1, { lang: "uk" }]]);
  assert.equal(parts.pending(1), false);
  assert.equal(parts.add(1, 11, "Як справи?"), null, "the next message is handled as usual");
});

test("the number and size of parts are bounded", () => {
  const parts = createJsonParts();
  let result;
  for (let index = 0; index < 20 && !(result && result.done); index++) {
    result = parts.add(1, index, `{ "a": [${"1,".repeat(2000)}`);
  }
  assert.ok(result.done, "an endless JSON is given up, so it gets the usual error");
  assert.ok(result.done.length <= 70000);
});

test("pasted JSON with comments or trailing commas is still read", () => {
  const text = `Ось твій розклад:
{
  // profile
  "profile": { "group": "10-А", },
  "schedule": {
    "timetable": { "1": ["Алгебра", "Фізика",], }, /* Monday only */
    "note": "a // b, }"
  }
}`;
  assert.deepEqual(extractJson(text), {
    profile: { group: "10-А" },
    schedule: { timetable: { 1: ["Алгебра", "Фізика"] }, note: "a // b, }" }
  });
});

test("broken JSON still fails", () => {
  assert.throws(() => extractJson("{ \"a\": [1, 2 }"));
  assert.throws(() => extractJson("no json here"));
});

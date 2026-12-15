// The open questions as one text for Claude, so that it can write ready answers
// for them. Only what was asked and answered goes in: never a name, a username
// or a Telegram ID.

const MAX_COPIED = 40;
const PHONES = { ios: "iPhone", android: "Android" };
const LANGUAGES = { uk: "українська", ru: "російська", en: "англійська", es: "іспанська" };

const isWaiting = item => ["question", "problem"].includes(item.kind) && item.open && !item.reply;

function botAnswer(item) {
  if (!item.answer) return "";
  if (item.answeredBy !== "ai") return `Бот: ${item.answer}`;
  return item.unhelpful ? `ШІ (👎 не допомогло): ${item.answer}` : `ШІ: ${item.answer}`;
}

function entry(item, number) {
  const about = [
    PHONES[item.platform] || "iPhone",
    LANGUAGES[item.lang] || item.lang,
    item.kind === "problem" && "проблема",
    String(item.at).slice(0, 10)
  ].filter(Boolean).join(" · ");
  return [`${number}. [${about}]`, item.question, botAnswer(item)].filter(Boolean).join("\n");
}

// Returns { text, count }: count is the number of waiting questions, text is
// empty when there are none.
export function textForClaude(items) {
  const waiting = items.filter(isWaiting).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  if (waiting.length === 0) return { text: "", count: 0 };
  const copied = waiting.slice(0, MAX_COPIED);
  const left = waiting.length - copied.length;
  const text = [
    `Питання, на які бот «Розклад уроків» не відповів (${waiting.length}).`,
    "Знайди відповіді в проєкті й додай готові відповіді в src/assistant/templates.md.",
    "",
    copied.map((item, index) => entry(item, index + 1)).join("\n\n"),
    left > 0 ? `\nЩе ${left} старіших не вмістилися.` : ""
  ].join("\n").trim();
  return { text, count: waiting.length };
}

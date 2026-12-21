// The owner's Mini App: what people ask, what the bot answers, what they wish,
// and the owner's own answers that the AI uses.
// All texts come from people, so they are only ever set through textContent.

import { tg, inTelegram, haptics, initTelegramChrome, showAlert, confirmAction } from "./telegram.js";
import { textForClaude } from "./inbox-copy.js";
import { timeoutSignal } from "./util.js";

const REQUEST_TIMEOUT_MS = 20000;
const MAX_REPLY_LENGTH = 3000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const EMPTY_TEXTS = {
  question: "Питань ще немає. Вони з'являться тут, щойно хтось напише боту.",
  wish: "Побажань ще немає.",
  problem: "Про проблеми ще ніхто не писав."
};
const REPLY_ERRORS = {
  blocked: "Не вдалося надіслати: людина заблокувала бота.",
  busy: "Ця відповідь уже надсилається.",
  invalid: "Відповідь порожня або задовга.",
  loading: "Сервер щойно прокинувся й ще завантажує дані. Спробуй за хвилину."
};
const AI_ERRORS = {
  loading: REPLY_ERRORS.loading,
  full: "Відповідей уже максимум. Видали старі, щоб додати нову.",
  invalid: "Заповни і питання, і відповідь.",
  not_found: "Цієї відповіді вже немає. Онови список."
};

const el = Object.fromEntries(["tabs", "status", "list", "refreshBtn"].map(id => [id, document.getElementById(id)]));
const user = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
// `copied` holds the text for Claude when the phone does not let the page copy it.
const state = { items: [], kind: "question", opened: new Set(), drafts: new Map(), copied: "" };
// The AI tab: the owner's answers, the topics of the built-in base and the ready
// answers that come with the bot, the open form.
const ai = {
  items: [], topics: [], templates: [], limits: { answers: 60, topic: 150, text: 600 },
  loaded: false, form: null, showTopics: false, showTemplates: false
};

function node(tag, className, ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children.filter(child => child !== null && child !== undefined && child !== false));
  return element;
}

function button(label, className, onClick) {
  const element = node("button", className, label);
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}

function plural(count, one, few, many) {
  const tail = count % 100;
  if (tail > 10 && tail < 15) return many;
  const digit = count % 10;
  return digit === 1 ? one : digit > 1 && digit < 5 ? few : many;
}

function formatWhen(value) {
  const date = new Date(value);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "щойно";
  if (minutes < 60) return `${minutes} хв тому`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} год тому`;
  return date.toLocaleString("uk-UA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

async function request(path, options) {
  const response = await fetch(path, { ...options, signal: timeoutSignal(REQUEST_TIMEOUT_MS) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw Object.assign(new Error("Request failed"), { status: response.status, code: data.error });
  return data;
}

const read = path => request(`${path}?userId=${encodeURIComponent(user.id)}`, {
  headers: { "x-telegram-init-data": tg.initData }
});

const post = (path, body) => request(path, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: user.id, initData: tg.initData, ...body })
});

const change = (action, ids, text) => post("/api/admin/inbox", { action, ids, text });

function showStatus(text) {
  el.status.textContent = text || "";
  el.status.hidden = !text;
}

// The AI tab must not break the inbox: its failure only shows on that tab.
async function loadAnswers() {
  try {
    const data = await read("/api/admin/answers");
    Object.assign(ai, { items: data.items, topics: data.topics, templates: data.templates || [], limits: data.limits, loaded: true });
  } catch {
    ai.loaded = false;
  }
}

async function load() {
  el.refreshBtn.disabled = true;
  try {
    const [{ items }] = await Promise.all([read("/api/admin/inbox"), loadAnswers()]);
    state.items = items;
    el.tabs.hidden = false;
    el.refreshBtn.hidden = false;
    render();
  } catch (error) {
    if (error.status === 404) showStatus("Ця сторінка доступна лише власнику бота.");
    else if (error.status === 401) showStatus("Сесія застаріла. Закрий це вікно й відкрий його з бота ще раз.");
    else if (state.items.length > 0) showAlert("Не вдалося оновити. Перевір інтернет і спробуй ще раз.");
    else {
      showStatus("Не вдалося завантажити. Сервер міг заснути, спробуй ще раз за хвилину.");
      el.refreshBtn.hidden = false;
    }
  } finally {
    el.refreshBtn.disabled = false;
  }
}

// Runs a change of the inbox and reloads the list; buttons stay locked meanwhile.
async function run(buttons, action, ids, text) {
  for (const item of buttons) item.disabled = true;
  try {
    await change(action, ids, text);
    haptics.success();
    if (action === "reply") {
      state.drafts.delete(ids[0]);
      state.opened.delete(ids[0]);
    }
    await load();
  } catch (error) {
    haptics.error();
    showAlert(REPLY_ERRORS[error.code] || "Не вдалося виконати. Спробуй ще раз.");
    for (const item of buttons) item.disabled = false;
  }
}

function replyForm(item) {
  const field = node("textarea");
  field.maxLength = MAX_REPLY_LENGTH;
  field.placeholder = "Відповідь прийде людині від бота";
  field.setAttribute("aria-label", "Текст відповіді");
  field.value = state.drafts.get(item.id) || "";
  field.addEventListener("input", () => state.drafts.set(item.id, field.value));

  const send = button("Надіслати", "primary", () => {
    const text = field.value.trim();
    if (!text) return field.focus();
    return run([send, cancel], "reply", [item.id], text);
  });
  const cancel = button("Скасувати", "", () => toggle(item.id));
  return node("div", "inbox-reply", field, node("div", "inbox-actions", send, cancel));
}

function toggle(key) {
  if (!state.opened.delete(key)) state.opened.add(key);
  render();
}

// Answered questions have nothing to take back; wishes and problems do.
function toggleDone(ids, isOpen, canReopen) {
  if (isOpen) return button("Зроблено", "", event => run([event.currentTarget], "done", ids));
  return canReopen ? button("Ще не зроблено", "", event => run([event.currentTarget], "open", ids)) : null;
}

function actions(ids, { isOpen, canReopen, confirmText }, ...first) {
  const remove = button("Видалити", "danger", () => confirmAction(confirmText, () => run([remove], "delete", ids)));
  return node("div", "inbox-actions", ...first, toggleDone(ids, isOpen, canReopen), remove);
}

function answerBlock(title, text) {
  return text ? node("p", "inbox-answer", node("b", "", title), text) : null;
}

function stateLine(item) {
  if (item.unhelpful && item.open) return node("p", "inbox-state waiting", "👎 Людині не допомогло, чекає на тебе");
  if (item.open) return node("p", "inbox-state waiting", "Чекає на тебе");
  return null;
}

function message(item) {
  const name = item.name || "Без імені";
  const who = `${name}${item.username ? ` · @${item.username}` : ""} · ${item.platform === "android" ? "Android" : "iPhone"}`;
  const byAi = item.model ? `Відповів ШІ · ${item.model}` : "Відповів ШІ";
  return [
    node("div", "inbox-meta", node("span", "who", who), node("span", "when", formatWhen(item.at))),
    node("p", "inbox-question", item.question),
    answerBlock(item.answeredBy === "ai" ? byAi : "Відповів бот", item.answer),
    answerBlock("Відповів ти", item.reply)
  ];
}

const replyButton = item => button("Відповісти", item.open ? "primary" : "", () => toggle(item.id));

// Older Telegram windows refuse the clipboard API but still copy a selection.
function copyBySelection(text) {
  const area = node("textarea", "");
  area.value = text;
  area.readOnly = true;
  area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
  document.body.append(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyBySelection(text);
  }
}

async function copyForClaude() {
  const { text, count } = textForClaude(state.items);
  if (!text) return;
  if (await copyText(text)) {
    haptics.success();
    state.copied = "";
    render();
    showAlert(`Скопійовано ${count} ${plural(count, "питання", "питання", "питань")}. Встав у чат із Claude: він знайде відповіді в проєкті й навчить бота.`);
  } else {
    state.copied = text;
    render();
  }
}

// Questions the bot could not answer, ready to give to Claude: it adds ready
// answers to the bot, and after the update the bot answers these people itself.
function claudeCard() {
  const { count } = textForClaude(state.items);
  if (count === 0) return null;
  const card = node(
    "article", "inbox-item",
    node("h2", "", `Без відповіді: ${count}`),
    node("p", "inbox-state", "Скопіюй їх для Claude: він знайде відповіді й додасть їх боту, а бот сам відповість цим людям. Імена й нікнейми не копіюються."),
    node("div", "inbox-actions", button("📋 Скопіювати для Claude", "primary", copyForClaude))
  );
  if (state.copied) {
    const area = node("textarea", "inbox-copy");
    area.readOnly = true;
    area.rows = 8;
    area.value = state.copied;
    card.append(node("p", "inbox-state", "Телефон не дав скопіювати самому. Виділи текст нижче й скопіюй."), area);
    requestAnimationFrame(() => area.select());
  }
  return card;
}

// The owner's reply becomes a draft answer for the AI; names are removed by hand.
function teachButton(item) {
  if (!item.reply) return null;
  return button("🧠 Навчити ШІ", "", () => openAiForm({
    topic: item.question.slice(0, ai.limits.topic),
    text: item.reply.slice(0, ai.limits.text)
  }));
}

function messageCard(item) {
  return node(
    "article", "inbox-item",
    ...message(item),
    stateLine(item),
    state.opened.has(item.id)
      ? replyForm(item)
      : actions(
        [item.id],
        { isOpen: item.open, canReopen: item.kind !== "question", confirmText: "Видалити це повідомлення?" },
        replyButton(item),
        teachButton(item)
      )
  );
}

// The same wish of several people is one card with the number of people.
function groupWishes(items) {
  const groups = new Map();
  for (const item of items) {
    const title = item.wish || item.question;
    const key = title.trim().toLowerCase();
    if (!groups.has(key)) groups.set(key, { key: `wish:${key}`, title, items: [] });
    groups.get(key).items.push(item);
  }
  return [...groups.values()]
    .map(group => ({
      ...group,
      people: new Set(group.items.map(item => item.userId)).size,
      isOpen: group.items.some(item => item.open)
    }))
    .sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || b.people - a.people);
}

function wishCard(group) {
  const expanded = state.opened.has(group.key);
  const more = button(expanded ? "Згорнути" : "Хто просив", "", () => toggle(group.key));
  more.setAttribute("aria-expanded", String(expanded));
  const people = expanded && node("ul", "inbox-people", ...group.items.map(item => node(
    "li", "",
    ...message(item),
    state.opened.has(item.id) ? replyForm(item) : node("div", "inbox-actions", replyButton(item))
  )));
  const count = `${group.people} ${plural(group.people, "людина", "людини", "людей")}`;
  return node(
    "article", "inbox-item",
    node("h2", "", group.title),
    node("p", "inbox-state", group.isOpen ? count : `${count} · зроблено`),
    actions(
      group.items.map(item => item.id),
      { isOpen: group.isOpen, canReopen: true, confirmText: `Видалити побажання «${group.title}»?` },
      more
    ),
    people || null
  );
}

// --- AI tab --------------------------------------------------------------------

function openAiForm({ id = null, topic = "", text = "" }) {
  ai.form = { id, topic, text };
  state.kind = "ai";
  haptics.select();
  render();
  window.scrollTo(0, 0);
  document.getElementById("aiTopic")?.focus();
}

function closeAiForm() {
  ai.form = null;
  render();
}

async function saveAiAnswer(buttons) {
  const { id, topic, text } = ai.form;
  if (!topic.trim() || !text.trim()) return showAlert(AI_ERRORS.invalid);
  for (const item of buttons) item.disabled = true;
  try {
    await post("/api/admin/answers", id ? { action: "edit", id, topic, text } : { action: "add", topic, text });
    haptics.success();
    ai.form = null;
    await loadAnswers();
    render();
  } catch (error) {
    haptics.error();
    showAlert(AI_ERRORS[error.code] || "Не вдалося зберегти. Спробуй ще раз.");
    for (const item of buttons) item.disabled = false;
  }
}

async function deleteAiAnswer(item, removeButton) {
  removeButton.disabled = true;
  try {
    await post("/api/admin/answers", { action: "delete", id: item.id });
    haptics.success();
  } catch (error) {
    // Already deleted elsewhere: the reload shows the truth either way.
    if (error.code !== "not_found") {
      haptics.error();
      showAlert("Не вдалося видалити. Спробуй ще раз.");
    }
  }
  await loadAnswers();
  render();
}

// A text field with a counter; typing changes the form without a full redraw.
function counted(field, key, maxLength) {
  const counter = node("span", "ai-counter");
  const update = () => { counter.textContent = `${field.value.length}/${maxLength}`; };
  field.maxLength = maxLength;
  field.value = ai.form[key];
  field.addEventListener("input", () => {
    ai.form[key] = field.value;
    update();
  });
  update();
  return [field, counter];
}

function aiForm() {
  const topic = node("input");
  topic.type = "text";
  topic.id = "aiTopic";
  topic.placeholder = "Напр.: Віджет на Honor не оновлюється";
  const text = node("textarea");
  text.placeholder = "Що відповісти людині, крок за кроком";
  const save = button("Зберегти", "primary", () => saveAiAnswer([save, cancel]));
  const cancel = button("Скасувати", "", closeAiForm);
  return node(
    "article", "inbox-item inbox-reply ai-form",
    node("h2", "", ai.form.id ? "Змінити відповідь" : "Нова відповідь для ШІ"),
    node("label", "ai-label", "Про що питають", ...counted(topic, "topic", ai.limits.topic)),
    node("label", "ai-label", "Відповідь", ...counted(text, "text", ai.limits.text)),
    node("p", "inbox-state", "Без імен, нікнеймів і особистих даних: цей текст іде в сервіс ШІ разом із питаннями людей."),
    node("div", "inbox-actions", save, cancel)
  );
}

function aiStats() {
  const since = Date.now() - WEEK_MS;
  const asked = state.items.filter(item => item.kind === "question" && Date.parse(item.at) >= since);
  const byAi = asked.filter(item => item.answeredBy === "ai").length;
  return `За 7 днів ШІ сам відповів на ${byAi} з ${asked.length} ${plural(asked.length, "питання", "питань", "питань")}.`;
}

function aiIntro() {
  return node(
    "article", "inbox-item",
    node("p", "inbox-question", "Твої готові відповіді. Коли люди питають про схоже, ШІ бере їх першими."),
    node("p", "inbox-state", `${aiStats()} Відповідей: ${ai.items.length} з ${ai.limits.answers}.`),
    !ai.form && node("div", "inbox-actions", button("+ Додати відповідь", "primary", () => openAiForm({})))
  );
}

function aiCard(item) {
  const remove = button("Видалити", "danger", () => confirmAction(`Видалити відповідь «${item.topic}»?`, () => deleteAiAnswer(item, remove)));
  return node(
    "article", "inbox-item",
    node("h2", "", item.topic),
    node("p", "inbox-answer", item.text),
    node("p", "inbox-state", `Змінено ${formatWhen(item.updatedAt)}`),
    node("div", "inbox-actions", button("Змінити", "", () => openAiForm(item)), remove)
  );
}

const PHONE_NAMES = { ios: "iPhone", android: "Android" };

function topicsCard() {
  const toggleTopics = button(ai.showTopics ? "Згорнути" : "Показати", "", () => {
    ai.showTopics = !ai.showTopics;
    render();
  });
  toggleTopics.setAttribute("aria-expanded", String(ai.showTopics));
  return node(
    "article", "inbox-item",
    node("h2", "", "📚 Що ШІ вже знає з бази"),
    node("p", "inbox-state", "Вбудовані знання бота. Тут їх не змінити: вони оновлюються разом із ботом."),
    ai.showTopics && node("ul", "ai-topics", ...ai.topics.map(topic => node(
      "li", "",
      topic.title,
      topic.phone && node("span", "ai-phone", PHONE_NAMES[topic.phone])
    ))),
    node("div", "inbox-actions", toggleTopics)
  );
}

// The ready answers that come with the bot, for the owner to see what is covered.
function templatesCard() {
  const toggleTemplates = button(ai.showTemplates ? "Згорнути" : "Показати", "", () => {
    ai.showTemplates = !ai.showTemplates;
    render();
  });
  toggleTemplates.setAttribute("aria-expanded", String(ai.showTemplates));
  return node(
    "article", "inbox-item",
    node("h2", "", `📋 Готові відповіді бота: ${ai.templates.length}`),
    node("p", "inbox-state", "Їх додає Claude, коли ти даєш йому питання без відповіді. ШІ бере ту, що підходить до питання, навіть з помилками в словах."),
    ai.showTemplates && node("ul", "ai-topics", ...ai.templates.map(template => node(
      "li", "",
      template.title,
      template.phone && node("span", "ai-phone", PHONE_NAMES[template.phone])
    ))),
    node("div", "inbox-actions", toggleTemplates)
  );
}

function renderAi() {
  if (!ai.loaded) {
    showStatus("Не вдалося завантажити відповіді для ШІ. Натисни ↻ угорі.");
    return el.list.replaceChildren();
  }
  showStatus("");
  const editing = ai.form && ai.form.id;
  el.list.replaceChildren(
    aiIntro(),
    ...(ai.form ? [aiForm()] : []),
    ...ai.items.filter(item => item.id !== editing).map(aiCard),
    templatesCard(),
    topicsCard()
  );
}

// -------------------------------------------------------------------------------

function renderTabs() {
  for (const tab of el.tabs.children) {
    const { kind } = tab.dataset;
    tab.setAttribute("aria-selected", String(kind === state.kind));
    const sameKind = state.items.filter(item => item.kind === kind);
    const waiting = kind === "wish"
      ? groupWishes(sameKind).filter(group => group.isOpen).length
      : sameKind.filter(item => item.open).length;
    tab.querySelector(".count")?.remove();
    if (waiting > 0) tab.append(node("span", "count", String(waiting)));
  }
}

function render() {
  renderTabs();
  if (state.kind === "ai") return renderAi();
  const items = state.items.filter(item => item.kind === state.kind);
  showStatus(items.length > 0 ? "" : EMPTY_TEXTS[state.kind]);
  if (state.kind === "wish") return el.list.replaceChildren(...groupWishes(items).map(wishCard));
  el.list.replaceChildren(...[claudeCard(), ...items.map(messageCard)].filter(Boolean));
}

initTelegramChrome();
for (const tab of el.tabs.children) {
  tab.addEventListener("click", () => {
    haptics.select();
    state.kind = tab.dataset.kind;
    render();
    window.scrollTo(0, 0);
  });
}
el.refreshBtn.addEventListener("click", load);

if (inTelegram && user) load();
else showStatus("Відкрий цю сторінку кнопкою «📥 Питання» в боті.");

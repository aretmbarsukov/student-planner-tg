// The owner's Mini App: what people ask, what the bot answers, what they wish.
// All texts come from people, so they are only ever set through textContent.

import { tg, inTelegram, haptics, initTelegramChrome, showAlert, confirmAction } from "./telegram.js";

const REQUEST_TIMEOUT_MS = 20000;
const MAX_REPLY_LENGTH = 3000;
const EMPTY_TEXTS = {
  question: "Питань ще немає. Вони з'являться тут, щойно хтось напише боту.",
  wish: "Побажань ще немає.",
  problem: "Про проблеми ще ніхто не писав."
};
const REPLY_ERRORS = {
  blocked: "Не вдалося надіслати: людина заблокувала бота.",
  busy: "Ця відповідь уже надсилається."
};

const el = Object.fromEntries(["tabs", "status", "list", "refreshBtn"].map(id => [id, document.getElementById(id)]));
const user = tg && tg.initDataUnsafe ? tg.initDataUnsafe.user : null;
const state = { items: [], kind: "question", opened: new Set(), drafts: new Map() };

function node(tag, className, ...children) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children.filter(child => child !== null && child !== undefined));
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
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) throw Object.assign(new Error("Request failed"), { status: response.status, code: data.error });
  return data;
}

const change = (action, ids, text) => request("/api/admin/inbox", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ userId: user.id, initData: tg.initData, action, ids, text })
});

function showStatus(text) {
  el.status.textContent = text || "";
  el.status.hidden = !text;
}

async function load() {
  el.refreshBtn.disabled = true;
  try {
    const { items } = await request(`/api/admin/inbox?userId=${encodeURIComponent(user.id)}`, {
      headers: { "x-telegram-init-data": tg.initData }
    });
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
  return [
    node("div", "inbox-meta", node("span", "who", who), node("span", "when", formatWhen(item.at))),
    node("p", "inbox-question", item.question),
    answerBlock(item.answeredBy === "ai" ? "Відповів ШІ" : "Відповів бот", item.answer),
    answerBlock("Відповів ти", item.reply)
  ];
}

const replyButton = item => button("Відповісти", item.open ? "primary" : "", () => toggle(item.id));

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
        replyButton(item)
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
  const items = state.items.filter(item => item.kind === state.kind);
  showStatus(items.length > 0 ? "" : EMPTY_TEXTS[state.kind]);
  el.list.replaceChildren(...(state.kind === "wish" ? groupWishes(items).map(wishCard) : items.map(messageCard)));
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

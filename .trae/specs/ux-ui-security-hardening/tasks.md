# Tasks: UX/UI поліпшення та безпекове гартування Mini App

## Task 1: Прибрати inline-стилі з index.html

**Priority:** high
**Status:** pending

Прибрати `style="margin-top:8px"` з двох `<div class="choice-grid">` у секції `admin-debug` (рядки 38, 44). Додати CSS-клас `.choice-grid + .choice-grid { margin-top: 8px; }` у `public/styles.css`.

**Test Requirements:**
- **rule**: `grep "style=" public/index.html` не знаходить збігів.
- **rule**: Секція admin-debug візуально не змінилася (два choice-grid мають відступ між собою).

**Files:** `public/index.html`, `public/styles.css`

---

## Task 2: Додати CSP-заголовок для Mini App

**Priority:** high
**Status:** pending

Додати middleware в `src/app.js`, що встановлює `Content-Security-Policy` для HTML-відповідей. Політика:
```
default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; img-src data: https:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

CSP повинен застосовуватись до `/`, `/index.html` та інших HTML-сторінок. Не ламати існуючий CSP для `/import` (він має свій nonce).

**Test Requirements:**
- **rule**: `GET /` повертає заголовок `Content-Security-Policy` без `'unsafe-inline'` в `script-src`.
- **rule**: `GET /import` зберігає свій CSP з nonce.
- **rule**: Telegram WebApp SDK (`https://telegram.org/js/telegram-web-app.js`) дозволено CSP.

**Files:** `src/app.js`

---

## Task 3: Bot-помилки через replaceBotMenu

**Priority:** medium
**Status:** pending

Замінити `ctx.reply` на `replaceBotMenu` для користувацьких помилок у `src/bot/handlers.js`:
- `message:document` — невірний тип файлу, file too large, invalid JSON
- Залишити `ctx.reply` лише для системних/адмінських відповідей, де редагування не доречно.

**Test Requirements:**
- **rule**: Помилки невалідного JSON відправляються через `replaceBotMenu`.
- **rule**: `ctx.reply` залишається лише для access denied та документів.

**Files:** `src/bot/handlers.js`

---

## Task 4: Індикатори завантаження в Mini App

**Priority:** medium
**Status:** pending

Додати індикатор завантаження для `generateWidget()`:
- Під час відправки запиту показувати спінер/затемнення поверх вмісту.
- Вимкнути кнопки навігації.
- При помилці показувати коротке повідомлення з можливістю повторити.

**Test Requirements:**
- **rule**: Під час `generateWidget()` кнопка submit показує стан завантаження.
- **rule**: Після помилки користувач може повторити спробу.

**Files:** `public/js/app.js`, `public/styles.css`

---

## Task 5: Оновити AGENTS.md UX/UI розділ

**Priority:** medium
**Status:** pending

Додати в розділ 14 чекліст для Mini App:
- Обов'язковий CSP для HTML-сторінок без `'unsafe-inline'` в `script-src`.
- Жодних inline `on*` обробників та `style=` атрибутів.
- Кольори тільки через `--tg-theme-*` змінні.
- Хаптіки на кліки (`haptics.tap()`) та перемикання (`haptics.select()`).
- Нативні BackButton/MainButton замість in-page навігації, де доступно.
- Скелетони/плейсхолдери замість порожніх екранів.
- Touch targets ≥44px.

**Test Requirements:**
- **rule**: AGENTS.md містить чекліст CSP для Mini App.
- **rule**: AGENTS.md містить вимоги до нативних фіч Telegram WebApp.

**Files:** `AGENTS.md`

---

## Task 6: Запустити тести та перевірити

**Priority:** high
**Status:** pending

Запустити:
- `node --check server.js`
- `node --test`
- Перевірити, що немає inline-стилів та обробників.

**Test Requirements:**
- **rule**: Усі тести проходять.
- **rule**: `node --check` проходить.

**Files:** (нікольких змін)

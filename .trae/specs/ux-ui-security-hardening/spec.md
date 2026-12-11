# Spec: UX/UI поліпшення та безпекове гартування Mini App

## Проблема

Поточний код вже має хорошу архітектуру (`src/` розбито на модулі, `server.js` — лише entrypoint), бот редагує повідомлення через `replaceBotMenu`, CSS використовує темові змінні Telegram, а Mini App має хаптіки та нативні кнопки. Проте є кілька прогалин, що порушують безпеку та зменшують нативність:

1. **Mini App не має CSP-заголовка.** Тільки `/import` отримує CSP; головна сторінка `index.html` віддається через `express.static` без жодної політики безпеки. Це дозволяє XSS при умові ін'єкції в будь-який незахищений sink.
2. **Inline `style=` атрибути в `index.html`** (рядки 38, 44) у секції `admin-debug`. Вони ламають строгий CSP (`style-src` без `'unsafe-inline'`).
3. **Деякі bot-помилки відправляються через `ctx.reply`** замість `replaceBotMenu`, створюючи додаткові повідомлення в чаті.
4. **Асинхронні операції в Mini App** (завантаження адмін-інструментів, генерація віджета) не мають явних індикаторів завантаження в інтерфейсі (крім MainButton progress).
5. **Розділ UX/UI в AGENTS.md** не має явного чекліста для CSP Mini App та нативних фіч Telegram WebApp.

## Користувачі

- Студенти, що користуються ботом та Mini App для створення віджета розкладу.
- Адміністратори бота, що тестують доставку.
- Майбутні AI-агенти, що пишуть код за AGENTS.md.

## Цілі

- Додати CSP-заголовок для Mini App без `'unsafe-inline'` у `script-src`.
- Прибрати всі inline-стилі з HTML.
- Зробити навігацію бота послідовною (редагувати, а не спамити).
- Додати індикатори завантаження для асинхронних дій у Mini App.
- Оновити AGENTS.md розділ UX/UI чеклістом нативних фіч Telegram.

## Не-цілі

- Не змінювати бізнес-логіку генерації розкладу.
- Не переписувати існуючі модулі, що вже працюють коректно.
- Не додавати нових залежностей.
- Не змінювати Android-додаток.

## Вимоги

### Функціональні

1. **CSP для Mini App**: Express має відправляти `Content-Security-Policy` для HTML-сторінок Mini App. Політика:
   - `default-src 'none'`
   - `script-src 'self' https://telegram.org` (для telegram-web-app.js та локальних модулів)
   - `style-src 'self'` (без `'unsafe-inline'`)
   - `img-src data: https:`
   - `connect-src 'self'`
   - `base-uri 'none'`, `form-action 'none'`, `frame-ancestors 'none'`
2. **Без inline-стилів**: Усі `style=` атрибути прибрати з `index.html`, перенести в CSS-класи.
3. **Bot навігація**: Усі користувацькі відповіді (включно з помилками валідації JSON, file too large) використовують `replaceBotMenu` замість `ctx.reply`, де це можливо.
4. **Індикатори завантаження**: Під час `generateWidget()` показувати спінер/затемнення; під час завантаження адмін-інструментів — skeleton/placeholder.
5. **AGENTS.md UX/UI**: Додати розділ із чеклістом: CSP для Mini App, відсутність inline-обробників та стилів, темові змінні, хаптіки, BackButton/MainButton, скелетони, touch targets ≥44px.

### Нефункціональні

- Существуючі тести проходять (`node --test`).
- `node --check server.js` проходить.
- Жодних нових секретів у коді.
- Жодного `innerHTML` з неекранованими даними.
- Зворотна сумісність з браузером (без Telegram WebApp).

## Обмеження

- CSP повинен дозволяти `https://telegram.org/js/telegram-web-app.js` (зовнішній скрипт Telegram SDK).
- Не можна використовувати `'unsafe-inline'` в `script-src`.
- Статичні файли віддаються через `express.static`, тому CSP треба додавати через middleware.

## Припущення

- Telegram WebApp SDK завантажується з `https://telegram.org/js/telegram-web-app.js`.
- Усі інші скрипти (app.js, util.js, тощо) — локальні ES-модулі.

## Критерії приймання

- **rule**: `Content-Security-Policy` заголовок присутній у відповіді для `/` та `/index.html`.
- **rule**: У CSP немає `'unsafe-inline'` в `script-src`.
- **rule**: У `public/index.html` немає `style=` атрибутів.
- **rule**: У `public/index.html` немає `onclick`/`onload`/`on*` атрибутів.
- **rule**: `node --test` проходить без помилок.
- **rule**: `node --check server.js` проходить.
- **rule**: Помилки валідації JSON у боті використовують `replaceBotMenu`.
- **rubric**: Нативність Mini App (темові змінні, хаптіки, BackButton/MainButton) — оцінка ≥4/5.
- **rubric**: AGENTS.md UX/UI розділ містить чекліст CSP та нативних фіч — оцінка ≥4/5.

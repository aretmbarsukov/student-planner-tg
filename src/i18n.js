"use strict";

const { LANGS } = require("./config");

const STRINGS = {
  uk: {
    greeting: name => `👋 <b>Привіт${name ? `, ${name}` : ""}!</b>\n\nЯ створю для тебе готовий віджет розкладу для iPhone та Android. Обери дію нижче 👇`,
    greetingQuestions: "❓ Є питання? Просто напиши його сюди.",
    openBuilder: "🎨 Відкрити конструктор",
    aiPromptButton: "📸 Фото + AI-промпт",
    languageChanged: "Мову змінено на українську.",
    accessDenied: "⛔ Ця дія доступна лише адміністратору бота.",
    backToMenu: "← Меню",
    fileTooLarge: "⚠️ Файл завеликий. Надішли JSON до 2 МБ (або його частину).",
    promptIntro: "Скопіюй цей промпт, надішли його у ChatGPT або Gemini разом із фото розкладу. Потім встав отриманий JSON сюди, у цей чат:",
    generating: "⏳ Приймаю розклад і готую файл StudentPlanner.js…",
    fileCaption: group => `✅ StudentPlanner.js · ${group}`,
    invalidJson: "⚠️ Не вдалося прочитати JSON. Надішли конфігурацію повністю, разом із фігурними дужками { … }. Можна також надіслати .json файлом.",
    generateError: "😔 Не вдалося згенерувати файл. Перевір, що JSON відповідає промпту, і спробуй ще раз.",
    sendError: "😔 Файл згенеровано, але Telegram не зміг його надіслати. Напиши боту /start і спробуй ще раз.",
    notConfigured: "⚠️ Бот запущено без BOT_TOKEN. Додай BOT_TOKEN у змінні середовища.",
    menu: "Обери дію 👇",
    updateApp: "⬇️ Оновити застосунок",
    updateBusy: "Вже надсилаю APK, зачекай трохи",
    updateScreen: version => `⬇️ <b>Student Planner для Android</b>${version ? `\nОстання версія: <b>${version}</b>` : ""}\n\nНадсилаю APK сюди, у чат. Відкрий файл і встанови поверх старої версії, не видаляючи її: розклад і віджети збережуться.`,
    updateFailed: "⚠️ Не вдалося надіслати APK. Скачай його через браузер кнопкою нижче або спробуй ще раз трохи пізніше.",
    feedbackAsk: "Привіт! Як тобі розклад? 🙂\nЩо не так і що доробити?\n\nМожна чесно, автор усе прочитає. Натисни кнопку або просто напиши відповідь.",
    feedbackOk: "👍 Все ок",
    feedbackBad: "🤔 Щось не так",
    feedbackIdea: "💡 Є ідея",
    feedbackWrite: "💬 Написати автору",
    feedbackPrompt: "Напиши одним текстовим повідомленням, що не так або що додати. Автор отримає його разом із твоїм ім'ям.",
    feedbackThanks: "Дякую! 🙌 Це допоможе зробити бота кращим.",
    feedbackTextOnly: "Поки що можу передати лише текст. Опиши словами, будь ласка.",
    feedbackLimit: "Забагато повідомлень поспіль. Спробуй, будь ласка, пізніше.",
    feedbackFailed: "😔 Не вдалося передати повідомлення. Надішли його ще раз трохи пізніше.",
    aiNote: "🤖 Відповідає ШІ, може помилятися",
    aiWait: seconds => `⏳ Зараз відповідаю іншим. Відповім приблизно за ${seconds} с.`,
    aiNotHelpful: "👎 Не допомогло",
    aiPassedOn: "Передав автору",
    aiExpired: "Цього питання вже немає. Напиши його, будь ласка, ще раз.",
    aiUnknown: "Не знаю напевно, тому передав питання автору.",
    aiWishSaved: "📝 Записав це як побажання.",
    aiWishThanks: "Дякую! 📝 Записав побажання, автор його побачить.",
    aiProblemSent: "🛠 Про проблему повідомив автора.",
    aiOffTopic: "Я допомагаю тільки з розкладом: бот, віджет, застосунок та їх встановлення. Запитай про це 🙂",
    aiHello: "🙂 Я тут! Якщо є питання про бота, віджет чи встановлення, просто напиши його.",
    aiTooLong: "Питання задовге. Вмісти його, будь ласка, у 1000 символів.",
    aiLimit: "Забагато питань поспіль. Спробуй, будь ласка, пізніше.",
    aiTextOnly: "Я розумію лише текст. Фото, голосові, відео та стікери не бачу, тому опиши словами, будь ласка.",
    aiPhotoHint: "Якщо це фото розкладу, натисни «📸 Фото + AI-промпт»: я дам текст, з яким ChatGPT або Gemini перетворить фото на розклад.",
    helpAi: "❓ Є питання про бота, віджет чи встановлення? Просто напиши його сюди текстом.\nВідповідає ШІ (сервіс Pollinations.ai), він може помилятися. Туди йдуть тексти твоїх питань, мова й тип телефона, без імені. Питання й відповіді бачить автор, вони зберігаються до 90 днів. Не пиши тут паролів та особистих даних.\nСервіс ШІ для людей від 16 років. Якщо тобі менше, натисни «💬 Написати автору»: там відповідає людина.",
    helpAuthor: "❓ Є питання про бота, віджет чи встановлення? Просто напиши його сюди текстом, я передам автору. Повідомлення зберігаються до 90 днів. Не пиши тут паролів та особистих даних.",
    ownerReply: "💬 Автор відповів на твоє повідомлення",
    help: "Надішли мені JSON з промпту — і я поверну готовий StudentPlanner.js разом з інструкцією.",
    guide: `<b>📲 Встановлення віджета за 4 кроки</b>

<b>1. Встанови Scriptable</b>
Відкрий App Store і встанови безкоштовний застосунок <a href="https://apps.apple.com/app/scriptable/id1405459188">Scriptable</a>.

<b>2. Імпортуй StudentPlanner.js</b>
Натисни на файл вище → «Поділитися» → вибери <b>Scriptable</b>. Скрипт з'явиться у списку.
Якщо меню «Поділитися» не спрацювало: збережи файл у «Файли», відкрий Scriptable → «+» → вставити код → назви скрипт <b>StudentPlanner</b>.

<b>3. Запусти скрипт один раз</b>
У Scriptable торкнись <b>StudentPlanner</b>. Він одразу збереже твій готовий розклад.

<b>4. Додай віджет на головний екран</b>
Затисни порожнє місце на робочому столі → «+» → знайди <b>Scriptable</b> → вибери розмір → «Додати віджет». Потім затисни віджет → «Редагувати віджет» → Script: <b>StudentPlanner.js</b> → «Готово».

✅ Готово! Віджет показує поточне заняття, дзвінки, завдання та статистику.`
  },
  ru: {
    greeting: name => `👋 <b>Привет${name ? `, ${name}` : ""}!</b>\n\nЯ создам для тебя готовый виджет расписания для iPhone и Android. Выбери действие ниже 👇`,
    greetingQuestions: "❓ Есть вопрос? Просто напиши его сюда.",
    openBuilder: "🎨 Открыть конструктор",
    aiPromptButton: "📸 Фото + AI-промпт",
    languageChanged: "Язык изменён на русский.",
    accessDenied: "⛔ Это действие доступно только администратору бота.",
    backToMenu: "← Меню",
    fileTooLarge: "⚠️ Файл слишком большой. Пришли JSON до 2 МБ (или его часть).",
    promptIntro: "Скопируй этот промпт, отправь его в ChatGPT или Gemini вместе с фото расписания. Затем вставь полученный JSON сюда, в этот чат:",
    generating: "⏳ Принимаю расписание и готовлю файл StudentPlanner.js…",
    fileCaption: group => `✅ StudentPlanner.js · ${group}`,
    invalidJson: "⚠️ Не удалось прочитать JSON. Отправь конфигурацию полностью, вместе с фигурными скобками { … }. Можно также отправить .json файлом.",
    generateError: "😔 Не удалось сгенерировать файл. Проверь, что JSON соответствует промпту, и попробуй ещё раз.",
    sendError: "😔 Файл сгенерирован, но Telegram не смог его отправить. Напиши боту /start и попробуй снова.",
    notConfigured: "⚠️ Бот запущен без BOT_TOKEN. Добавь BOT_TOKEN в переменные окружения.",
    menu: "Выбери действие 👇",
    updateApp: "⬇️ Обновить приложение",
    updateBusy: "Уже отправляю APK, подожди немного",
    updateScreen: version => `⬇️ <b>Student Planner для Android</b>${version ? `\nПоследняя версия: <b>${version}</b>` : ""}\n\nОтправляю APK сюда, в чат. Открой файл и установи поверх старой версии, не удаляя её: расписание и виджеты сохранятся.`,
    updateFailed: "⚠️ Не удалось отправить APK. Скачай его через браузер кнопкой ниже или попробуй ещё раз чуть позже.",
    feedbackAsk: "Привет! Как тебе расписание? 🙂\nЧто не так и что доработать?\n\nМожно честно, автор всё прочитает. Нажми кнопку или просто напиши ответ.",
    feedbackOk: "👍 Всё ок",
    feedbackBad: "🤔 Что-то не так",
    feedbackIdea: "💡 Есть идея",
    feedbackWrite: "💬 Написать автору",
    feedbackPrompt: "Напиши одним текстовым сообщением, что не так или что добавить. Автор получит его вместе с твоим именем.",
    feedbackThanks: "Спасибо! 🙌 Это поможет сделать бота лучше.",
    feedbackTextOnly: "Пока могу передать только текст. Опиши словами, пожалуйста.",
    feedbackLimit: "Слишком много сообщений подряд. Попробуй, пожалуйста, позже.",
    feedbackFailed: "😔 Не удалось передать сообщение. Отправь его ещё раз чуть позже.",
    aiNote: "🤖 Отвечает ИИ, может ошибаться",
    aiWait: seconds => `⏳ Сейчас отвечаю другим. Отвечу примерно через ${seconds} с.`,
    aiNotHelpful: "👎 Не помогло",
    aiPassedOn: "Передал автору",
    aiExpired: "Этого вопроса уже нет. Напиши его, пожалуйста, ещё раз.",
    aiUnknown: "Не знаю точно, поэтому передал вопрос автору.",
    aiWishSaved: "📝 Записал это как пожелание.",
    aiWishThanks: "Спасибо! 📝 Записал пожелание, автор его увидит.",
    aiProblemSent: "🛠 О проблеме сообщил автору.",
    aiOffTopic: "Я помогаю только с расписанием: бот, виджет, приложение и их установка. Спроси об этом 🙂",
    aiHello: "🙂 Я тут! Если есть вопрос о боте, виджете или установке, просто напиши его.",
    aiTooLong: "Вопрос слишком длинный. Уложи его, пожалуйста, в 1000 символов.",
    aiLimit: "Слишком много вопросов подряд. Попробуй, пожалуйста, позже.",
    aiTextOnly: "Я понимаю только текст. Фото, голосовые, видео и стикеры не вижу, поэтому опиши словами, пожалуйста.",
    aiPhotoHint: "Если это фото расписания, нажми «📸 Фото + AI-промпт»: я дам текст, с которым ChatGPT или Gemini превратит фото в расписание.",
    helpAi: "❓ Есть вопрос о боте, виджете или установке? Просто напиши его сюда текстом.\nОтвечает ИИ (сервис Pollinations.ai), он может ошибаться. Туда уходят тексты твоих вопросов, язык и тип телефона, без имени. Вопросы и ответы видит автор, они хранятся до 90 дней. Не пиши здесь пароли и личные данные.\nСервис ИИ для людей от 16 лет. Если тебе меньше, нажми «💬 Написать автору»: там отвечает человек.",
    helpAuthor: "❓ Есть вопрос о боте, виджете или установке? Просто напиши его сюда текстом, я передам автору. Сообщения хранятся до 90 дней. Не пиши здесь пароли и личные данные.",
    ownerReply: "💬 Автор ответил на твоё сообщение",
    help: "Пришли мне JSON из промпта — и я верну готовый StudentPlanner.js вместе с инструкцией.",
    guide: `<b>📲 Установка виджета за 4 шага</b>

<b>1. Установи Scriptable</b>
Открой App Store и установи бесплатное приложение <a href="https://apps.apple.com/app/scriptable/id1405459188">Scriptable</a>.

<b>2. Импортируй StudentPlanner.js</b>
Нажми на файл выше → «Поделиться» → выбери <b>Scriptable</b>. Скрипт появится в списке.
Если меню «Поделиться» не сработало: сохрани файл в «Файлы», открой Scriptable → «+» → вставить код → назови скрипт <b>StudentPlanner</b>.

<b>3. Запусти скрипт один раз</b>
В Scriptable коснись <b>StudentPlanner</b>. Он сразу сохранит твоё готовое расписание.

<b>4. Добавь виджет на главный экран</b>
Зажми пустое место на рабочем столе → «+» → найди <b>Scriptable</b> → выбери размер → «Добавить виджет». Затем зажми виджет → «Изменить виджет» → Script: <b>StudentPlanner.js</b> → «Готово».

✅ Готово! Виджет показывает текущее занятие, звонки, задания и статистику.`
  },
  en: {
    greeting: name => `👋 <b>Hi${name ? `, ${name}` : ""}!</b>\n\nI'll build a ready-to-use schedule widget for your iPhone or Android. Pick an action below 👇`,
    greetingQuestions: "❓ Got a question? Just type it here.",
    openBuilder: "🎨 Open builder",
    aiPromptButton: "📸 Photo + AI Prompt",
    languageChanged: "Language changed to English.",
    accessDenied: "⛔ This action is available to the bot admin only.",
    backToMenu: "← Menu",
    fileTooLarge: "⚠️ That file is too large. Send JSON up to 2 MB (or a part of it).",
    promptIntro: "Copy this prompt, send it to ChatGPT or Gemini together with a photo of your timetable. Then paste the resulting JSON back here into this chat:",
    generating: "⏳ Reading your timetable and preparing StudentPlanner.js…",
    fileCaption: group => `✅ StudentPlanner.js · ${group}`,
    invalidJson: "⚠️ I couldn't read that JSON. Send the complete configuration including the curly braces { … }. You can also send a .json file.",
    generateError: "😔 Couldn't generate the file. Make sure the JSON matches the prompt and try again.",
    sendError: "😔 The file was generated, but Telegram couldn't deliver it. Send /start to the bot and try again.",
    notConfigured: "⚠️ The bot is running without BOT_TOKEN. Add BOT_TOKEN to the environment variables.",
    menu: "Pick an action 👇",
    updateApp: "⬇️ Update the app",
    updateBusy: "Already sending the APK, one moment",
    updateScreen: version => `⬇️ <b>Student Planner for Android</b>${version ? `\nLatest version: <b>${version}</b>` : ""}\n\nSending the APK to this chat. Open the file and install it over the old version without uninstalling: your schedule and widgets will be kept.`,
    updateFailed: "⚠️ Couldn't send the APK. Download it in the browser with the button below, or try again a bit later.",
    feedbackAsk: "Hi! How do you like the planner? 🙂\nWhat's wrong and what should be improved?\n\nBe honest, the author reads everything. Tap a button or just type your answer.",
    feedbackOk: "👍 All good",
    feedbackBad: "🤔 Something's wrong",
    feedbackIdea: "💡 I have an idea",
    feedbackWrite: "💬 Write to the author",
    feedbackPrompt: "Write in one text message what is wrong or what to add. The author will receive it with your name.",
    feedbackThanks: "Thank you! 🙌 This will help make the bot better.",
    feedbackTextOnly: "I can only pass on text for now. Please describe it in words.",
    feedbackLimit: "Too many messages in a row. Please try again later.",
    feedbackFailed: "😔 Your message could not be delivered. Please send it again a bit later.",
    aiNote: "🤖 Answered by AI, it can make mistakes",
    aiWait: seconds => `⏳ I'm answering others right now. I'll reply in about ${seconds} s.`,
    aiNotHelpful: "👎 Didn't help",
    aiPassedOn: "Passed on to the author",
    aiExpired: "This question is gone. Please write it again.",
    aiUnknown: "I'm not sure, so I passed your question on to the author.",
    aiWishSaved: "📝 Saved it as a wish.",
    aiWishThanks: "Thank you! 📝 Your wish is saved, the author will see it.",
    aiProblemSent: "🛠 I told the author about the problem.",
    aiOffTopic: "I only help with the planner: the bot, the widget, the app and how to install them. Ask me about that 🙂",
    aiHello: "🙂 I'm here! If you have a question about the bot, the widget or the installation, just type it.",
    aiTooLong: "That question is too long. Please fit it into 1000 characters.",
    aiLimit: "Too many questions in a row. Please try again later.",
    aiTextOnly: "I only understand text. I can't see photos, voice messages, videos or stickers, so please describe it in words.",
    aiPhotoHint: "If this is a photo of your timetable, tap “📸 Photo + AI Prompt”: I'll give you a text that lets ChatGPT or Gemini turn the photo into a schedule.",
    helpAi: "❓ Got a question about the bot, the widget or the installation? Just type it here.\nAI (the Pollinations.ai service) answers and can make mistakes. It receives the text of your questions, your language and phone type, without your name. The author sees questions and answers, they are kept for up to 90 days. Please don't send passwords or personal data here.\nThe AI service is for people aged 16 and over. If you are younger, tap “💬 Write to the author”: a person answers there.",
    helpAuthor: "❓ Got a question about the bot, the widget or the installation? Just type it here and I'll pass it on to the author. Messages are kept for up to 90 days. Please don't send passwords or personal data here.",
    ownerReply: "💬 The author replied to your message",
    help: "Send me the JSON from the prompt and I'll return a ready StudentPlanner.js with installation instructions.",
    guide: `<b>📲 Install the widget in 4 steps</b>

<b>1. Install Scriptable</b>
Open the App Store and install the free <a href="https://apps.apple.com/app/scriptable/id1405459188">Scriptable</a> app.

<b>2. Import StudentPlanner.js</b>
Tap the file above → “Share” → choose <b>Scriptable</b>. The script will appear in your script list.
If the Share menu doesn't work: save the file to “Files”, open Scriptable → “+” → paste the code → name it <b>StudentPlanner</b>.

<b>3. Run the script once</b>
In Scriptable, tap <b>StudentPlanner</b>. It immediately saves your pre-configured schedule.

<b>4. Add the widget to the Home Screen</b>
Long-press an empty area of the Home Screen → “+” → search <b>Scriptable</b> → choose a size → “Add Widget”. Then long-press the widget → “Edit Widget” → Script: <b>StudentPlanner.js</b> → “Done”.

✅ Done! The widget shows your current lesson, bell schedule, tasks and statistics.`
  }
};

function tr(lang, key, ...args) {
  const dict = STRINGS[lang] || STRINGS.en;
  const value = dict[key] !== undefined ? dict[key] : STRINGS.en[key];
  return typeof value === "function" ? value(...args) : value;
}

function detectLang(code) {
  const base = String(code || "").toLowerCase().split(/[-_]/)[0];
  return LANGS.includes(base) ? base : "en";
}

module.exports = { STRINGS, tr, detectLang };

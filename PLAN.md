# План: окремий стиль віджета (без повторного вводу розкладу) + колекція «🏎 Авто / Креслення»

Статус: **у роботі, 21.12.2026**. Погодження: Артем попросив «спочатку проаналізуй… склади короткий план… після цього реалізуй усе повністю».
Попередній план (12 нових стилів) виконано, коміт 314bb10.

## Що є зараз (аналіз)
- **Сервер розклади не зберігає.** `data/users.json` має лише профіль (мова, платформа, лічильники). Розклад живе на пристрої:
  iPhone — у JSON-стані скрипта (`settings.theme` + `settings.styleTweaks` уже окремо від `schedule`), Android — у `ConfigStore`,
  Mini App — чернетка в localStorage. Render free стирає диск при кожному сні, тому зберігати там розклади всіх людей не можна
  (і за AGENTS.md §0.8 це зайві персональні дані).
- iPhone-скрипт сам оновлює код з `/script/latest.js` і **зберігає свій розклад**; Android імпортує конфіг через `/import`.
- Обидві платформи вже малюють «фото-фон» під стилем: iOS `catalogSurfaceImage(..., bgImage)` / `applyWidgetSurface`, Android
  `CatalogWidget.drawOps(photo)` / `WidgetBackground.bitmap(imageUri)`. Обидва макети (картка «ДАЛІ» каталогу і повний
  класичний з блоками) вміють малювати стиль каталогу (`C.catalog`, `ThemePalettes.fromCatalog`).
- Макета `focus_bento` у репозиторії **немає** (жодної гілки). Є два макети: «картка ДАЛІ» (каталог, як на референсі BMW M5)
  і «повний» (класичний: герой, плитки, блоки ДЗ/іспитів). Авто-фони працюватимуть в обох.

## Рішення
1. **`user_widget_style` на сервері, `user_schedule` лишається на пристрої.**
   - Новий стор `DATA_DIR/widget-styles.json` (`src/data/widgetStyles.js`): `userId → { token, style, updatedAt }`,
     style = `theme, tweaks{accent, glass, compact, frame, texture, bgPreset, bgDim, layout}`. Немає жодних даних розкладу.
     Резервна копія — у тому ж закріпленому файлі бекапу, що й користувачі (злиття за `updatedAt`, старий бекап без секції читається).
   - `GET /api/widget-style/:token` (bearer-токен 128 біт, no-store, noindex, ліміт), `POST /api/widget-style` (Mini App, initData).
   - `/api/generate` кладе у конфіг `settings.styleSync = { token, server }` і запам'ятовує стиль з конфігу.
   - Сторінка `/style-link?t=…` під'єднує вже встановлений віджет: iPhone `scriptable:///run/StudentPlanner?styleToken=…`,
     Android `studentplanner://style?t=…&server=…`. Розклад при цьому не чіпається.
   - Пристрій раз на 30 хв (і одразу при відкритті застосунку/скрипта) бере стиль; застосовує лише новіший за свою локальну зміну.
     iPhone: малює віджет → синхронізує → якщо стиль змінився, перемальовує в тому ж запуску. Android: `WidgetRefreshWorker` +
     старт застосунку.
   - **Міграція:** розклад не переноситься (він уже окремо); при першому запуску нової версії iPhone і Android роблять одноразову
     копію стану (`…-before-style-split.json`), нові поля лише додаються, старі конфіги без них працюють як раніше.
2. **Бот:** у головному меню «✏️ Редагувати розклад» (Mini App) і «🎨 Оформлення віджета»: поточний вибір, вкладки
   ✨ Нові / 🎨 Класичні / 🏎 Авто (6 машин, по 2 в ряд), Макет, Затемнення (Низьке/Середнє/Високе), Акцент (як в авто / свій),
   «🔄 Оновити / Отримати віджет». Збереження в 1 клік: «✅ Стиль оновлено — твій розклад збережено!». Розсилки немає.
3. **Колекція «🏎 Авто / Креслення»:** одна тема `auto_blueprint` (обсидіан `#080A0F → #141923`, скло `rgba(20,24,33,.70)`,
   металева рамка, білий/`#A3AAB8`) + реєстр `bgPresets` у `shared/widget-themes.json` (id, назви 4 мовами, акцент, файл, розмір,
   кадр 2×2). Нова машина = один запис + `shared/bg/<id>.jpg`. Затемнення `bgDim`, акцент «як в авто» = `accent: "theme"`.
4. **Картинки:** 6 фонів → JPEG 1344×756, 4:4:4, q≈88 (без «бруду» на лініях) у `shared/bg/`. Сервер віддає `/bg/<id>.jpg`
   (довгий кеш), Android бере їх з assets APK (Gradle уже пакує `shared/`), iPhone завантажує один раз і кешує через
   `FileManager` (далі офлайн). Mini App показує прев'ю з того ж файлу.
5. **Кадрування (одна функція в рушії, JS + Kotlin, еталон golden):** 4×2 — aspect-fill по центру (вся композиція як на
   референсі); 2×2 — aspect-fill по `focus` (крупний вид спереду), 4×4 — уся схема по ширині (contain) на обсидіані з плавним
   переходом зверху/знизу. Ніде не розтягуємо. Поверх — scrim `#080A0F` 30/45/60 %.
6. **Mini App:** третя вкладка «🏎 Авто» поруч із «Нові»/«Класичні», сітка машин по 2, затемнення, макет, акцент; кнопка
   «Застосувати стиль» зберігає стиль на сервер без повторного вводу й генерації.

## Файли
- Нові: `src/data/widgetStyles.js`, `src/bot/widgetStyle.js`, `shared/bg/*.jpg` (6), `scripts/optimize-bg.py`,
  `android-app/.../StyleSync.kt`, тести `test/widget-style.test.js`, `test/auto-blueprint.test.js`, Kotlin-тест у `ThemeEngineTest`.
- Змінені: `shared/widget-themes.json`, `template.js`, `src/schedule/themes.js`, `src/schedule/normalize.js`, `src/web/routes.js`,
  `src/app.js`, `src/bot/ui.js`, `src/bot/handlers.js`, `src/i18n.js`, `src/services/usersBackup.js`, `public/js/app.js`,
  `public/js/catalog-preview.js`, `public/styles.css`, Android `ThemeEngine.kt`, `CatalogWidget.kt`, `WidgetBackground.kt`,
  `ConfigStore.kt`, `ConfigSchema.kt`, `DesignFragment.kt`, `StudentPlannerWidgetProvider.kt`, `WidgetRefreshWorker`,
  `MainActivity.kt`, `AndroidManifest.xml`, еталон golden, `src/assistant/knowledge.md`.

## Ризики
- Синхронізація стилю працює для віджетів, які отримали токен (новий файл/конфіг) або під'єднані посиланням з бота; старі
  встановлення без токена працюють як раніше, поки людина не натисне «🔄 Оновити / Отримати віджет».
- Android-частина дійде до людей лише з новим APK; iPhone — самооновленням скрипта.
- Безкоштовний сервер може спати: синхронізація має короткий тайм-аут і ніколи не блокує показ віджета.
- Коміту, пушу, деплою й розсилки без окремого «так» Артема не буде.

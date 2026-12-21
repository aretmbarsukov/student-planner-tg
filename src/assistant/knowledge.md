# Student Planner knowledge base

Everything the assistant may tell people. It describes the published version only.
Button names are given as uk / ru / en. A section number is cited with every answer.
<!-- For the code: [iphone] or [android] after a heading or at the start of a line keeps it for that phone only; {…} is the title shown to the owner. Both are removed before the AI sees the text. -->

## 1. What it is {Що це}
- Telegram bot that builds a personal timetable widget for the phone home screen. Free, no ads, no subscription.
- iPhone: the bot sends the file StudentPlanner.js, which runs inside the free app Scriptable.
- Android: the bot sends the app Student Planner (StudentPlanner.apk) and a file with the timetable.
- For school and university. Made by one independent author, not by a school or a company.

## 2. Bot menu {Меню бота}
- /start opens the menu, /language changes the language, /help explains how it works.
- «🎨 Відкрити конструктор» / «🎨 Открыть конструктор» / «🎨 Open builder»: build the timetable by hand.
- «📸 Фото + AI-промпт» / «📸 Photo + AI Prompt»: get the timetable from a photo with ChatGPT or Gemini (section 4).
- «🍎 iPhone» and «🤖 Android»: choose the phone. Choose it BEFORE creating the widget, the files differ.
[android] - «⬇️ Оновити застосунок» / «⬇️ Обновить приложение» / «⬇️ Update the app»: newest APK; visible only after choosing Android.
- «💬 Написати автору» / «💬 Написать автору» / «💬 Write to the author»: one text message to the author.
- Languages of the bot and the builder: Ukrainian, Russian, English, Spanish.

## 3. Builder, 5 steps {Конструктор, 5 кроків}
Opens only from the bot button inside Telegram, not in a normal browser. At the end press «Створити віджет» / «Создать виджет», the bot sends the files to the chat.
1. Основа / Basics: group or class name, default room (optional), study days, same or different number of lessons per day, same timetable every week or alternating Week 1 and Week 2 (then: which week is now), holidays (optional).
2. Дзвінки / Звонки / Bells: time of the first lesson, lesson length 20-180 min, break length 0-120 min, separate long breaks. All bells are calculated automatically.
3. Предмети / Предметы / Subjects: name, color (tap the circle), teacher and room (optional).
4. Розклад / Расписание / Timetable: tap a slot and choose a subject or leave it free. There are «copy from previous day» and «clear day». With alternating weeks there are two tabs, Week 1 and Week 2.
5. Дизайн і віконця / Дизайн и блоки / Style & Layout: 12 new styles («✨ Нові стилі», same on both phones; own accent, glass, frame, texture, compact), 16 classic themes (light, dark, OLED…), accent, background, corners, main card, lessons shown, up to 3 number tiles, blocks (timetable, tasks, exams, next day, free windows), rooms, teachers, breaks on/off, grading scale (0-10, 1-12, 1-5 or 0-100) and target average grade, absence limit, name and birthday for a greeting, iPhone lock screen blocks with own text.
[android] - New styles: update the app (section 11).
- A draft is kept by itself for 60 days, also for the same Telegram account on another device: «Продовжити» / «Продолжить» / «Continue» or «Почати заново» / «Начать заново»; after sending, «✏️ Змінити» / «✏️ Изменить» edits the last timetable.
- For a classmate: «📤 Поділитися пресетом» / «📤 Поделиться пресетом» (step 5); «Імпортувати код» / «Импортировать код» loads the code.
- The ⚙️ button changes only the look of the builder itself (color, theme, text size, animations).
- Different lesson lengths inside one day: the builder uses one length; exact bell times can be edited later on the phone.
- «Додай у сітку тижня хоча б один урок»: step 4 is empty. «Попередній розклад ще надсилається»: wait for the files in the bot chat.

## 4. Timetable from a photo {Розклад із фото}
The bot itself does NOT read photos. Steps:
1. Press «📸 Фото + AI-промпт» and copy the text the bot sends.
2. Open ChatGPT or Gemini, send it that text together with the photo of the timetable.
3. Copy the whole answer (JSON with { … }) and paste it into this chat, or send it as a .json or .txt file up to 2 MB.
4. The bot creates the files for the chosen phone.
- A long answer that Telegram splits into several messages is joined by the bot automatically. Comments and extra commas from the AI are fine too.
- «Не вдалося прочитати JSON» or «Розклад прийшов не повністю»: part of the text is missing. Copy everything from the first { to the last }, or send the answer as a .json file.
- Check the result: ChatGPT may read the photo wrong.

## 5. Install on iPhone [iphone] {Установка на iPhone}
1. Install the free app Scriptable from the App Store: https://apps.apple.com/app/scriptable/id1405459188
2. Tap StudentPlanner.js in the chat → Share → Scriptable. If Scriptable is not in the list: save the file to Files, open it, copy all the code, in Scriptable press «+», paste, name it StudentPlanner.
3. Open Scriptable and tap StudentPlanner once. This saves the timetable.
4. Long-press an empty place on the home screen → «+» → find Scriptable → choose a size → Add Widget.
5. Long-press the new widget → Edit Widget → Script: StudentPlanner.js → Done.
- Lock screen: long-press the lock screen → Customize → add a Scriptable widget → choose the script StudentPlanner.
- StudentPlanner.apk is for Android and never works on iPhone. If an iPhone owner received an APK: press «🍎 iPhone» in the menu and create the widget again.

## 6. iPhone problems [iphone] {Проблеми на iPhone}
- The widget is empty or says to choose a script: step 5 of section 5 was skipped.
- The old timetable is still shown: the widget uses the old script. Choose the new script in Edit Widget and run it once.
- The widget is late: iOS decides when to redraw widgets. The script asks for it at the next bell or every 15 minutes, but iOS may delay it. Opening the script in Scriptable and pressing «Готово (оновити віджет)» / «Done» refreshes it.
- An error in the script: the code was copied incompletely. Use Share → Scriptable instead of copying.
- Scriptable is not in the Share list: scroll the row of apps to the end → «Ще» / «Ещё» / «More» → Scriptable. Or save the file to Files (section 5, step 2).
- Scriptable is not in the widget list: open Scriptable once and run StudentPlanner, then look again; restart the iPhone if it is still missing.
- Home screen widgets need iOS 14 or newer, lock screen widgets iOS 16 or newer.

## 7. What the iPhone script can do [iphone] {Що вміє скрипт на iPhone}
Tap StudentPlanner in Scriptable to open the menu: profile and subjects; timetable, bell times, breaks and changes for one date; tasks with a deadline; exams with a grade and average; statistics and weekly goals; reminders; personalization (grading scale 0-10, 1-12, 1-5 or 0-100, language, theme, accent, widget blocks, lock screen, 12/24-hour time, battery, night mode, own background photo, attendance, links such as Zoom or Classroom and notes for subjects); data and backup. Works without internet.
New term (iPhone): «Дані та резервні копії» / «Данные и резервные копии» / «Data & backups» → «🔄 Нова чверть» / «🔄 Новая четверть» / «🔄 New term». Clears absences, deletes past or graded exams; subjects, timetable, tasks stay. Scripts from 15.12.2026 only.
- Data section «Дані та резервні копії» / «Данные и резервные копии»: export to the clipboard or a file, import from the clipboard or a file («Відкрити файл конфігурації (.json)» / «Открыть файл конфигурации (.json)», scripts from 15.12.2026), backup and restore, start the setup again, reset everything.
- Holidays and the current week (scripts from 16.12.2026): «Розклад» / «Расписание» / «Schedule» → «+ Додати канікули» / «+ Добавить каникулы» / «+ Add holidays» and «🔁 Зараз іде: Тиждень 1» / «🔁 Сейчас идёт: Неделя 1». In holidays the widget counts the days left instead of lessons and reminders pause.
- Widget sizes: small, medium, large, and lock screen. Languages: Ukrainian, Russian, English, Spanish.
- «🔔 Нагадування» / «🔔 Напоминания» / «🔔 Reminders»: a notification 5, 10 or 15 min before a lesson, 1 hour before a task deadline (19:00 the day before if the task has no time), 19:00 the evening before an exam. Allow notifications for Scriptable. They are planned whenever the widget refreshes, so keep the widget. Scripts from 15.12.2026.

## 8. Install on Android [android] {Установка на Android}
Needs Android 8.0 or newer. Choose «🤖 Android» in the menu first, then create the widget.
1. Tap StudentPlanner.apk in the chat. If Telegram does not open it, press «⬇️ Скачати APK через браузер» / «⬇️ Скачать APK через браузер» under the file and open the downloaded file in Downloads.
2. Android asks for permission: allow installing from this source (for Telegram, the browser or Files) and go back.
3. Install and open Student Planner.
4. Add the timetable: press the link «🔗 Імпортувати розклад одним дотиком» / «🔗 Импортировать расписание в одно касание» in the bot message, or tap StudentPlanner-config.json, or Share → Student Planner.
5. Add the widget: in the app press «📌 Віджет», or long-press the home screen → Widgets → Student Planner.

## 9. Android problems [android] {Проблеми на Android}
- «Install the app» / «Встановіть застосунок» / «Установите приложение» appears when opening the import link or the json file: the app itself is not installed yet. Install StudentPlanner.apk first (section 8), then open the link again.
- A warning about an unknown app or Google Play Protect («Blocked by Play Protect», «Unsafe app blocked»): normal for apps outside Google Play. Choose «Докладніше» → «Усе одно встановити» / «Подробнее» → «Всё равно установить» / «More details» → «Install anyway», or allow this source. «App scan recommended»: «Scan app», then «Install».
- «App not installed» / «Застосунок не встановлено»: check free space and Android version (8.0+), download the APK again in the browser.
- The link does not work or is expired: links live up to 7 days and may stop earlier after a server restart. Create the widget in the bot again or import StudentPlanner-config.json.
- The json file does not open: in the app open «Дизайн» / «Design» → import from file, or copy the JSON and import from clipboard.
- The widget is late: it refreshes about every 15 minutes, battery saving may delay it. Opening the app refreshes it at once. Turning off battery optimization for Student Planner helps.
- The «📌 Віджет» button does nothing: add the widget through long-press on the home screen → Widgets → Student Planner.
- «There was a problem parsing the package» / «Помилка аналізу пакета» / «Ошибка синтаксического анализа пакета»: the APK was downloaded incompletely, or Android is older than 8.0. Download it again in the browser.
- Phone makers may add own install protection or put apps to sleep (the widget is late); steps differ by brand.

## 10. What the Android app can do [android] {Що вміє застосунок Android}
- Timetable tab: days forward and back, the current and the next lesson, «Редагувати розклад» / «Редактировать расписание» / «Edit schedule», «Предмети» / «Предметы» / «Subjects», «Час уроків» / «Время уроков» / «Class times», «Винятки» / «Исключения» / «Exceptions» (changes or a day off for one date), import and share.
- Cancel a lesson: ✕ next to it → «Тільки сьогодні» / «Только сегодня» / «Only today», «Цього тижня» / «На этой неделе» / «This week» or «Більше ніколи» / «Больше никогда» / «Never again»; «Повернути» / «Вернуть» / «Restore» brings it back. A whole day can be made a day off.
- Tasks tab: add a task with subject, date and time; tap marks it done; long-press edits or deletes.
- Grades tab: grades per subject, average, what grade is needed for the target, exams, present and absent counters, absence limit.
- New term: «🔄 Нова чверть» / «🔄 Новая четверть» / «🔄 New term» at the bottom of the Grades tab, the same plus subject grades. App 1.3.0+.
- Design tab: widget theme, size profile, how many lessons, accent, background, own photo as background, corners, tiles, blocks, night mode, profile, reminders, goals and grading scale (0-10, 1-12, 1-5 or 0-100), language (Ukrainian, Russian, English, Spanish), 12-hour time, battery, import, export, demo timetable, look of the app, update check.
- Statistics: swipe left after the Design tab. Week load, done tasks, streak, average grade, attendance.
- Widget: arrows switch days, tap opens the app. Resize it by long-press; the size profile only changes how much is shown.
- Design → «📅 Навчальний рік» / «📅 Учебный год» (app 1.4.67+): current week, holidays; in holidays the widget counts days left.
- Works without internet after the timetable is imported.
- «🔔 Нагадування» / «🔔 Напоминания» / «🔔 Reminders» in Design: before a lesson (5, 10 or 15 min), task deadlines (1 hour before; 19:00 the day before if no time), exams (19:00 the day before). Allow notifications when Android asks. App 1.4+.

## 11. Changing the timetable and updating {Зміна розкладу й оновлення}
- Small changes are best made on the phone: they keep tasks, exams and attendance.
[iphone] - iPhone: run StudentPlanner in Scriptable → Розклад / Расписание / Schedule.
[android] - Android: the Timetable tab → edit buttons.
- A new timetable from the bot for the same class name keeps phone tasks, grades and absences (versions after 21.12.2026).
[android] - Older app: the import clears tasks and attendance. Newer: confirm first; «Скасувати» undoes it.
[android] - Update the Android app: the app checks by itself and shows a strip «⬆️ Нова версія … · Оновити» / «⬆️ Новая версия … · Обновить» / «⬆️ New version … · Update» above the tabs, «⬆️ Є оновлення» in the widget title (and a notification if allowed). Tap it and confirm in the Android window; Android always asks. Or Design → «Перевірити оновлення» / «Проверить обновления», or the bot menu «⬇️ Оновити застосунок». Install over the old version, do NOT uninstall: the timetable and widgets stay.
[iphone] - Update on iPhone: scripts from 15.12.2026 update themselves about every 6 hours when online and keep all data; «🔄 Оновити скрипт» / «🔄 Обновить скрипт» / «🔄 Update the script» in «Дані та резервні копії» / «Данные и резервные копии» checks at once. An older script: create the widget in the bot again; to keep tasks and grades, export them in the old script (Data section) and import them in the new one.
- New phone: export the data (iPhone: Data section; Android: Design → export JSON) and import it on the new phone.

## 12. Privacy and safety {Приватність і безпека}
- The timetable, tasks and grades are stored on the phone. The bot does not see tasks, grades or attendance added on the phone.
- The builder's draft stays on the phone and in this bot's Telegram cloud storage until «Створити віджет».
- The bot keeps the Telegram name, username, language, phone type and visit times, and questions and answers for up to 90 days, so that the author can help. An import file for Android stays on the server up to 7 days.
- These answers are written by AI: the service Groq, or Pollinations.ai (for people aged 16+) when Groq is busy. It receives the text of the questions, the language and the phone type, without the name or username. Do not send passwords or personal data. «💬 Написати автору» works without AI.
- A question the AI cannot answer goes to the author. The answer comes later in this chat, from the author or from the bot after an update. Questions can be asked again any time.
[android] - The APK asks only for internet, start after reboot, installing its own updates, and notifications with exact alarms for reminders. No access to contacts, camera or location.
[iphone] - The script goes online only to ask the bot's server for its own newer version. It sends no timetable, tasks or grades.

## 13. What does NOT exist {Чого немає}
None of this exists now. Say so plainly and offer the nearest real option if there is one:
- reminders from the bot in Telegram (the phone reminds instead), a choice of reminder sound;
- reading a photo, voice message or PDF by the bot itself (option: section 4);
- App Store or Google Play version (Android is an APK from the bot, iPhone works through Scriptable);
- iPhone app of its own; widget for iPhone without Scriptable;
- version for computer (Windows, Mac), web site or smart watch; special version for tablets;
- sync between phones, cloud account, login, shared timetable that updates for the whole class (option: send the preset code or the file, everyone imports it);
- automatic loading of the timetable from a school site, electronic diary, Google Calendar, Google Classroom, Excel or a picture;
- automatic substitutions from the school: changes are entered by hand;
- loading grades or homework from an electronic diary;
- letter grades (A-F) and scales other than 0-10, 1-12, 1-5 and 0-100;
- more than two alternating weeks;
- several timetables at once in the Android app (on iPhone two scripts from the bot can each have their own widget);
- timetable inside Telegram messages, inline mode, groups and channels;
- AI tutor, homework answers;
- chat with classmates, paid version, ads.

# Student Planner — Telegram Bot, Mini App & Android

This project lets students build a personalized schedule for the iOS Scriptable widget or Android app without editing code.

Create a planner in the Mini App or send schedule JSON to the bot:

1. **Mini App builder** — a five-step wizard for schedule, bells, subjects, weekly grid, and themes/layout.
2. **Photo + AI** — the bot sends a prompt; the student pastes the AI's JSON back.

The bot delivers `StudentPlanner.js` for iOS or the Android APK, personalized configuration, and import instructions. The Android app includes a home-screen widget, tasks, exams, grades, attendance tracking, and 16 themes.

## Requirements

- Node.js 20+
- A Telegram bot token from [@BotFather](https://t.me/BotFather)
- An HTTPS URL for the Mini App in production (Telegram cannot open `http://localhost`)

## Setup

```bash
npm install
```

Create a `.env` file or set the environment variables directly:

| Variable | Required | Description |
| --- | --- | --- |
| `BOT_TOKEN` | yes (for the bot) | Telegram bot token |
| `WEBAPP_URL` | no on Render/Railway | Public HTTPS origin of this server, **without** a trailing slash. The app is served at `/`. On Render it is read from `RENDER_EXTERNAL_URL`; on Railway from `RAILWAY_PUBLIC_DOMAIN`. |
| `WEBHOOK_SECRET` | recommended | Random 32+ byte secret used to authenticate Telegram webhook updates (`secret_token`). Render generates one from `render.yaml`. If unset, the server generates an ephemeral secret and re-registers the webhook on every start. |
| `ADMIN_USERNAME` | no | Owner's Telegram username, with or without `@`; only this account sees admin/testing tools. |
| `ADMIN_IDS` | recommended | Comma-separated numeric Telegram user IDs for the owner account. The first ID also receives the saved user list (see [User list](#user-list)); without it the list is lost on every restart of a free host. |
| `AI_ASSISTANT` | no (default `on`) | `off` switches AI answers off, all questions then go to the owner (see [Questions and the AI assistant](#questions-and-the-ai-assistant)). |
| `GROQ_API_KEY` | no | Free key from [console.groq.com/keys](https://console.groq.com/keys). With it Groq answers questions first, which is smarter and faster; without it, or when Groq is busy, Pollinations answers. |
| `GITHUB_REPO` | no | Repository slug (`owner/repo`) used to fetch the `latest-apk` release asset. |
| `GITHUB_TOKEN` | for private APK releases | Token with read access to the APK release in `GITHUB_REPO`. A local `StudentPlanner.apk` is used as fallback. |
| `TRUST_PROXY` | no (default `1`) | Number of trusted reverse-proxy hops for client IP detection. Set `false` only when Node is exposed directly, otherwise clients can spoof `X-Forwarded-For` and bypass IP rate limits. |
| `PORT` | no (default `3000`) | HTTP port |

Start:

```bash
npm start
```

Open `http://localhost:3000` to preview the Mini App in a browser. The generate button only works inside Telegram, because the server verifies Telegram's signed `initData` when `BOT_TOKEN` is set.

## Deploying

### Option A — Render (easiest)

The repo includes `render.yaml`, so Render can create everything automatically.

1. Push this repo to GitHub.
2. Open **https://render.com/deploy?repo=https://github.com/aretmbarsukov/student-planner-tg** (or Dashboard → **New +** → **Blueprint** → pick the repo).
3. When prompted, paste **`BOT_TOKEN`**. Leave `WEBAPP_URL` unset — Render provides `RENDER_EXTERNAL_URL` automatically.
4. Click **Apply**. After the first deploy, Render shows the public URL, e.g. `https://student-planner-tg.onrender.com`.
5. Open that URL in a browser to check the Mini App, then send `/start` to the bot.

Notes:

- The Free plan may spin down after a period without traffic, which stops the bot until the next request. Use a paid instance (or another always-on host) for a 24/7 bot.
- If you prefer to set the URL manually, add `WEBAPP_URL=https://your-service.onrender.com` (no trailing slash, HTTPS) and redeploy.
- Telegram cannot open `http://localhost` — the public HTTPS URL is required.

### Option B — Railway / Fly.io / VPS

- **Railway:** create a project from the repo, add `BOT_TOKEN`, generate a public domain. `WEBAPP_URL` is derived from `RAILWAY_PUBLIC_DOMAIN` automatically.
- **Fly.io / VPS:** run `npm install` and `npm start` behind HTTPS (Caddy, Nginx + Let's Encrypt, or a platform proxy), set `BOT_TOKEN` and `WEBAPP_URL` to the public origin.

### Option C — Temporary public URL from your computer

Useful for a quick test while the computer is on:

```powershell
npm start
# in a second terminal:
cloudflared tunnel --url http://localhost:3000
```

Cloudflared prints an HTTPS URL such as `https://random-words.trycloudflare.com`. Put it in `WEBAPP_URL` and restart the server. The link dies when the tunnel closes.

When `WEBAPP_URL` is set, the bot automatically registers a Telegram webhook at `${WEBAPP_URL}/webhook` on startup. Without `WEBAPP_URL`, it falls back to long polling. In both modes the Express server and the bot run in the same process.

## How it works

```
Template (template.js)
   └─ /*__USER_CONFIG__*/ null   ← replaced with the normalized user config
        └─ StudentPlanner.js      ← sent to the user by the bot
```

`template.js` is the original Scriptable widget plus:

- an `EMBEDDED_PRESET` slot at the top,
- a unique `presetId` in every generated preset, so each generated script keeps its own state file and never reuses an older cached schedule,
- full `uk` / `ru` / `en` / `es` translations,
- alternating Week 1 / Week 2 support (`timetableB`, `alternatingWeeks`),
- per-subject rooms,
- first-run bootstrap from the embedded preset.

`server.js`:

- normalizes loose AI output (day names, flat lesson records, `weeks`, etc.) into the v3 store schema,
- builds and delivers iOS or Android planner configurations,
- exposes `POST /api/generate` for the Mini App,
- verifies Telegram Mini App `initData` with HMAC-SHA256,
- keeps an ignored local `data/users.json` for user counts and owner-only admin exports (`.xlsx` via `/export_excel`, CSV via `/export_csv`, or raw JSON).

### User list

Everyone who writes to the bot or opens the Mini App is stored by Telegram ID in `data/users.json`:
name, username, platform, first and last visit, number of visits and generated planners. A new visit
is counted after 30 minutes without activity. `/admin` shows the list, most recent first.

Free hosts wipe the disk on restart, so the bot also keeps the file in one silent **pinned message**
in the private chat with the first `ADMIN_IDS` user, and merges it back after each start. That user
must have opened the bot once. Do not delete or unpin the message, and do not pin others in that chat.
If the saved copy cannot be loaded, it is never overwritten; the bot keeps working and tries again.

Every evening at 22:00 Europe/Madrid the same user gets a report: how many people came in the last
day, how many of them are new, and the size of the list. Free hosts sleep, so the `Wake server for
daily report` workflow opens `/health` around that time. GitHub may run it late (the report is then sent
when the server wakes up) and disables it after 60 days without repository activity; re-enable it in
the **Actions** tab. If the server address changes, update `SERVER_URL` in the workflow.

### Feedback

Each user is asked once, in their language, what is wrong and what to improve: five minutes after
the first delivered file or, without a file, an hour after the first visit. Between 22:00 and 9:00
(Europe/Madrid) only people who have just received a file are asked. Answers, and anything sent through
the "Write to the author" button, go to the first `ADMIN_IDS` user at once and are kept in the inbox described below.
While someone is waiting for the question, the server requests its own `/health` every ten minutes,
because a sleeping free host would miss the time.

### Questions and the AI assistant

Any plain text in a private chat is a question, and the answer comes in the same chat. The AI answers it only
from `src/assistant/knowledge.md` and the ready answers (below); the server sends the answer only if it
cites sections that were sent with the question and has no unknown links. Otherwise, and when the AI is off,
over its free limits or not responding, the person is told that the question was passed to the author.
Photos, voice messages, videos and stickers never reach the AI.

Who answers, in order:

1. With `GROQ_API_KEY`, [Groq](https://console.groq.com/docs/rate-limits): `openai/gpt-oss-120b`, then
   `qwen/qwen3.8-27b`. Each free model takes 30 requests a minute and 1000 a day. A model that is over
   its limit rests until the time Groq names; a refused key rests for an hour.
2. The keyless [Classic API of Pollinations](https://github.com/pollinations/pollinations/blob/master/APIDOCS.md).
   It accepts one request per 45 seconds and 100 a day from one IP address. Questions wait in line for up to
   100 seconds; the rest go to the owner. On a shared host other sites may use the same IP.

The service receives the question, up to two previous exchanges, the language, the phone type, the titles of
known wishes and the ready answers that fit the question, without names, usernames or Telegram IDs. Pollinations' policy says it is
for people aged 16 and over, so the help text offers "Write to the author" to younger ones. Limits: 1000
characters per question, 10 questions an hour and 30 a day per person, and requests up to 16,000 characters.

Only the knowledge for the person's phone is sent: sections and lines marked `[iphone]` or `[android]` in
`knowledge.md` go only with questions from that phone. A question that names a phone ("my Samsung") gets
that phone's sections. `{…}` after a heading is its Ukrainian title in the owner's page.

**Ready answers.** `src/assistant/templates.md` holds about 100 short answers to frequent questions: a
`## topic` heading (with `[iphone]` or `[android]` when it is for one phone), a `keys:` line with the words
people use in any language, and the answer. `src/assistant/match.js` picks the ones that fit a question,
together with the owner's own answers (which win a tie), and only those go with it, best first, up to 8 or as
many as fit. The search survives typos, other endings of a word, Russian or Latin spelling ("самсунг",
"samsung", "смасунг") and long messages; a short follow-up is matched together with the previous question.
The `keys` are never sent to the AI. `test/templates.test.js` checks the file and real questions with typos.

Questions, answers, wishes and problems are stored in `data/inbox.json` (up to 500 records, up to 90 days)
and saved in the same pinned message as the user list. Only the first `ADMIN_IDS` user can open them: the
`📥 Питання` button in the bot menu opens `/inbox.html`, where they can reply, mark as done and delete. It also
shows which AI model answered.

The `🧠 ШІ` tab of that page keeps the owner's own answers for the AI (`data/answers.json`, up to 60, a topic
up to 150 characters and an answer up to 600, also in the pinned message). The ones that fit a question go
with it, together with the ready answers. `🧠 Навчити ШІ` under a question you have answered turns your reply
into such an answer. They are sent to the AI service, so they must not contain names or personal data. The tab
also lists the ready answers of the bot and the topics of `knowledge.md`.

**Questions without an answer → Claude → ready answers.** `📋 Скопіювати для Claude` in the questions tab
copies the open questions and problems that the owner has not answered (newest 40), with the phone, the
language, the date and the bot's answer, without names, usernames or IDs. Give the text to Claude: it finds the
answers in the project and adds ready answers. After the update the bot asks the AI again about every question
it could only pass to the author (open, without the owner's reply, not marked "did not help", up to 7 days old)
that has not been tried with the current knowledge (`triedWith` in `data/inbox.json`, a hash of
`knowledge.md` and `templates.md`), up to 30 at each start, and sends the answer as a reply to the
person's message. Questions it still cannot answer stay open for the owner.

**After changing a feature, update `src/assistant/knowledge.md`**, otherwise the assistant gives outdated
answers. To check a changed knowledge base, run about 40 control questions (half an hour, and they use the
free daily limit of your IP address) or only some of them by number:

```bash
node scripts/check-assistant.js
node scripts/check-assistant.js 3 17 22
```

The Android project is in `android-app/`. The `Build Android APK` GitHub Actions workflow builds the app on pushes to `main` and manual dispatch, then updates the `latest-apk` release.

### Publishing an app update

The app checks the latest GitHub release and offers it when its tag is newer than the installed `versionName`. To publish an update:

1. Increase both `versionName` and `versionCode` in `android-app/app/build.gradle.kts`.
2. Describe the changes in `android-app/RELEASE_NOTES.md` (shown in the app).
3. Push to `main`. The workflow publishes the signed APK as release `v<versionName>` once and marks it as latest.

Pushes without a new `versionName` only refresh `latest-apk`, which the bot uses. Updates install over the existing app, with data and widgets kept, only when both APKs are signed with the same key.

### Android release signing

The GitHub APK release uses a stable release keystore so future APKs can update the same installation. Create the keystore locally and back it up securely; never commit it or send it in chat:

```powershell
keytool -genkeypair -v -keystore student-planner-release.jks -alias student-planner -keyalg RSA -keysize 2048 -validity 10000
[Convert]::ToBase64String([IO.File]::ReadAllBytes(".\student-planner-release.jks")) | Set-Clipboard
```

In the repository's **Settings → Secrets and variables → Actions**, create these repository secrets: `ANDROID_KEYSTORE_BASE64` (paste the copied Base64 value), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`student-planner`), and `ANDROID_KEY_PASSWORD`. The APK workflow will fail with a clear message until all four are configured. Keep a secure backup of the keystore and its passwords; losing them prevents signing compatible app updates.

The initial APK was a CI debug build signed with an ephemeral key. Anyone who installed that test build must uninstall it before installing the first stable release, then import their planner configuration again.

## API

`POST /api/generate`

```json
{
  "userId": 123456789,
  "lang": "uk",
  "initData": "<Telegram WebApp initData>",
  "config": { "profile": {}, "schedule": {}, "settings": {} }
}
```

Response:

```json
{ "ok": true, "delivered": true, "deliveryError": null, "group": "10-A" }
```

## Project layout

```
server.js          Entry point: starts Express + the bot, re-exports helpers
src/config.js      Environment variables, limits and paths
src/app.js         Express app factory (middleware, static files, routes)
src/bot/           grammY bot: handlers, UI texts/keyboards, delivery actions
src/schedule/      Timetable helpers, normalization, AI prompt, script builder
src/assistant/     AI assistant: knowledge.md (base), templates.md (ready answers), match.js (typo-tolerant
                   search), knowledge.js, model.js
src/export/        CSV / XLSX admin exports
src/security/      initData verification, admin checks, rate limits
src/services/      APK releases, user list backup, daily report and feedback in Telegram
src/data/          JSON storage for users and share presets
src/web/           HTTP routes and the /import page
public/index.html  Telegram Mini App markup
public/styles.css  Mini App styling (Telegram theme variables)
public/js/         Mini App ES modules: app, telegram, i18n, constants, util, inbox, inbox-copy
template.js        Scriptable widget template with the config marker
package.json       start script and dependencies
StudentPlanner3.js Original widget, kept as a reference
```

## Widget personalization

The iOS widget and the lock-screen widget read these optional fields from the
generated config (the Mini App step **Blocks & layout** writes them for you):

```json
{
  "profile": {
    "name": "Олена",
    "birthday": "2008-02-29"
  },
  "settings": {
    "celebration": { "enabled": true, "showAge": true, "message": "" },
    "lockScreen": {
      "blocks": ["next_lesson", "timer", "day_schedule"],
      "customText": ""
    },
    "layout": { "maxBlocksPerColumn": 3 }
  }
}
```

- **`profile.birthday`** accepts `YYYY-MM-DD`, `DD.MM`, `DD/MM` or `DD-MM`.
  Without a year the age is hidden. The greeting appears only on the local
  calendar day of the device and the normal widget returns automatically the
  next day. A Feb 29 birthday is observed on Feb 28 in common years.
- **`settings.celebration`** turns the greeting off, hides the age, or supplies
  custom text with `{name}` and `{age}` placeholders (max 120 characters).
- **`settings.lockScreen.blocks`** is the ordered list of lock-screen blocks:
  `next_lesson`, `timer`, `day_schedule`, `custom_text`, `date`. The order is
  the display priority; a block without data is skipped, and an empty list
  leaves the lock-screen widget empty. `customText` is used by `custom_text`.
- **`settings.layout.maxBlocksPerColumn`** (1–4, default 3) caps the cards in
  one widget column so a height-limited widget never overlaps text.

`test/widget.test.js` extracts the marked `WIDGET_CORE` block from
`template.js` and tests the exact shipping logic (date parsing, leap years,
time-zone handling, lock-screen block combinations, layout limits).

## Security

Security rules for contributors and AI agents are defined in **[AGENTS.md](AGENTS.md)**.
They are mandatory: validation, per-request authorization, no hardcoded
secrets, and injection prevention are release blockers.

Key runtime protections:

- Every Mini App API request verifies the signed Telegram `initData` and checks
  that the supplied `userId` matches the signature.
- The Telegram webhook requires `WEBHOOK_SECRET` via
  `X-Telegram-Bot-Api-Secret-Token`.
- Admin export and test endpoints require an admin `ADMIN_IDS` entry (or the
  configured admin username) from the verified Telegram user.
- Request bodies, presets, imported Android files, arrays, and lesson numbers
  are size-limited and clamped.
- Public endpoints are rate-limited; share links use 128-bit IDs, expire after
  7 days, and are served with `no-store`.
- `data/` (users, questions and presets) is git-ignored and contains personal
  data. Its saved copy is sent only to the owner's private chat.
- Questions and answers are available only to the first `ADMIN_IDS` user;
  everyone else, other admins too, gets `404`.

Before release, run the checks in `AGENTS.md` §12 (`npm audit`, Gitleaks,
Trivy, Semgrep). Do not commit `.env`, keystores, APKs, or `data/`.

## Notes

- The bot must be started by the user (`/start`) before it can deliver a file.
- The bot and the Mini App are localized in Ukrainian, Russian, English and Spanish; so is the generated widget.
- Theme colors follow `--tg-theme-*`, so the app matches Telegram light/dark themes.

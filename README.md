# Student Planner — Telegram Bot + Mini App

This project lets a student build a ready-to-use **StudentPlanner.js** Scriptable widget without editing any code.

Two ways to generate the script:

1. **Mini App builder** (recommended) — a 4-step wizard: class, bell schedule, subjects, weekly grid.
2. **Photo + AI** — the bot sends a prompt; the student pastes the AI's JSON back and receives the generated script.

In both cases the bot sends `StudentPlanner.js` plus a step-by-step Scriptable installation guide.

## Requirements

- Node.js 18+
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
| `WEBAPP_URL` | yes (for the Mini App) | Public HTTPS origin of this server, **without** a trailing slash. The app is served at `/`. |
| `PORT` | no (default `3000`) | HTTP port |

Start:

```bash
npm start
```

Open `http://localhost:3000` to preview the Mini App in a browser. The generate button only works inside Telegram, because the server verifies Telegram's signed `initData` when `BOT_TOKEN` is set.

## Deploying

1. Deploy this folder to any Node host (Render, Railway, Fly.io, a VPS, …).
2. Set `BOT_TOKEN`, `WEBAPP_URL=https://your-domain.example`, and optionally `PORT`.
3. Make sure the domain uses HTTPS.
4. Open the bot and send `/start` — the **Open builder** button opens the Mini App.

The bot uses long polling, so no webhook or public bot URL is required. The Express server and the bot run in the same process.

## How it works

```
Template (template.js)
   └─ /*__USER_CONFIG__*/ null   ← replaced with the normalized user config
        └─ StudentPlanner.js      ← sent to the user by the bot
```

`template.js` is the original Scriptable widget plus:

- an `EMBEDDED_PRESET` slot at the top,
- full `uk` / `ru` / `en` / `es` translations,
- alternating Week 1 / Week 2 support (`timetableB`, `alternatingWeeks`),
- per-subject rooms,
- first-run bootstrap from the embedded preset.

`server.js`:

- normalizes loose AI output (day names, flat lesson records, `weeks`, etc.) into the v3 store schema,
- builds and sends the script,
- exposes `POST /api/generate` for the Mini App,
- verifies `initData` with HMAC-SHA256 when `BOT_TOKEN` is configured.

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
server.js          Express + Grammy bot, normalization, script generation
template.js        Scriptable widget template with the config marker
public/index.html  Telegram Mini App (4-step wizard)
package.json       start script and dependencies
StudentPlanner3.js Original widget, kept as a reference
```

## Notes

- The bot must be started by the user (`/start`) before it can deliver a file.
- The Mini App is localized in Ukrainian, Russian and English; the generated widget also supports Spanish.
- Theme colors follow `--tg-theme-*`, so the app matches Telegram light/dark themes.

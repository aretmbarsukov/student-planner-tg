# Project: Student Planner (Telegram bot + Mini App + Android widget)

See `AGENTS.md` for full architecture, security and UX rules — it takes precedence on details.

## Stack
- **Backend:** Node.js >= 20 (CommonJS), Express 4, grammY (Telegram bot), dotenv. Entry: `server.js`, code in `src/`.
- **Mini App:** static `public/` (HTML/CSS/JS, no bundler).
- **Widget script:** `template.js` (Scriptable, iOS) — `WIDGET_CORE` block is tested directly.
- **Android:** Kotlin + Gradle 8.5 in `android-app/` (JDK 17, SDK 34). No Gradle wrapper script is committed; use the local Gradle in `.tooling/`.
- **Tests:** built-in `node:test` runner (`test/*.test.js`). No ESLint/Prettier configured; syntax check via `node --check`.

## Commands (PowerShell, from repo root)

Install dependencies:
```powershell
npm ci
```

Tests (quiet, prints only failures + summary):
```powershell
node --test --test-reporter=dot
```

Lint / syntax check of all JS (no output = OK):
```powershell
Get-ChildItem server.js, template.js, src, public/js, scripts, test -Recurse -Include *.js | ForEach-Object { node --check $_.FullName }
```

Dependency audit:
```powershell
npm audit --audit-level=low
```

Build — backend has no build step (Render: `npm ci --omit=dev`, `npm start`). Android debug APK (quiet). `ANDROID_HOME` is not set system-wide and `android-app/local.properties` is absent, so point it at the bundled SDK first or the build fails with "SDK location not found":
```powershell
$env:ANDROID_HOME = (Resolve-Path .tooling\android-sdk).Path; .tooling\gradle-8.5\bin\gradle.bat -p android-app assembleDebug -q
```

Not available in this repo: no `npm run lint`/`build` scripts, no ESLint/Prettier/TypeScript, no Gradle wrapper (`gradlew`). `npm test` works but is verbose; prefer the quiet command above.

Run locally:
```powershell
npm start
```

## Rule: verify after every code change
After each change to code, run before reporting the task as done:
1. Lint/syntax check (command above).
2. Tests: `node --test --test-reporter=dot`.
3. If anything under `android-app/` changed: the Android debug build above.
4. If `package.json`/`package-lock.json` changed: `npm audit --audit-level=low`.

If people can see the change (a feature, button, limit or text), update `src/assistant/knowledge.md`: the AI assistant answers only from it.

Fix all failures caused by the change; never weaken or skip a test to make it pass. Before a release, also run the scanners from `AGENTS.md` §12.

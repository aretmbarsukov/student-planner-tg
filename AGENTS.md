# AGENTS.md — Security Rules for Student Planner

This file is binding for every human or AI agent that writes, reviews, or
refactors code in this repository. Security is a release blocker: a change that
violates these rules MUST NOT be merged, even if it makes a feature work.

Stack covered by these rules:

- **Backend:** Node.js 20+, Express 4, grammY (Telegram Bot API), `dotenv`.
- **Mini App:** vanilla HTML/CSS/JavaScript in `public/index.html`, Telegram
  WebApp `initData`.
- **Generated client:** `template.js` (Scriptable widget for iOS).
- **Android:** Kotlin, Gradle, AppCompat, WorkManager, Gson, app widgets.
- **Delivery:** GitHub Actions → APK release, Render/Railway/Fly/VPS hosting.

Sources of truth for the rules below: OWASP Cheat Sheet Series (Input
Validation, Authentication, Authorization, Injection Prevention, XSS
Prevention, SSRF Prevention, Secrets Management, File Upload, Logging,
REST Security, CI/CD Security), Telegram Mini App `initData` validation
guidance, and the security conventions popularized by
`PatrickJS/awesome-cursorrules`.

---

## 0. Non-negotiable rules

1. **Validate every input at the trust boundary.** Never trust `req.body`,
   `req.query`, `req.params`, headers, Telegram updates, `initData`,
   `localStorage`, imported JSON, deep links, intents, file names, or Android
   content URIs. Validate type, format, length, range, and allowed values
   before use.
2. **Authorize every request and every bot action.** Authentication alone is
   not authorization. Verify the Telegram signature, then verify that the
   authenticated user is allowed to perform the action. Admin endpoints must
   check an explicit admin identity (`ADMIN_IDS` preferred).
3. **Never hardcode secrets.** No bot tokens, GitHub tokens, webhook secrets,
   keystore passwords, private keys, API keys, or admin IDs in source, tests,
   comments, fixtures, logs, screenshots, or commit messages. Use environment
   variables or CI secrets only.
4. **Prevent injection by construction.** Parameterize queries, encode output
   for its context, never build code/HTML/SQL/shell/paths by string
   concatenation with untrusted data, and never pass user input to `eval`,
   `new Function`, `child_process`, `vm`, or a template engine without a
   proven-safe API.
5. **Fail closed.** Missing configuration, failed signature verification,
   unknown users, invalid JSON, and unexpected errors must deny access or
   return a generic error — never fall back to “allow”.
6. **Bound every resource.** Limit request size, array length, string length,
   numeric ranges, loop iterations, file size, download size, and request
   rate. Untrusted numbers must never become array indexes or loop counters
   without clamping.
7. **Do not weaken existing controls.** Removing a validation, an auth check, a
   rate limit, a CSP header, a size limit, or a test requires explicit human
   approval and a written justification in the PR.
8. **Treat personal data as sensitive.** Schedules, names, Telegram IDs,
   usernames, grades, and attendance are personal data. Do not log them, expose
   them publicly, commit them, or keep them longer than necessary.

---

## 1. Input validation (mandatory)

### 1.1 Server-side validation

- Validate on the server even if the Mini App already validates. Client checks
  are UX only.
- Reject unknown or malformed payloads with `400`; do not silently coerce
  arbitrary objects.
- Enforce a maximum body size in Express: `express.json({ limit: MAX_CONFIG_BYTES })`.
  Do not raise the limit without a documented threat-model review.
- Enforce depth/length limits for strings, arrays, and objects before mapping
  them into internal models.
- Clamp all numbers: `Math.min(max, Math.max(min, Math.trunc(value)))`.
- Reject or clamp array indexes and “lesson numbers” to a small constant
  (`MAX_LESSONS_PER_DAY`). Never do `array[userNumber] = value` without a
  bounds check — this is a denial-of-service vector.
- Normalize and re-encode values that leave the system (HTML, CSV, XLSX,
  JSON-in-HTML, JSON-in-JS).
- Treat `undefined`, `null`, `NaN`, `Infinity`, arrays, and objects explicitly;
  do not rely on loose truthiness.

Required helper patterns (already implemented in `server.js`):

```js
function boundedString(value, maxLength) {
  return String(value == null ? "" : value).slice(0, maxLength);
}

const MAX_LESSONS_PER_DAY = 24;
const MAX_SUBJECTS = 300;
const MAX_EXAMS = 300;
const MAX_GRADES = 500;
```

For new endpoints, add a small explicit validator/parser. Do not introduce a
new validation dependency without checking its maintenance status and adding
it to the lockfile via `npm install`.

### 1.2 Telegram `initData`

- Verify the HMAC signature over the decoded `data_check_string` using
  `HMAC_SHA256(bot_token, "WebAppData")`, compare with `crypto.timingSafeEqual`.
- Require a 64-character hex `hash`, reject oversized `initData`, and reject
  stale or future `auth_date` (allow only a small clock skew such as 5 minutes;
  max age is 24 hours today — do not increase it).
- Require a numeric Telegram `user.id`; never accept a client-supplied
  `userId` that differs from the signed `user.id`.
- If `BOT_TOKEN` is absent, authentication MUST fail closed.

### 1.3 Android input

- Limit imported files and HTTP bodies to a fixed maximum (currently 2 MiB) and
  fail with a user-facing error.
- Validate JSON shape and ranges before persisting. Do not trust imported
  `settings`, colors, URLs, IDs, or numeric fields.
- Do not enable WebView JavaScript bridges or file access for imported content.
- Treat `studentplanner://` links and `content://`/`file://` URIs as hostile.
  Only allow `https://` for remote imports; allow cleartext only for local
  development hosts.

---

## 2. Authentication and authorization (mandatory on every request)

- Every state-changing endpoint must authenticate and authorize **before** any
  side effect (file write, bot message, export, APK delivery).
- Never derive identity from `req.body.userId`, `req.query.userId`, a header,
  or a cookie without verifying a signature/MAC that binds that identity.
- Admin checks must be centralized in `isAdmin()` and must use the verified
  Telegram user object. Prefer numeric `ADMIN_IDS`; username-only admin access
  is weaker because usernames can change and be reassigned.
- The Telegram webhook must be protected with `secret_token` and must validate
  `X-Telegram-Bot-Api-Secret-Token`. Never expose an unauthenticated webhook
  that can forge `from.id`/`chat.id` and trigger admin actions.
- The bot’s admin exports and “test delivery” actions must remain admin-only.
- People's questions and wishes (`/api/admin/inbox`) and the owner's answers for
  the AI (`/api/admin/answers`) are visible to the owner only: use `ownerCheck()` /
  `isOwner()`, which is stricter than `isAdmin()`.
- Public share links are **bearer secrets**: they grant access to a schedule.
  Use high-entropy IDs (≥128 bits), expiry, `Cache-Control: no-store`, and
  `X-Robots-Tag: noindex`. Do not log them.
- API responses must not reveal whether a non-admin resource exists; return
  `404` for unauthorized admin resources.

Checklist for a new route:

```js
app.post("/api/example", apiWriteLimiter, async (req, res) => {
  const auth = getVerifiedMiniAppUser(req.body?.initData, req.body?.userId);
  if (!auth.ok) return res.status(401).json({ ok: false, error: "Unauthorized" });
  if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });
  // validate input, then perform the action
});
```

---

## 3. Secrets management

- Secrets live only in environment variables or GitHub Actions secrets:
  `BOT_TOKEN`, `WEBHOOK_SECRET`, `GITHUB_TOKEN`, `ADMIN_IDS`, keystore values.
- `.env` files are never committed. `.env.example` contains names and empty
  values only.
- Do not print secrets, full `initData`, authorization headers, tokens, or
  file contents in logs. Log identifiers, not credentials.
- Do not embed secrets in the Mini App, Android APK, generated
  `StudentPlanner.js`, presets, share links, or error messages.
- GitHub Actions must use repository/environment secrets, never inline values.
  Decode the Android keystore only for the build step and delete it with an
  `if: always()` cleanup step.
- If a secret is exposed: revoke/rotate it immediately, purge it from history,
  and document the incident. Removing it from the latest commit is not enough.
- The GitHub token used for APK download is server-side only; never forward it
  to a client or include it in a URL.

---

## 4. Injection prevention

### 4.1 HTML / DOM (Mini App and server-rendered pages)

- Encode untrusted values with `escapeHtml` before inserting into HTML, and
  prefer `textContent` / `createElement` over `innerHTML`.
- Never interpolate untrusted data into an inline event handler
  (`onclick="..."`). Attach listeners from a nonce-protected script instead.
- When embedding JSON inside `<script>`, escape `<`, `>`, `&`, U+2028, and
  U+2029 (see `jsonForInlineScript`). `JSON.stringify` alone is **not** safe:
  it does not prevent `</script>` breakout.
- Server-rendered HTML with a script must send a CSP with a per-response nonce
  (`script-src 'nonce-...'`, `default-src 'none'`, `base-uri 'none'`,
  `frame-ancestors 'none'`). Do not add `'unsafe-inline'` to `script-src`.
- Do not use `innerHTML` with schedule names, group names, subjects, teachers,
  rooms, notes, URLs, or imported settings unless every part is escaped and
  validated (e.g., colors via `safeColor`).

### 4.2 JavaScript / template generation

- Build generated scripts from `JSON.stringify` of a normalized, bounded
  object; never concatenate raw user strings into executable code.
- Do not add `eval`, `new Function`, `vm.runIn*`, `require(userInput)`, or
  dynamic `import()` of untrusted paths.
- Keep the `/*__USER_CONFIG__*/ null` marker replacement single-shot and use a
  function replacer (`template.replace(marker, () => json)`) to avoid `$&`
  expansion surprises.

### 4.3 Path traversal and file handling

- Never join user input into a filesystem path without an allowlist regex.
  Preset IDs must match `^[A-Za-z0-9_-]{4,32}$`.
- Resolve and verify the final path stays inside the intended directory.
- Write runtime data with restrictive permissions (`0o600` files,
  `0o700` directories where supported) and keep it out of Git.
- Do not serve `data/`, `.env`, keystores, logs, or source maps from Express.

### 4.4 SSRF and outbound requests

- Do not fetch arbitrary user-supplied URLs from the server.
- If an outbound URL is unavoidable, allowlist schemes and hosts, resolve DNS
  and block private/link-local/metadata ranges, disable redirects, set
  connect/read timeouts, and cap response size.
- Android remote imports: allow `https://` only (plus localhost/emulator hosts
  for development), disable redirects, and cap the body to 2 MiB.

### 4.5 Command injection

- Never pass untrusted data to `child_process.exec`, `execSync`, or a shell.
  Use `execFile`/`spawn` with an argument array and a fixed binary only if a
  command is truly required.
- This project currently has no legitimate reason to spawn shell commands from
  request handlers. Do not add one.

### 4.6 CSV / Excel formula injection

- Prefix cells beginning with `=`, `+`, `-`, `@`, tab, or CR with `'` (see
  `csvCell`), and write XLSX strings as inline strings, never as formulas.
- Escape XML special characters in XLSX content (`xmlText`).

### 4.7 NoSQL / SQL / LDAP / XPath

- This project currently uses JSON files, not a database. If a database is
  added, use parameterized queries/ORM bindings, validate operators, and never
  interpolate request data into query strings. Reject objects where a scalar is
  expected (NoSQL operator injection).

---

## 5. Denial of service and resource limits

- Apply rate limits to public and authenticated endpoints. Current budgets:
  `/api/generate` 20/min/IP, `/api/session` 60/min/IP, `/api/admin/*`
  30/min/IP, `/import` and `/api/preset/:id` 120/min/IP. New expensive routes
  must add a limiter.
- Cap request bodies (currently 512 KiB JSON, 64 KiB URL-encoded) and file
  reads (2 MiB Android, 1 MiB presets).
- Cap arrays and loops (`MAX_SUBJECTS`, `MAX_EXAMS`, `MAX_GRADES`,
  `MAX_LESSONS_PER_DAY`, preset count, message chunks).
- Use timeouts on outbound `fetch`/`HttpURLConnection` calls and abort long
  operations.
- Never use an untrusted number as an array length, index, or loop bound.
- Paginate or stream large exports; do not build unbounded strings in memory.

---

## 6. Data protection, logging, and errors

- Keep `data/` (users, questions and presets) out of Git. It contains personal data.
- Never send names, usernames or Telegram IDs to the AI provider, and never log
  question or answer texts, or the `GROQ_API_KEY`. Inbox records expire after 90 days.
  The owner's answers for the AI are sent to the provider with questions: the
  owner's page reminds them to leave out names and personal data.
- Presets expire (currently 7 days) and must be deleted when expired.
- Do not include secrets, full `initData`, tokens, or personal data in logs.
  Server logs may include event names, status codes, and non-sensitive IDs.
- Return generic client errors (`"Generation failed"`, `"Not found"`,
  `"Unauthorized"`). Never return stack traces, internal paths, upstream
  response bodies, or `error.message` from `catch` blocks to clients.
- Admin exports are sensitive: admin-only, private delivery, and no public
  caching.
- Honor least privilege: the app should not request Android permissions,
  storage access, or bot rights it does not need.

---

## 7. Transport and HTTP hardening

- Production must be HTTPS. `WEBAPP_URL` must use `https://`.
- Keep `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and
  `x-powered-by` disabled.
- Sensitive API responses must send `Cache-Control: no-store`.
- Do not add permissive CORS (`*`) to endpoints that accept credentials or
  personal data. Prefer same-origin.
- Set an explicit CSP for any HTML page that renders untrusted content.
- Do not weaken Telegram embedding by removing CSP `frame-ancestors` without a
  documented need.

---

## 8. Telegram bot and webhook rules

- Set the webhook with `secret_token` and validate the secret header; keep
  `WEBHOOK_SECRET` stable in production.
- Treat every update field as untrusted, including `from`, `chat`, `message`,
  `callback_query`, `entities`, and document metadata.
- Admin commands must call `isAdmin(ctx)` using the verified update context.
  Never authorize based on a `callback_data` string alone.
- Do not send personal schedules or user exports to a chat ID that is not the
  authenticated user’s private chat.
- Validate uploaded documents by actual content and size, not only by file
  extension. Never execute or evaluate uploaded content.
- Avoid logging update payloads that contain personal data.

---

## 9. Android-specific rules

- Exported components are attack surface. Export only what the OS or the
  feature requires (launcher, app widget, file-open intents). Keep
  `BootReceiver` non-exported.
- Keep `android:allowBackup="false"` for personal data.
- Keep `android:usesCleartextTraffic="false"`; use HTTPS only.
- Validate and size-limit every `Intent`, deep link, shared text, and content
  URI before parsing.
- Do not add `WebView` with JavaScript enabled, `addJavascriptInterface`, file
  access, or mixed content for untrusted content.
- Do not store secrets in `SharedPreferences`, resources, or the APK.
- Keep release signing keys out of the repository; use CI secrets and clean up
  decoded keystores.
- Keep Gradle dependencies current and run a dependency scan before release.

---

## 10. Supply chain and CI/CD

- Pin GitHub Actions to a full 40-character commit SHA with a version comment.
  Never use mutable tags such as `@v4` for third-party actions.
- Use least privilege: default `permissions: contents: read`, and grant
  `contents: write` only to the release job that needs it.
- Set `persist-credentials: false` on checkout unless the job explicitly needs
  to push with the checkout token.
- Never run untrusted pull-request code with repository secrets. Use
  `pull_request` from forks without secrets, or a separate trusted workflow.
- Commit `package-lock.json`; use `npm ci` in CI and production.
- Review transitive dependency changes. Do not add packages with unknown
  maintainers, install scripts, or excessive permissions without review.
- Run the security scanners before release (see §12).

---

## 11. Secure coding patterns to reuse

```js
// Authenticate + authorize before side effects.
const auth = getVerifiedMiniAppUser(req.body?.initData, req.body?.userId);
if (!auth.ok) return res.status(401).json({ ok: false, error: "Unauthorized" });
if (!isAdmin(auth.user)) return res.status(404).json({ ok: false, error: "Not found" });

// Bound and validate numbers.
const count = Math.min(MAX_LESSONS_PER_DAY, Math.max(0, Math.trunc(Number(value)) || 0));

// Escape HTML.
const safe = escapeHtml(untrusted);

// Embed JSON in HTML safely.
const data = jsonForInlineScript(untrusted);

// Safe preset id.
if (!/^[A-Za-z0-9_-]{4,32}$/.test(String(id))) return null;

// Generic client error.
console.error("operation failed:", error.message);
return res.status(500).json({ ok: false, error: "Internal error" });
```

Anti-patterns — reject in review:

```js
// ❌ identity from the client
const user = req.body.userId;
// ❌ unauthenticated admin action
if (req.body.isAdmin) { ... }
// ❌ secret in source
const BOT_TOKEN = "123456:AA...";
// ❌ XSS
el.innerHTML = `<b>${subject.name}</b>`;
// ❌ JSON-in-script breakout
`<script>const x = ${JSON.stringify(data)}</script>`;
// ❌ DoS
for (let i = 0; i < Number(req.body.count); i++) { ... }
// ❌ traversal
fs.readFile(path.join(dir, req.params.name));
// ❌ command injection
exec(`convert ${req.body.file}`);
// ❌ leaking internals
res.status(500).json({ error: error.stack });
```

---

## 12. Required checks before finishing any change

Run these from the repository root and fix all new findings:

```powershell
node --check server.js
npm audit --audit-level=low
npx gitleaks detect --source . --redact
npx trivy fs . --scanners vuln,secret,misconfig --skip-dirs .tooling --skip-dirs .git
npx semgrep scan --config p/javascript --config p/nodejs --config p/owasp-top-ten --config p/secrets --config p/kotlin
```

If the tools are installed elsewhere, use their local binaries. Do not mark a
task complete while a scanner reports an un-triaged finding.

Additional checks for this stack:

- `git status --short` must not show `.env`, `data/`, `*.apk`, `*.jks`,
  `*.keystore`, logs, or downloaded tools.
- Search the diff for `BOT_TOKEN`, `GITHUB_TOKEN`, `WEBHOOK_SECRET`, `password`,
  `secret`, `eval(`, `new Function`, `innerHTML`, `child_process`, `exec(`,
  `readFile(`, `path.join(`, `fetch(`.
- Confirm every new route has: body limit, validation, authentication,
  authorization, rate limit (if expensive), generic errors, and `no-store` for
  sensitive responses.
- Confirm every new HTML sink uses `escapeHtml`/`textContent` and every
  JSON-in-HTML sink uses `jsonForInlineScript`.
- Confirm every new Android component is exported only if required and every
  imported value is validated and size-limited.
- Add or update tests for the security behavior (authorization failure,
  malformed input, oversized input, invalid signature, expired preset).

---

## 13. AI-agent workflow

When asked to implement a feature:

1. Read this file and the relevant code before editing.
2. State the trust boundaries and the data that crosses them.
3. Implement validation and authorization first, then the feature.
4. Add negative tests (unauthorized, malformed, oversized, expired).
5. Run the checks in §12 and report results.
6. Do not “fix” a failing security test by weakening the control.
7. If a requirement conflicts with these rules, stop and ask the human owner.
8. If a new risk is discovered, document it in the PR and update this file.

Definition of done: the feature works, the checks pass, no new secrets or
personal data are committed, no existing control is weakened, and the change
includes tests for the failure paths.

---

## 14. UX, UI & Architecture Standards

These rules define how features are built and how the product feels. Security
wins on conflict: the OWASP items referenced by the audit (input validation,
authentication, injection, SSRF, file upload, logging, denial of service) are
already normative in §1–§12 and are not repeated here. The required scanners
and CI/CD rules stay in §10 and §12.

### 14.1 Project structure

Backend (Node/Express/grammY) lives in `src/`; `server.js` is an entrypoint only.

```
src/
  config.js              environment, limits, paths (single source of truth)
  app.js                 Express app factory + middleware
  i18n.js                STRINGS / tr / detectLang
  utils/strings.js       boundedString, escapeHtml, jsonForInlineScript
  utils/records.js       merge of records by id and update time (inbox, answers)
  security/              admin.js, initData.js, rateLimit.js
  data/                  users.js, inbox.js, answers.js, presets.js (JSON storage), restore.js
  assistant/             model.js (AI request and answer checks), knowledge.js (sections by phone, ready
                         answers), knowledge.md (base), templates.md (ready answers), match.js (typo-tolerant search)
  schedule/              helpers, normalize, generator, prompt
  export/                csv, xlsx, replies
  services/              apk.js (APK/config delivery)
  bot/                   index, handlers, assistant, feedback, ui (texts + keyboards), actions
  web/                   routes.js, importPage.js
```

Mini App (vanilla HTML/JS, ES modules) lives in `public/`:

```
public/
  index.html             markup only — no <style> and no inline JS
  styles.css             all styling, Telegram theme variables
  js/app.js              wizard state, rendering, event wiring
  js/telegram.js         Telegram SDK bridge (theme, haptics, buttons)
  js/i18n.js             UI translations
  js/constants.js        static data (themes, palettes, block ids)
  js/util.js             pure helpers (escapeHtml, time math, presets)
  inbox.html, inbox.css, js/inbox.js   owner-only page with questions, wishes and answers for the AI
```

Rules:

- Do not add logic to `server.js`; put it in the matching `src/` module.
- One responsibility per module. If a file passes ~400 lines, split it.
- Do not duplicate delivery, validation or formatting logic — import the
  shared service (`src/bot/actions.js`, `src/schedule/normalize.js`, ...).
- Keep `module.exports` of `server.js` stable: tests and tooling import from it.
- New logic belongs in the right module, not in `index.html` and not in an
  inline `<script>`/`<style>` block.

### 14.2 One style for bot texts

- Every user-facing bot string lives in `STRINGS` (`uk`/`ru`/`en`/`es`) and is
  fetched through `tr(lang, key)`. No hardcoded sentences in handlers.
- Keys must exist in all four languages (uk, ru, en, es); English is the fallback.
- Short, friendly, human wording. Explain what to do next, not what failed
  internally: “Не вдалося прочитати JSON. Надішли конфігурацію повністю.”,
  never stack traces, status codes or API error text.
- One emoji per message, at the start. No ALL CAPS, no exclamation spam.
- HTML messages use `parse_mode: "HTML"` and must escape user data with
  `escapeHtml`.

### 14.3 Bot navigation

- Navigate by **editing the current message** (`editMessageText` /
  `editMessageReplyMarkup`), not by sending a new message. Use
  `replaceBotMenu(ctx, ...)` from `src/bot/ui.js`.
- Fall back to delete + send only when Telegram refuses the edit; keep the
  `botMenuMessages` map accurate and treat “message is not modified” as success.
- Every screen has an obvious exit: a `← Меню` / `← Back` button
  (`menu:<lang>`), or `admin:home` inside admin screens. No dead ends.
- A callback must answer with `answerCallbackQuery` so the button stops
  spinning. Errors that matter to the user may use `show_alert: true`.
- Admin-only screens check `isAdmin(ctx)` first and answer with a friendly
  denial.

### 14.4 Mini App look & feel

- Maximum native feel: use the Telegram WebApp SDK and theme variables only.
  Colours must come from `--tg-theme-*` (`bg-color`, `secondary-bg-color`,
  `text-color`, `hint-color`, `button-color`, `button-text-color`,
  `link-color`, `destructive-text-color`, `section-*`). Hardcoded colours are
  allowed only in user-generated widget previews.
- Never ship an empty screen: show skeleton placeholders while content or
  network data is loading (`boot-skeleton`, `skeleton-*` in `styles.css`).
- Use `HapticFeedback` for meaningful moments: step change (`selectionChanged`),
  primary taps (`impactOccurred("light")`), success/error notifications.
- Prefer native `BackButton` and `MainButton` for wizard navigation
  (`public/js/telegram.js`). Hide the in-page nav bar when both are available;
  keep it as the fallback for browsers and older clients.
- Error and success states are short and actionable, and always leave an exit.
- Mobile ergonomics: touch targets ≥ 44–48 px, comfortable spacing, safe-area
  insets (`env(safe-area-inset-*)`), no hover-only affordances.
- All colours, labels and messages respect the selected language.

### 14.5 State, loading and errors (mandatory)

Every asynchronous interaction must implement three states:

1. **Loading** — skeleton, spinner or MainButton progress; controls disabled.
2. **Success** — confirmation + the next logical step (close, back, retry).
3. **Error** — short human message and a way back; log technical detail only
   to the server console.

Never leave a promise unhandled in the UI, never leave a button permanently
disabled, and never present a blank area without a skeleton or placeholder.

### 14.6 Review checklist for agents

- A feature, button or limit that people see has changed → `src/assistant/knowledge.md`
  and the ready answers in `src/assistant/templates.md` say the same; the AI answers only
  from them. A ready answer names real buttons only (check the code) and has no personal data.
- New behaviour lives in the right module, not in `server.js` or `index.html`.
- Bot strings are in `STRINGS`; navigation edits messages; every screen has a
  Back.
- Mini App uses `--tg-theme-*`, haptics, skeletons and native buttons where
  applicable.
- No duplicated helpers; no inline `<style>`/`<script>` in `index.html`.
- `node --check` / `node --input-type=module --check`, `npm test`, and the
  scanners from §12 pass before the change is considered done.

---

## 15. Regression tests

Add negative tests for unauthorized access, malformed JSON, oversized input,
invalid signature, expired preset, missing `BOT_TOKEN`, CSV formula injection
and JSON-in-script breakout (see `test/security.test.js`). A new trust boundary
without a failure-path test is not done.

---

## 16. Security audit summary

- **Missing `BOT_TOKEN`** → authentication fails closed in `verifyInitData`
  and `getVerifiedMiniAppUser`. ✅
- **`initData` HMAC key order** — `secret_key = HMAC_SHA256(key = "WebAppData",
  message = botToken)`, then `hash = HMAC_SHA256(key = secret_key, message =
  data_check_string)`. Swapping key and message breaks every legitimate
  request; the test fixture derives the signature from the spec independently.
  ✅ Correct in `src/security/initData.js` and `test/security.test.js`.
- **Unvalidated AI-prompt JSON** → `normalizeConfig` clamps arrays, numbers and
  string lengths; `createSubjectRegistry` bounds subjects. ✅
- **No rate limiting** → per-IP limits in `src/security/rateLimit.js` on all
  routes. ✅
- **Default `WEBHOOK_SECRET`** → `crypto.randomBytes(32)` fallback with a
  startup warning; set a stable value in production. ✅
- **Subject / preset IDs** → `sanitizeSubjectId` allows
  `^[A-Za-z0-9_-]{1,32}$`; preset IDs allow `^[A-Za-z0-9_-]{4,32}$`. ✅
- **JSON-in-script escaping** → `buildScript` uses `jsonForInlineScript`
  (`<`, `>`, `&`, U+2028, U+2029). ✅
- **CSV formula injection** → `csvCell` prefixes `= + - @`, tab and CR cells
  with `'`. ✅
- **XLSX** → `xlsxCell` writes `t="inlineStr"` strings with `xmlText`
  escaping; no formulas. ✅
- **Path traversal** → preset IDs are validated against the allowlist regex
  before any filesystem access. ✅
- **SSRF** → Android remote imports allow `https://` only (plus localhost for
  development), disable redirects and cap the body at 2 MiB. ✅
- **Logging** → event names and status codes only; no `initData`, tokens or
  personal data. ✅
- **Scanners** → run on every change per §12. Semgrep reports one accepted
  finding: the exported `MainActivity` in `AndroidManifest.xml`, required for
  the launcher and deep links; incoming intents are size-limited and validated
  in `MainActivity.kt`.

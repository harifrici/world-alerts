# Validation log

What the AI produced, how it was checked, what was rejected or rewritten, and why. Newest at the bottom.

## Planning phase (2026-11-30)

- **The AI's reading of "no external services" was rejected.** The AI took it to mean fully offline and recommended a local mail catcher (Mailpit) and mock transports. The user clarified that it means no self-hosted infrastructure, and that third-party APIs are fine (D1).
- **Several AI recommendations were overridden by the user's preference or scope judgment:**
  - Ethereal only, instead of real SMTP with an Ethereal fallback (D2)
  - Category-only alerts, instead of filters (D6)
  - Synchronous sending, instead of a DB queue (D10)
  - Basic auth, instead of a role column (D12)
  - Fastify, instead of Express (D13)
- **Gaps the AI caught in the user's original plan:**
  - There was no user-facing way to set up alerts, which the brief requires (D8).
  - The 3-table model couldn't support dedupe or channel config (D7).
- **Gaps the AI caught when checking the plan against the task doc:**
  - "Something important" was undefined (D14).
  - There was no process capture: decision log, validation log, prompt history, milestone commits (D15).
- **Claim not yet verified:** the AI's statement that CoinGecko is the only reliable keyless markets API is from model knowledge. It will be checked against real endpoints in T15.
- **Mitigation planned:** feed formats for USGS, GDACS, CoinGecko and RSS will be fetched as real payloads before the parsers are written, so no parser rests on AI-recalled field names (Risks in plan.md; T11–T15).

## T1: repo and process scaffolding (2026-11-30)

- **Checked the transcript export before committing it.** It contained the user's email address 3 times, because the session context includes it. `scripts/render-transcript.mjs` now redacts it, and a grep confirmed zero occurrences remain. A grep for secrets (`sk-`, Slack tokens, GitHub tokens, webhook URLs) found only one false positive (`task-04-…` matched `sk-`).
- **The first render was wrong.** The planner skill's injected instructions were labelled as a user prompt. The script now labels them separately, so the prompt history doesn't attribute the skill text to the user as if typed.
- **Known limit:** each export is a snapshot. The end of the T1 turn, including the commit itself, appears only in the next milestone's export.

## T2: scaffold the workspaces (2026-11-30)

- **Environment check before scaffolding found a blocker.** The active Node was v14.18.1 with npm 6. npm 6 has no workspaces support, and the chosen tools refuse to run on it: Vite 8 needs Node ≥ 20.19, Vitest 5 needs ≥ 22.12 (both checked with `npm view <pkg> engines`). Node 24 LTS was already installed through nvm, so it is pinned in `.nvmrc` and in `engines`.
- **Versions came from the registry, not from memory.** Packages were added with `npm i` so the resolved versions are real. TypeScript is held at ~5.9.3 rather than 7.0 (the new native compiler) on purpose, to avoid compiler surprises within a one-day budget (user approved).
- **Install failure: the npm optional-dependency bug (npm/cli#4828).** After several incremental `npm i -w …` calls, `vitest` and `vite build` both failed with "Cannot find native binding". The `@rolldown/binding-darwin-x64` binary had been pruned; the install log said "removed 26 packages". Fixed with a clean reinstall (deleted `node_modules` and the lockfile), as the error message recommended. Confirmed the binding is present afterwards.
- **Bug found in the generated server: the `PORT` collision.** The skeleton read `process.env.PORT`. In dev, the preview runner sets `PORT=5173` for Vite, so Fastify also tried to bind 5173, and the Vite proxy to :3000 got ECONNREFUSED. The page showed "API: down". The cause was found in the server log ("listening at …:5173"). Changed to a dedicated `API_PORT`, read by both the server and the Vite proxy. Unit tests didn't catch this, because they use `inject()` and never bind a port; only running the real dev setup did.
- **Checks run and passing:**
  - `npm test`: the `/api/health` test
  - `npm run typecheck`: both workspaces
  - `npm run build`
  - Prod (`npm start`), probed with curl: `/api/health` returns `{"ok":true}`; `/` and `/admin/users` (SPA fallback) return 200 HTML; `/api/nope` returns a JSON 404, so the SPA fallback doesn't swallow API 404s.
  - Dev (`npm run dev`) in a browser: the proxied health call returns ok; Tailwind is applied (emerald dot from computed style, 24px heading). Screenshot: `process/screenshots/t2-dev-walking-skeleton.jpg`.

## T3: DB schema, migrations and seed (2026-11-30)

- **Native-module risk tested before proposing.** `better-sqlite3` v13 requires Node ≥ 22. A throwaway install in the scratchpad confirmed it builds and runs on Node 24 (SQLite 3.54.1), and that it ships no TS types, so `@types/better-sqlite3` is needed.
- **Read the generated migration SQL instead of trusting the schema file.** Confirmed in `drizzle/0000_*.sql`: CHECK constraints on every enum column, `ON DELETE cascade` on all four FKs, and the unique indexes. Noted, not changed: timestamps have only app-side defaults (`$defaultFn`), so raw SQL inserts must set them; `notifications.event_id` is unindexed (fine at MVP scale).
- **npm optional-dependency bug, second time (esbuild).** After adding drizzle-kit, every `tsx` command failed: "Host version 0.28.2 does not match binary version 0.18.20". `npm ls esbuild` showed the cause: drizzle-kit's old `@esbuild-kit` dependency had its esbuild 0.18 native binary hoisted to the top level, where tsx and Vite's esbuild 0.28 loaded it. A clean reinstall fixed it, and the fix was confirmed by checking each nested `@esbuild/darwin-x64` version. **Takeaway:** after adding packages with native binaries, do a clean install, not an incremental one.
- **First test run had 2 failures out of 12. Both were bugs in the AI-written tests, not in the schema:**
  - **Table-list test:** the `LIKE '\_\_%'` pattern was written inside a JS template literal, where `\_` becomes `_`. The filter therefore excluded every table, and the assertion got `[]`. Replaced with filtering in JS.
  - **CHECK test:** Drizzle wraps driver errors as "Failed to run the query…" and puts the SQLite message on `.cause`. The test now asserts the specific constraint name (`alerts_category_ck`), which is stronger than matching `/CHECK/`.
- **Type error:** `Db = BetterSQLite3Database<schema>` doesn't include `$client` in Drizzle 0.45; only the return type of `drizzle()` does. Fixed the type alias rather than casting at the call sites.
- **Test weaker than it looks:** the FK test would pass even without our `PRAGMA foreign_keys = ON`, because a fresh read-only connection reported `foreign_keys = 1`; better-sqlite3 appears to enable FKs by default. The explicit pragma stays as a guard, but the test doesn't prove it's needed.
- **Checks run and passing:**
  - `npm test` (12/12) and `npm run typecheck`
  - `db:migrate`, then `db:seed` twice: 2 users, 3 channels and 3 alerts (idempotent), bcrypt `$2b$10$` hashes, WAL on, 1 migration recorded
  - `npm start` runs migrations on boot, and health responds
  - The DB file and its WAL file are gitignored
- **Code review (AI, medium effort) reversed one of the AI's own design choices (D25).** The CHECK constraints on category and channel type, which I had proposed and the user approved, would make "add more channels later" destructive. SQLite can't alter a CHECK, so drizzle-kit rebuilds the table, and Drizzle's migrator runs in a transaction where `PRAGMA foreign_keys=OFF` is ignored. Dropping the old `alerts` table would then cascade-delete all notifications, on server start. **Fix:** removed those CHECKs; kept the one on `notifications.status` (a leaf table, so a rebuild cascades nothing). The migration was regenerated as a fresh `0000`, since it had never been committed, and the local dev DB was deleted and re-seeded. The CHECK test now targets `notifications_status_ck`. Tests 12/12, typecheck clean. The other 6 review findings are still open.
- **Code review fix: case-insensitive emails.** `users.email` was unique case-sensitively, so `Alice@…` and `alice@…` could both exist and login could miss. Fixed in two layers: a `normalizeEmail()` helper (trim and lower-case) for every write and lookup (used by the seed now; T4 admin CRUD and T5 login must use it), plus a DB unique index on `lower(email)` as a backstop for any path that skips the helper. The migration was regenerated as a fresh `0000` (still uncommitted) and the local DB re-seeded. New tests cover the case-variant rejection and the helper. Tests 14/14, typecheck clean, seed idempotent.

## T4: admin Basic auth and Users CRUD (2026-11-30)

- **Checked the react-router v8 API instead of assuming it.** v8 is newer than what the AI reliably knows. Imported the installed package and confirmed `BrowserRouter`, `Routes`, `Route`, `NavLink`, `Outlet` and `Navigate` all exist before writing the router.
- **Read `@fastify/basic-auth`'s source and types for the failure path.** Confirmed it sets `WWW-Authenticate` on the reply before passing a 401 error to the error handler, so our custom error handler keeps the header. A test asserts the header.
- **npm optional-dependency bug, third time.** Adding two pure-JS packages removed the esbuild binary ("removed 1 package"). Clean reinstall again. Rule: after any dependency change, do a clean install. Also avoided adding `fastify-plugin` as a direct dependency (it would have meant another install) by registering auth directly on the root instance.
- **Tests passed 39/39 on the first run, so they were mutation-checked before being trusted:**
  - Making `validate` accept any credentials made the 2 wrong-credential tests fail.
  - Adding `passwordHash` to the returned columns made the "never returns the hash" test fail.
  - Both restored afterwards; 40/40 with the session endpoint test.
- **The browser check found a UX gap the tests couldn't catch.** In dev, a background `fetch` that gets a 401 doesn't show the browser's Basic-auth prompt. The page showed the raw plugin message "Missing or bad formatted authorization header", with no way to sign in. Added `GET /api/admin/session`, which sits behind Basic auth and redirects to `/admin/users`: a top-level navigation does trigger the prompt. The UI now shows "Admin sign-in required. Sign in" on any 401.
- **Browser checks, done by clicking through the dev UI** (the pane rejected `user:pass@` URLs, and auth then succeeded on the session navigation):
  - Short password: field error "Password must be at least 8 characters".
  - `ALICE@example.com`: 409 "A user with this email already exists".
  - Create Carol: OK.
  - Edit Carol's email to Bob's: 409.
  - Edit to `Carol.D@Example.com`: saved as `carol.d@example.com`.
  - Delete: the confirm text warns about the cascade, and the row is removed.
  - Screenshot: `process/screenshots/t4-admin-users.jpg`.
- **Production check with curl:**
  - `/admin`, `/admin/users`, `/api/admin/*`: 401 without credentials and with a wrong password, 200 with credentials. `/api/admin/session` returns 302 once authenticated.
  - Static assets, `/` and `/api/health` stay public.
  - The default admin/admin warning is logged at startup.
- **Code review finding fixed in passing:** the DB handle is now passed into `buildApp`, closed in `onClose`, and the server shuts down cleanly on SIGINT/SIGTERM.
- **Code review (AI, medium) found an admin auth bypass that 40 tests, the browser walkthrough and the curl checks all missed.** The guard matched the raw `req.url`, but Fastify's router decodes percent-escapes, so `GET /api/%61dmin/users` returned 200 with no credentials. Confirmed with `inject` before fixing. Every admin endpoint was exposed, including DELETE. All my earlier checks used the canonical spelling only.
  - **Fix:** API routes no longer use URL matching. All `/api/admin/*` routes live in one encapsulated Fastify scope with the Basic-auth `onRequest` hook, so the hook applies to whatever route the router matched, however it was spelled. The production page guard (`/admin` SPA pages) now matches the decoded path.
  - **Regression tests:** 7 encoded API paths (GET/POST/PATCH/DELETE, encoding in different segments), each asserting 401 and that the DB is unchanged; a table for `isAdminPage`, including double-encoded and malformed escapes; and a production-mode page test that runs when `web/dist` exists.
  - **Mutation check:** putting the old raw-URL guard back fails 6 of the 7 bypass tests. The 7th (`/api/admin/%75sers`) is also caught by the old prefix check, as expected. Tests 51/51.
  - **Not fixed, by user decision:** two minor findings from the same review: the stale edit draft in UsersPage, and CSRF hardening for the admin API.

## T5: user login and session (2026-11-30)

- **Session library chosen by dependency inspection.** `@fastify/secure-session` was rejected because it pulls in `sodium-native` (native binaries, our recurring problem). `@fastify/session` was rejected because it needs a session store. Chose `@fastify/cookie` signed cookies (pure JS).
- **npm bug, fourth time, and the root cause found.** After `npm i @fastify/cookie`, a clean `npm ci` still had no esbuild binary: the incremental install had written the broken state into `package-lock.json` itself. Only deleting the lockfile and reinstalling fixes it. Confirmed by checking that `node_modules/@esbuild/darwin-x64` exists in the regenerated lockfile. **Rule now:** after any dependency change, regenerate the lockfile from scratch.
- **Caught my own bad code while writing it.** The first draft of the login handler had a garbled `setSession(...)` call using `arguments` inside an arrow function. Spotted on re-read and fixed before running anything.
- **Applied T4's lesson:** `/api/me` is guarded by an encapsulated route scope, not URL matching. Tests include encoded-path probes (`/api/%6De`, `/%61pi/me`).
- **Tests passed 66/66 on the first run, so 4 mutations were checked; all were caught:**
  1. Ignoring the cookie signature: 2 failures (tampered id, unsigned value).
  2. Removing the TTL check: the expiry test failed.
  3. Trusting the cookie without reloading the user: 2 failures (including deleted user).
  4. Skipping bcrypt for unknown emails: the enumeration test failed.
- **Browser walkthrough (dev):**
  - `/alerts` while signed out redirects to `/login`.
  - Wrong password shows "Invalid email or password".
  - `Alice@Example.com` / seeded test password signs in and returns to `/alerts`.
  - The `sid` cookie isn't visible to JS (httpOnly).
  - Navigating to `/services` afterwards stays signed in.
  - Log out lands on `/login`, `/api/me` returns 401, and `/services` redirects again.
  - Screenshots: `t5-signed-in.jpg`, `t5-login-error.jpg`.
- **Tool artifact, not an app bug:** one screenshot after the wrong-password attempt showed empty fields and no error, while the page text did contain the error. Re-checked with real typing (click, type, Enter): the banner renders. The cause was programmatic form filling in the browser tool.
- **Known gaps (documented, accepted):** no login rate limiting; changing a password doesn't revoke existing sessions (stateless cookie); the cookie isn't `Secure` (plain-http localhost).
- **Code review by a separate AI review agent (read-only, allowed to run throwaway probe tests).** It found no important bugs. It confirmed by probes:
  - Encoded paths can't reach `/api/me` without a session; logout clears the cookie with matching attributes; login CSRF is blocked (text/plain gets 400, form-urlencoded gets 415).
  - No user enumeration through message or timing; the "return to" path can't be used as an open redirect.
  - It reported 6 nits plus a test gap. Before relaying them, I checked that it had deleted its probe file and left nothing behind.
- **Fixed 3 nits plus the test gap (user's choice); left the rest, as documented gaps:**
  - **Empty secret (confirmed by the agent):** `SESSION_SECRET=` passed through `??` and signed cookies with an empty key. Now `||`, plus a hard exit when the secret is under 32 characters. Re-verified by running the server: empty falls back to the dev secret with a warning; `short` exits with code 1; a 32-character secret is used with no warning. My first attempt at this check silently didn't run, because `timeout` doesn't exist on macOS; caught and redone with a background process and curl.
  - **Stale `/api/me` race:** a slow initial `/api/me` 401 could overwrite a successful login. Now an epoch ref discards `/api/me` results that started before a login or logout. **Verified only by code reading and typecheck**; the race was not reproduced in the browser.
  - **Admin catch-all:** unknown `/admin/*` paths fell through to the user app. Added an admin `*` route with an *absolute* target, because a relative `"users"` inside a splat route would resolve under the splat and could loop. Browser-checked: `/admin/does-not-exist` and `/admin/a/b/c` go to `/admin/users`; `/nope` goes to `/login`.
  - **Test gap:** added clock-skew tests (30s behind: OK; 5 min behind: 401) and signed-but-malformed cookie values.
    - The first version of the new test called `app.signCookie` before the plugins had loaded. Fixed with `await app.ready()`.
    - **Mutation check exposed a weak test:** loosening the cookie regex to `/^(-?\d+)\.(\d+)/` still passed. Every malformed value I had chosen was also rejected by later checks (expired timestamp, nonexistent user). Added `${id}.${now}.junk`, which only the anchored regex rejects. The mutant is now caught.
    - Removing the skew check is caught too. Tests 68/68.
  - **Not fixed (user's choice):** logout CSRF via a text/plain form (nuisance only), unhandled logout failure in the UI, and the "return to" path dropping the query string and `#` fragment.

## T6: channel interface, registry and email channel (2026-11-30)

- **Checked the library instead of relying on memory.**
  - Nodemailer is now v10 (Node ≥ 20) and ships its own types. `@types/nodemailer` v8 is outdated for it and wasn't used.
  - Confirmed from its `.d.ts` that `createTestAccount`, `getTestMessageUrl` and `jsonTransport` still exist with the expected signatures.
  - The channel depends on a small `MailSender` type of our own rather than Nodemailer's overloaded transport types.
- **Lockfile regenerated from scratch after adding the dependency (D34).** Confirmed the esbuild and rolldown binaries are present.
- **Security checks in the formatter.** Feed content is untrusted:
  - all HTML is escaped
  - only `http(s)` links are rendered, so `javascript:` and `data:` links are dropped
  - the subject is collapsed to one line, so a `\r\nBcc:` in a title can't inject headers
- **Tests:** 91/91 passed on the first run, so 5 mutations were checked; all were caught:
  1. Escaping disabled.
  2. Any URL scheme allowed.
  3. Subject not collapsed to one line.
  4. Memoization removed (concurrent first sends would create several Ethereal accounts).
  5. A failed account creation cached forever, with no retry.
- **Cleaned up a test I wrote:** the `from` assertion built the expected address with a chain of `.replace()` calls. Replaced it with the literal value.
- **Live run (user approved creating a throwaway Ethereal account through api.nodemailer.com).**
  - `npm run email:sample` (1st run): created an inbox, cached it in `server/data/ethereal.json` (mode 0600, gitignored) and printed a preview URL.
  - 2nd run: reused the cached account; no new account was created.
  - The password wasn't printed; only the inbox user and the cache file path were logged.
- **Checked the preview link in the browser.** Subject, From and To are correct. The literal `<b>…</b>` from the sample body shows as text, so escaping works end to end. "Read more" link and footer present. Screenshot: `t6-ethereal-email-preview.jpg`.
- **New fact for T9/T10:** Ethereal shows "public message view: anyone with this URL can see the message". Preview URLs work like capability links. They're fine for demo data but must only be shown to admins and the recipient, never in public places.
- **Code review (AI, medium) of T6: no important bugs; 6 nits. Two were confirmed with throwaway probes:**
  - an Invalid Date makes `formatEmail` throw `RangeError`
  - `writeFile({mode: 0o600})` leaves an overwritten 0644 cache file at 0644
- **Fixed 3 (user's choice), each with a test and a mutation check (each mutation caught):**
  - **SMTP timeouts** (10 s connect and greeting, 15 s socket) instead of Nodemailer's 2 min / 30 s / 10 min defaults, which could stall the synchronous pipeline.
  - **Invalid `occurredAt`** renders as "time unknown" instead of throwing.
  - **`chmod 0600`** after writing the credentials cache.
- **Live re-send** with the new transport options worked, reusing the cached account; the cache file is `-rw-------`.
- **Left as documented gaps:**
  - Bad cached Ethereal credentials are never replaced automatically (recovery: delete `server/data/ethereal.json`).
  - The user-editable `to` address has no verification (fine with Ethereal; must be addressed before real SMTP).
  - `DATA_DIR` doesn't follow `DATABASE_PATH`.

## T7: user Services page (2026-11-30)

- **Made the channel registry injectable** (`createChannelRegistry`, a `buildApp({ channels })` option). Test apps now default to an **empty** registry, so a test that forgets to inject a fake can't reach the real Ethereal account.
- **A test exposed a real bug in the shared error handler (from T4).** It only passed 4xx statuses through, so a deliberate `HttpError(502, 'Delivery failed: …')` became a generic 500 "Internal server error" and the user never saw why the test send failed. Fixed: `HttpError` always keeps its status and message, because those messages are client-safe by construction; any other error at 5xx stays hidden. New `lib/http.test.ts` covers both, including a non-HttpError carrying `statusCode: 503` with a secret in its message (stays hidden).
- **Mutation checks: 4 run, 1 survived and exposed a weak test.**
  - Dropping the `userId` filter from `GET /api/me/channels` (a cross-user data leak) **passed all tests**. My isolation test had Bob save before Alice, so `rows.find()` happened to return Bob's own row. Added a test where only Alice has saved and Bob must still see his defaults (and nothing of Alice's). The mutant is now caught.
  - These were caught on the first try: storing the raw config instead of the validated one (2 failures); accepting unregistered channels (2); the test send ignoring the saved config (2).
- **Browser walkthrough as Alice (seeded test credentials, real keyboard input):**
  - The card renders from the registry, with Save disabled until something changes.
  - `alice@localhost` passes the browser's `type=email` check but the server rejects it: "Enter a valid email address" appears under the field, so the `config.to` path mapping works end to end.
  - A valid address saves, and a reload shows it persisted.
  - **Send test** sends a live Ethereal message (cached account). The preview shows `To: <Alice.Alerts@example.com>`, the saved address.
  - Screenshot: `t7-services-test-sent.jpg`.
- **Noticed, not fixed (cosmetic):** the test email's footer reuses the normal template ("you subscribed to News"), which is misleading for a test message. Also, the email `to` keeps its capitalisation; that's fine, since an address's local part can be case-sensitive.
- The dev DB now has Alice's email channel pointed at `Alice.Alerts@example.com` (demo data only).
- **Code review (AI, medium) of T7: no important bugs; 3 nits.**
  - **Fixed (user's choice):** an expired session showed "Could not load your services." instead of going back to login.
    - **Fix:** `api()` now emits a session-expired signal on a 401 from `/api/me…` only (admin Basic-auth and login 401s are excluded; regex checked against 6 paths). `AuthProvider` clears the user, so `RequireUser` redirects to `/login` and remembers the page.
    - **Design check before writing:** the obvious version (clear the user on any `/api/me` 401) would have **reintroduced the T5 race**, where a slow pre-login 401 undoes a successful login. So the per-component epoch ref became a module-level auth generation in `api.ts`, bumped on login and logout. 401s from requests started before the latest bump are ignored, both by the listener and by the initial `/api/me` effect.
    - **Browser-verified:**
      - Signed in on `/services`, then killed the session behind the app's back (raw `fetch` to logout: cookie cleared, `/api/me` returns 401, the page still thinks it's signed in).
      - Edited the field and clicked Save: redirected to `/login` with `state.from = /services`.
      - Signed back in: back on `/services`, still signed in a second later (no stale-401 logout). The failed save correctly didn't persist.
      - Restored Alice's demo address afterwards.
    - **Not covered by automated tests:** the web workspace has no test runner yet. Verified manually only.
  - **Left as documented gaps (before real SMTP):** test-send failures show raw transport errors to users, and test sends to the user-editable address aren't throttled.

## T8: user Alerts page (2026-11-30)

- **Shared category metadata** (`src/domain/categories.ts`) puts the D14 importance rules in front of users as descriptions. The email formatter now uses the same labels (no second copy).
- **Applied T7's lesson up front:** the cross-user leak test (only Alice subscribes; Bob must see all off) was written before any mutation run.
- **Mutation checks: 4 run, all caught on the first run:**
  1. GET not scoped to the user.
  2. Unsubscribe deletes the row, which would cascade-delete notification history (D23). The test seeds a notification and asserts it survives an off/on cycle with the same alert id.
  3. PUT writes to a fixed user id.
  4. GET treats any row as enabled.
- **Browser walkthrough as Alice:**
  - The seeded state renders (News and Disasters on).
  - Markets on, then reload: it persisted.
  - **Failure path:** patched `window.fetch` in the page to return 500 for PUT, then clicked Markets off. The switch reverted to on and "Could not save that change" appeared. With the real fetch restored, Markets off saved and the server agrees.
  - **Warning banner:** disabled Alice's email service through the API and reloaded. "You won't receive anything until you enable a delivery service. Go to Services" appears, linking to `/services`. Re-enabled afterwards (demo state restored).
  - Screenshots: `t8-alerts.jpg`, `t8-alerts-no-service-warning.jpg`.
- **Not covered by automated tests:** the web workspace has no test runner yet. The UI behaviour above was verified manually.
- **Code review (AI, medium) of T8: no important bugs; 3 nits, logged and not fixed:**
  - `formatEmail` now throws on a category missing from `CATEGORY_INFO` (it used to render "undefined"). Can happen if a category is later removed while rows remain (no CHECK, D25).
  - Alerts page: a single `pending` slot lets fast toggles on two switches race, so the UI can disagree with the server.
  - Category descriptions name CoinGecko and GDACS, which may be cut (D16). Revisit the text if M5 is cut.

## T9: source interface, manual source and synchronous pipeline (2026-11-30)

- **Pipeline** (`services/pipeline`): first-ingest check, insert with `onConflictDoNothing` (only really-inserted rows go on), match enabled alerts × enabled user channels, send one after another, record a `sent` or `failed` row (error truncated to 500 characters) and keep going after a failure. Unregistered channel types are skipped.
- **Manual event input** (`sources/manual.ts`) is validated with Zod: title required, empty optionals dropped, URL must be `http(s)` (`javascript:` rejected). The email formatter's link filter stays as a second line of defence.
- **Tests:** 19 new tests passed on the first run (138 total), so **6 mutations were checked; all were caught:**
  1. No first-ingest rule.
  2. Ignoring `alerts.enabled`.
  3. Ignoring `userChannels.enabled`.
  4. Ignoring the category.
  5. Aborting on the first failure.
  6. Notifying for every stored event of the source (no dedupe).

  Mutations 2–4 are each caught by one combined test whose exact-recipient assertion (`['target@x']`) distinguishes them.
- **Checked the expectation before the live run:** read the dev DB first. Only Alice has Disasters enabled with email on; Bob only has Markets. So the expected result was exactly one `sent` row, for Alice.
- **Live `npm run pipeline:demo`:** `{ received: 1, inserted: 1, sent: 1, failed: 0, backfilled: false }` and one notification row (alert 2 = Alice/disasters, sent, preview URL). The preview shows `To: <alice@example.com>` with the right subject, severity, source and footer. Screenshot: `t9-pipeline-demo-email.jpg`.
- **Code review (AI, medium) of T9 found an important bug, confirmed by a probe before reporting.** The pipeline didn't validate events. An Invalid Date bound as NULL hit `NOT NULL constraint failed: events.occurred_at`, the transaction rolled back, the valid events in the same batch were lost and `ingest` threw. Nothing was stored, so the next poll would fail the same way, and a single bad RSS `pubDate` would have silenced that source (T12).
  - **Fix:** a Zod check on every event before insert. Missing id, empty title, unknown category or an invalid date rejects that event (logged; new `rejected` count); overlong title, body, URL and severity are truncated. Valid events always go through.
  - **Regression tests:** a mixed good/bad batch, the rejection rules plus truncation, and an all-bad batch. Bypassing the validation fails all 3. Tests 141/141.
  - **Deferred to T10 (user's choice):** inline sequential sends make the admin trigger request wait for every send. The plan is to respond once the event is stored.
- **Unexplained hang:** the first test run after this fix hung for over 3 minutes and was stopped. Rerunning step by step: typecheck 5 s, pipeline tests ms, full suite 6 s, and the exact original command 12 s. Not reproduced. The only difference was that leftover `vitest`/`tsc` processes had been killed first, so a stale process is the likely cause, but this is **not proven**. Added `--testTimeout` when investigating; watch for recurrence.

## T10: admin Alerts and Notifications views, manual trigger (2026-11-30)

- **Addressed the deferred T9 review finding.** The pipeline is split into `store()` (sync) and `notify()`, plus `notifyInBackground()`, which tracks in-flight sends, and `drain()`. The manual trigger stores the event, answers **202** at once and sends in the background. `app.close()` drains before closing the DB, so shutdown doesn't cut sends off mid-write.
- **Tests:** 13 new (154 total), passed on the first run, so **6 mutations were checked; all were caught:**
  1. The trigger awaits sends inline: the "202 while pending" and shutdown tests time out.
  2. The DB is closed before draining.
  3. `drain()` is a no-op.
  4. The status filter is ignored.
  5. The admin alerts view ignores `enabled`.
  6. `before` paging is ignored.
- **How "202 before sending" is tested:** a fake channel's `send` waits on a promise the test controls. The test asserts the 202 arrived with zero sends and zero rows, then releases it, drains, and asserts the row exists. The shutdown test wraps `db.$client.close` to count notification rows at the moment of closing (expected 1).
- **Typecheck caught two `{error && <X/>}` expressions on `unknown` values** that `vite build` accepted (Vite doesn't type-check), so typecheck stays a separate required step.
- **Browser limitation:** the embedded browser pane doesn't show the native Basic-auth dialog. Clicking "Sign in" rendered the 401 JSON body. (In T4 auth succeeded for reasons that weren't clear.) To still test the real UI against the real server, I added a page-level `fetch` shim that adds the dev admin credentials (project default) to `/api/admin` calls, and navigated client-side so it survived. **The native sign-in prompt itself wasn't verified in T10.**
- **Browser walkthrough (admin):**
  - Alerts table matches the DB, and the category filter works.
  - Notifications: the T9 demo row is listed. A bad submit (blank title, `javascript:` URL) shows "Title is required" and "Enter an http(s) URL" on the right fields.
  - A valid Disasters trigger shows "stored, sending in the background". The auto-refresh 1.5 s later already shows the new `sent` row (Alice, `disasters · Red · manual`, View link), and the Ethereal preview confirms `To: <alice@example.com>`.
  - Screenshots: `t10-admin-alerts-filtered.jpg`, `t10-admin-notifications-trigger.jpg`.
- **Privacy catch during the walkthrough:** the dev DB contains a user the human created during manual testing, with their **real email address**, visible in the admin Alerts table. The saved screenshot uses the "subscribed to Disasters" filter, which hides that row. Both saved screenshots were checked for the address (`hasRealEmail: false`).
- **UX limit noticed:** the post-trigger auto-refresh is a fixed 1.5 s. A slow send would appear only after a manual Refresh (it happened to be fast enough here).
- **Code review (AI, medium) of T10: no important bugs; 3 nits, logged and not fixed:**
  - Changing the Notifications filter during "Load more" can append stale rows.
  - The trigger says "sending" even with zero recipients (no count returned).
  - The admin Alerts endpoint is unpaged and O(users × alerts).
- **M2 prompt export:** re-rendered the cumulative session plus the review-agent transcript, redacting the human's email and its local part. Then scanned `process/`, `scripts/`, `plans/`, `docs/`, `server/src` and `web/src` for both (none left), for token and webhook patterns (none), and for the Ethereal password (never printed, so absent).

## T11: scheduler, first-poll rule in production, USGS source (2026-11-30)

- **Fetched a real feed before writing the parser** (user approved the one-off `curl`). The `4.5_day` GeoJSON (22.9 KB, 31 quakes) is saved as `process/scratch/usgs-4.5_day.geojson` and copied as the test fixture. Confirmed the field names instead of assuming them: `id` is top-level (not in `properties`), `time` is epoch ms, and `geometry.coordinates` is `[lon, lat, depthKm]`.
- **Expected test values were read from the file by hand,** not taken from parser output: the 16 ids with M ≥ 5.0, the 4 at exactly M5.0 (boundary), an M4.7 exclusion, and the M7.4 Alaska quake mapped field by field.
- **Corrected my own design before coding:** I had planned to surface the USGS `tsunami` flag. The data dictionary says it marks large *oceanic* events and does **not** mean a tsunami exists. The body now says "Oceanic event: check tsunami.gov for official warnings", and a test asserts no "tsunami warning" wording.
- **Shutdown ordering:** `scheduler.stop()` now waits for running polls, and SIGTERM does stop scheduler → `app.close()` (drains sends) → DB closes. Otherwise a running poll could write to a closed DB.
- **A test bug, not a scheduler bug:** the overlap test left a second gated poll hanging, and `afterEach → stop()` correctly waited for it, so the hook timed out. That confirms `stop()` waits as designed. Fixed by releasing the second poll.
- **Mutation checks: 6 run, all caught:**
  1. Threshold made exclusive.
  2. No `type` filter.
  3. Strict whole-feed parse.
  4. No overlap guard.
  5. No fetch timeout. Caught, but via a `TypeError` in the stub (no signal to listen on) rather than an actual hang; noted.
  6. `stop()` not waiting.

  Tests 170/170.
- **Live check, real USGS + real Ethereal:**
  1. Fresh start: the first poll stored 16 real quakes with `backfilled: true` and 0 notifications (still 2 in the DB).
  2. Deleted the stored M6.8 Mexico quake (`us6000uei4`) from the dev DB. The next poll (15 s interval) reported `received 16, inserted 1, sent 1`. Exactly one notification, to Alice (Disasters).
  3. The email preview shows the right subject, depth 145 km, PAGER green, the careful oceanic note and correct accents ("México"). Screenshot: `t11-usgs-real-quake-email.jpg`.
  4. SIGTERM: the process exited cleanly with 0 error lines in the log.
- **Code review (AI, medium) of T11 found an important duplicate-alert risk, backed by the real data.** We deduped USGS on the preferred `id`, but USGS lists all network ids in `properties.ids`, and the preferred one can change between updates. In the real fixture, 21 of 31 quakes have several ids (the M6.8: `pt26334002`, `us6000uei4`, `attpbhs0`). A preferred-id switch would have re-notified the same quake.
  - **Fix:** `NormalizedEvent.aliases`. USGS passes every network id, and the pipeline skips an event if any alias is already stored as an `externalId` for that source. No schema change.
  - **The tests caught a wrong claim in my own code comment.** I had written that the alias check "also sees events inserted earlier in this batch", but `.filter()` runs over the whole batch before `.map()` inserts anything, so in-batch alias duplicates both got through. The in-batch test failed against the real code. Rewrote it as one check-then-insert loop.
  - **A mutation check exposed a weak test.** "aliases only match within the same source" passed even with the source condition removed: aliases are matched against stored `externalId`s, and the test's shared alias was never stored as one. Rewrote the test so gdacs's alias *is* usgs's stored id. Both alias mutants (check disabled; source ignored) are now caught. Tests 175/175.
- **Startup shutdown race fixed:** a SIGTERM before `listen` resolved could start the scheduler on a closed app. A `shuttingDown` flag now prevents that. **Verified by reading the code only**; `index.ts` isn't unit-tested and the timing window is hard to hit by hand.
- **Documented, not fixed:** after a long outage, the 24 h feed will alert on quakes up to a day old when the server restarts (no max-age rule).

## T12: BBC News RSS source (2026-11-30)

- **User changed the cap from my proposed 10 to 5** (`RSS_MAX_ITEMS`).
- **The real feed checked the URL I'd recalled from memory and changed the design.** `curl` (user approved): HTTP 200, 24 KB, 30 items, the URL is valid. The real data showed:
  - The `guid` is the article URL plus a `#1` suffix. The dedupe id is now the guid **without the fragment** (raw guid kept as an alias), so a `#1` → `#2` revision can't re-notify.
  - Links carry `?at_medium=RSS&at_campaign=rss`; these are stripped from the displayed link only.
  - Items are in editorial order, not by date, so "first 5" = BBC's top 5. A mutation sorting by date is caught.
- **Probed `fast-xml-parser` 5 before writing the parser.** Three behaviours I'd otherwise have got wrong:
  - `guid` with an attribute becomes an object (`{"#text": …}`).
  - A single-item feed gives an object, not an array (fixed with the `isArray` jPath).
  - Numeric references like `&#233;` are **not** decoded by default (fixed with `htmlEntities: true`).

  Each has a test.
- **Caught my own slip:** I added an `rss:check` npm script pointing to a file that was never planned. Removed it before writing code.
- **Expected values were read with Python's ElementTree,** independently of the code under test: top-5 ids in order, item 2 field by field (accents, CDATA, cleaned link).
- **Mutation checks: 6 run, all caught:**
  1. Keeping the `#N` fragment.
  2. Newest-by-date instead of feed order.
  3. No cap.
  4. No `isArray`.
  5. No `htmlEntities`.
  6. Rejecting undated items instead of using fetch time.

  Tests 189/189.
- **Live check (real BBC + real Ethereal):**
  - First poll: `received 5, inserted 5, backfilled` (no notifications). USGS on the same run: `inserted 0` (no new quakes).
  - Deleted the stored GCSE story. The next poll (15 s): `received 5, inserted 1, sent 1`, to Alice (News). The preview is correct. Screenshot: `t12-bbc-real-headline-email.jpg`.
  - Clean SIGTERM, 0 error lines.
- **Code review (AI, medium): no important bugs; 4 nits, logged and not fixed.** All need a misconfigured or untrusted `RSS_FEED_URL`:
  - Possible DOCTYPE entity expansion (library limits not verified).
  - `stripHtml` runs after entity decoding, so a literal `<…>` in a headline is cut.
  - Changing `RSS_FEED_URL` reuses the 'bbc-news' history, so the new feed's top stories are sent at once.
  - Unbounded response size (`res.text()`; same for USGS `res.json()`).

## T13: Slack webhook channel (2026-11-30)

- **Plan approved by the user before coding**, including the host restriction (D53: `hooks.slack.com/services/…` only).
- **Design:**
  - Block Kit: header (plain text), body and meta (mrkdwn, escaped), "Open link" button for http(s) links only.
  - Clipped to Block Kit limits without cutting an entity in half.
  - 10 s timeout and `redirect: 'error'`.
  - Errors carry Slack's reply code (`invalid_token`) but never the URL; a raw fetch error can include it.
- **Caught my own test mistake:** the escaping test scanned the whole message, including the plain-text header, which Slack renders literally and so is intentionally unescaped. Narrowed the test to the mrkdwn parts; the code was right.
- **Mutation checks, Slack channel: 6 run, all caught.**
  1. Escaping only `&`.
  2. Any host accepted.
  3. Re-throwing the raw fetch error.
  4. Ignoring non-2xx.
  5. No half-entity trim.
  6. Following redirects.
- **Pipeline test with the real Slack channel and a mocked fetch:** one user's send goes out, a revoked webhook is recorded as `failed: Slack webhook returned HTTP 403: invalid_token`, and other sends continue.
- **Live check:**
  - The user created a real webhook and pasted it into the Services page themselves; it never appeared in chat.
  - "Send test" arrived in Slack; the user confirmed it with a screenshot.
  - An admin-triggered Disasters event went to Alice by email and Slack, both `sent`. Screenshot: `t13-admin-notifications-email-and-slack.jpg`, with the dev user's real email redacted in the page before capture.
  - The server logs don't contain `hooks.slack.com`.
- **Code review (AI, medium):**
  - **Important, fixed:** a disabled channel couldn't be saved with an empty URL, so a user couldn't clear their webhook. PUT now accepts blank fields when disabled (stored as the registry's field names, blank) and still validates non-blank values and enabling. Mutation checks: 3 run, all caught. Not tried live, because clearing would wipe the user's real webhook.
  - **Nits fixed:** D53 recorded; the success response body is now released.
  - **Nit accepted (known gap):** the Services page shows the saved webhook URL in full to its owner. Masking it is a next step.
- **Tests:** 212/212; typecheck clean.

## T14: GDACS disaster source (2026-11-30)

- **Real data first:** fetched `gdacs.org/xml/rss.xml` (HTTP 200, 548 KB, 179 items) into `process/scratch/` before designing.
  - The feed held only Green alerts, plus one Orange drought that has ended (`iscurrent=false`).
  - That raised three questions the user decided: skip GDACS quakes (D54), alert per level (D55), current events only (D56).
- **The real data also changed two details:**
  - The drought's `fromdate` is 2022, so the event time is the alert's `pubDate` instead (D55). This deviates from the approved plan, which said "event start"; I flagged it to the user.
  - All 15 floods carry a placeholder severity (`value="0"`, "Magnitude 0"), now dropped.
- **Probed `fast-xml-parser` on the real feed first:** namespaced tags stay `gdacs:*`, `guid` and `severity` parse as objects, and the BOM is fine.
- **Fixtures:**
  - **Real:** trimmed, one item per type/level/current combination.
  - **Edited copy:** a header comment says what changed. The flood is set to Orange/current and a quake to Red/current.
  - Expected values were read with Python ElementTree, independently of the code under test.
- **Caught my own slip:** my first `tidy` regex would have turned "Aruba, , Brazil" into "Aruba , Brazil". Checked on the real string, fixed, and tested.
- **Mutation checks: 9, all caught.**
  1. Green included.
  2. EQ not skipped.
  3. Ended events included.
  4. Id without level.
  5. `fromdate` before `pubDate`.
  6. Placeholder severity kept.
  7. https upgrade on any host. My first sed for this was a no-op, widening `http` to `https?`; it "survived" and was re-run correctly.
  8. No `isArray`.
  9. No date check.
- **Process slip:** I ran the mutation checks while the dev server was watching the files. It reloaded each mutated version and polled the real feed. The "ended events included" mutation stored the ended drought in the dev DB as GDACS's first poll (backfilled, 0 sent). I deleted that row and a clean real poll followed. From now on I stop the dev server before mutation runs.
- **Live check:** the real feed gives `received 0`, as expected for today; no screenshot, since there is nothing to show. The notify path is covered by the edited fixture through the real pipeline (first poll silent, Orange alerts, Red alerts again, re-poll and downgrade silent).
- **Code review (AI, medium):**
  - **Important, not fixed in T14 (user: "commit as is"); fixed in T15 (D57):** the first real GDACS alert after deploy will be stored silently. The first-poll rule is "no stored events for this source", and GDACS usually yields none. Proposed fix, kept for later: a `sources` table marked on every poll.
  - **Nits, logged:** no response-size cap (same as RSS); `episodealertlevel` is ignored (it equalled `alertlevel` in all 179 items).
- **Tests:** 226/226; typecheck clean.

## T15: CoinGecko market source, and the first-poll fix (2026-11-30)

- **Real data first:** `/coins/markets` top 10 (keyless, HTTP 200), saved to `process/scratch/` and used as the fixture. Nothing moved 5% (BTC -3.18% was the largest).
  - The top 10 holds two stablecoins: the user chose to keep them (D58).
  - It also holds `figure-heloc` with a `null` 24h change, now skipped.
- **The T14 first-poll gap now hit two sources, so the user approved the fix (D57).**
  - A `sources` table, marked on every poll inside the insert transaction, so a failed batch doesn't end the first-poll state.
  - Migration 0001 is generated by drizzle-kit, plus a hand-added seed `INSERT … SELECT source, MIN(created_at) FROM events`.
  - Tests: an empty first poll counts, an all-rejected first poll counts, a failed transaction doesn't mark, the mark keeps the first time, and the migration seed. The seed test runs the SQL from the migration file itself.
  - **Mutation checks: 5, all caught** (dev server stopped this time): no mark on an empty poll, mark outside the transaction, old "has stored events" rule, MAX instead of MIN, no seed.
- **The edited case is derived in the test from the real fixture,** with every change spelled out at the call site, instead of a second JSON file: BTC -6.2345%, ETH exactly +5% (inclusive threshold), USDT -4.99%. Expected values were read with Python.
- **Caught my own wrong expectation:** I expected "$58,318.00", but the formatter (6 significant digits) gives "$58,318", which is what I wanted (it also keeps "$0.998987" for stablecoins). Corrected the test, not the code.
- **Mutation checks, CoinGecko: 8, 7 caught.**
  1. Exclusive threshold.
  2. Rises only.
  3. Id per timestamp.
  4. Id per coin forever.
  5. No top-N cap.
  6. No 429 branch.
  7. Poll time instead of `last_updated`.

  The survivor, "no null check", is equivalent: `Number.isFinite(null)` is false. The check stays as the type guard.
- **Live check:**
  - Migration 0001 ran on the dev DB: `sources` was seeded with bbc-news, manual and usgs at their earliest events.
  - GDACS and CoinGecko were marked on their first poll. Both gave `received 0`, as expected today.
  - USGS and BBC: no new events, so no backfill and no spurious alerts after the migration.
- **Code review (AI, medium): no important findings. 3 nits, logged, not fixed:**
  - A move still at 5% or more across UTC midnight alerts again (once per calendar day, not per move).
  - The category descriptions hard-code the default thresholds, so env changes make them stale.
  - `manual` gets a `sources` row (harmless).
- **The T14 important finding** (first real GDACS alert swallowed) is now fixed by D57.
- **Tests:** 245/245; typecheck clean.

## T17: user self-registration (2026-11-30)

- **Scope:** this was a non-goal in the original plan, so I proposed it as an addition (T17), touching about 6 files, and got approval first.
  - The user chose: name = email local part, and a plain "already registered" message (D60).
- **Rules shared with the admin form:** the email and password rules moved to `domain/credentials.ts`, so registration and admin user management can't drift. The admin tests still pass, including the changed email message.
- **Tests:** happy path, where the session cookie works for `/api/me` and login works with different capitalisation; mismatch on `confirmPassword`; bad email and short password; duplicate with any capitalisation (existing row untouched, no cookie); extra fields (`name`, `id`) and a missing confirmation rejected; the password hash is never returned.
- **Mutation checks: 7, all caught** (dev server stopped first, per the T14 lesson).
  1. No confirm check.
  2. Not strict.
  3. No auto sign-in.
  4. Duplicate → 500.
  5. Full row returned.
  6. Name = full email.
  7. No email normalization.
- **Live check in the pane:**
  - Login → "Create one" → mismatch error under Confirm.
  - `Alice@Example.com` → "already exists" under Email. Screenshot: `t17-register-duplicate-email.jpg`.
  - A new demo address (`t17.demo@example.com`) → signed in as "t17.demo" on Services with the defaults. Screenshot: `t17-registered-signed-in.jpg`.
  - `/register` while signed in redirects to Services.
- **Code review (AI, medium): no important findings. 3 nits, logged:**
  - Open registration with no verification or rate limit (fine with Ethereal; must come with real SMTP, D59).
  - bcrypt truncates passwords over 72 bytes; applies to admin-set passwords too.
  - Register ignores the "return to" page that Login honours.
- **Tests:** 250/250; server and web typecheck clean.

## T16: README, retrospective and final export (2026-11-30)

- **README claims checked against the code,** not written from memory. The seed's demo users and their channels and alerts were read from `seed.ts`, which corrected my first draft: Bob has email on. Ports, scripts, env variables and the production `serveWeb` switch were checked too.
- **The quick start was verified from a clean clone** (`git clone` into the scratchpad, Node 24):
  - `npm ci` → `npm run db:seed` (migrates a fresh DB, seeds 2 users) → `npm test` 250/250 → `npm run typecheck` → `npm run build`.
  - Before the build, 5 tests were skipped: the production page-guard tests only run once `web/dist` exists. After the build, all 250 ran.
- **`npm start` (production) on a spare port, probed with curl:**
  - `/api/health` → ok
  - `/` and `/register` → 200 HTML
  - `/admin/users` → 401 without credentials, 200 with admin/admin
  - Alice's login → 200

  Stopped afterwards.
- **The retrospective's numbers were re-counted from the logs** before publishing. My first draft said "245+ tests" and "8 reviews with fixes"; the counts are 250 and 9. The 8 human overrules were counted from the "Decided by" column.
- **Plan brought up to date:** status set to complete; the importance table and the backfill rule now match what was built (`sources` table, GDACS and CoinGecko ids).
- **Folded into the README and deleted:** `process/readme-notes.md` (the real-SMTP design and the registration gaps).

## Manual testing round: admin UI fixes

- **Trigger form alignment:** the Title, Details and Link labels sat inside `col-span-2` wrappers, so they stayed inline and their inputs sat lower than Category and Severity. Fixed by making each field label a flex column. Checked by screenshot in the pane.
- **Admin logout (D52):** added a "Log out as admin" button that overwrites the cached Basic credentials. Checked in the pane: after a credentialed XHR the admin API returned 200; after the click it returned 401 and the page went to `/`. Safari is untested (known gap).
- **Review:** one nit fixed (double spacing above field errors after the flex change). The Safari limitation is accepted as D52.
- **Process slip:** a stray `cat > /tmp/x` waited on stdin and hung a command; caught by the timeout and re-run without it.

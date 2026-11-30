# Prompt history

Source: Claude Code session export. Rendered by `scripts/render-transcript.mjs`.

## 🤖➡️ Orchestrator (main Claude session) → review agent

You are doing a read-only code review of uncommitted changes in /Users/frici/sonrisa-task-notifier (a take-home project: world-event alert notifier; TypeScript npm workspaces: `server/` = Fastify 5 + Drizzle ORM + better-sqlite3, `web/` = Vite + React 19 + React Router 8 + Tailwind 4). DO NOT edit, create, or delete any files, and do not commit. You may run read-only commands and the test suite.

## Scope
Review the working-tree changes against HEAD: run `git -C /Users/frici/sonrisa-task-notifier diff HEAD` plus `git status --short` (some new files are untracked — read them fully). Ignore `package-lock.json`, `process/`, `plans/`, screenshots. This change is task T5: user login + cookie sessions. Key files:
- server/src/auth/session.ts (signed cookie `sid=<userId>.<issuedAtMs>` via @fastify/cookie, 7-day TTL, `requireUser` onRequest hook reloads user each request)
- server/src/routes/auth.ts (POST /api/auth/login with dummy-hash bcrypt for unknown emails, POST /api/auth/logout)
- server/src/app.ts (cookie plugin registration; `/api/me` encapsulated scope with requireUser; existing `/api/admin` scope with Basic auth)
- server/src/index.ts (SESSION_SECRET env with dev default + warning)
- server/src/db/schema.ts (`publicUserColumns` moved here), server/src/routes/admin/users.ts (now imports it)
- server/src/routes/auth.test.ts, server/src/test/helpers.ts
- web/src/lib/auth.tsx (AuthProvider, RequireUser), web/src/pages/Login.tsx, web/src/user/UserLayout.tsx, web/src/main.tsx (routes), web/src/components/ComingSoon.tsx, web/src/admin/AdminLayout.tsx; web/src/App.tsx deleted.
Also read enclosing/unchanged code these touch (server/src/lib/http.ts, server/src/auth/admin.ts, web/src/lib/api.ts) — bugs in touched functions are in scope.

## Context / decisions already made (don't re-litigate, but DO flag if the implementation doesn't match them)
- Stateless signed cookie, no server-side revocation (accepted). Password change not revoking sessions: accepted known gap. No login rate limiting: accepted known gap. Cookie not `Secure` (plain-http localhost): accepted.
- Auth must be attached by Fastify encapsulated route scope, never by URL-string matching — a previous review found `/api/%61dmin/users` bypassed a URL-prefix guard. Check that nothing in T5 reintroduces URL-based guarding and that encoded paths can't reach `/api/me` routes unauthenticated.
- Emails are normalized via `normalizeEmail()` (trim+lowercase) on write and lookup; DB has a unique index on lower(email).
- Login must not leak user existence via message or timing.
- Admin (HTTP Basic) and user sessions are independent.

## What to look for
Correctness and security bugs: cookie signing/unsigning edge cases (malformed values, `unsignCookie` return shape, multiple dots, huge numbers, NaN, negative/zero ids), TTL/clock-skew logic, logout actually clearing the cookie with matching attributes, `req.user` typing/leakage, CSRF on user endpoints (SameSite=Lax + JSON-only body parsing — is that actually sufficient given Fastify's default text/plain parser?), session fixation, open redirect in the Login page `from` state, React auth-state races (e.g. login while /api/me in flight, StrictMode double effects), routing mistakes in main.tsx (nested `/*` Routes, admin vs user route precedence, catch-all redirects, `/login` while signed in), error-handler interactions, test gaps (tests that would pass even if the code were broken). Also check against the user's global rule: "For changes touching more than ~2 files, propose a short plan and wait for my OK" — only flag if you can quote a concrete violation (a plan was proposed and approved for T5, so likely none).

## How to work
- To run tests: `cd /Users/frici/sonrisa-task-notifier && PATH=$HOME/.nvm/versions/node/v24.9.0/bin:$PATH npm test` (Node 24 required; the default node on PATH is v14 and will fail). Typecheck: same PATH, `npm run typecheck`.
- When you suspect a bug, try to CONFIRM it — e.g. write a throwaway Vitest file under the scratch dir /private/tmp/claude-501/-Users-frici-sonrisa-task-notifier/58f7d0c4-3de3-4634-b182-318e37d7f49e/scratchpad/ is not on the vitest include path, so instead create a temporary `server/src/zz-review-probe.test.ts`, run `npx vitest run src/zz-review-probe.test.ts` from server/ with the Node 24 PATH, then DELETE that file before finishing (this is the one file you may create; make sure it's gone and `git status` shows no new files from you). Use `makeTestApp()` from server/src/test/helpers.ts and `app.inject(...)`.
- Do not report style preferences.

## Report format (your final message)
A list of findings, most severe first, max 10. For each: `file:line`, severity (`important` = real bug introduced/made worse by this change; `pre_existing`; `nit`), one-line claim, a concrete failure scenario (inputs → wrong result), whether you CONFIRMED it by running something (and how) or it is PLAUSIBLE, and the suggested fix. Then one line confirming the probe file was deleted and tests still pass. If you find nothing real, say so plainly — don't pad.

> 🔧 `Bash` — Show status and diff stats

> 🔧 `Bash` — Show diff and new files

> 🔧 `Bash` — Read related files

> 🔧 `Bash` — Read api, http, admin auth

> 🔧 `Bash` — Check seed, signer, run tests and typecheck

> 🔧 `Bash` — Run temporary probe test

> 🔧 `Bash` — Rerun probe showing console output

> 🔧 `Bash` — Delete probe and check status, env loading

> 🔧 `SubagentHandback`

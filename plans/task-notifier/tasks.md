# Tasks: World-event alert notifier

Plan: [plan.md](plan.md)
Legend: size S (<2h) · M (half day) · L (~1 day). ∥ = can run in parallel with siblings.

**Every task ends with:**
- **Verify:** review the AI output, run the tests or manual checks, and add an entry to `process/validation-log.md` (what was checked, what was rejected or rewritten, and why).
- **Decisions:** any new decision goes into `process/decisions.md`.

**Every milestone ends with:**
- Export the prompt history to `process/prompts/`
- Add screenshots, if there's UI
- Commit with a message that names the milestone

## M0 – Process setup

- [x] **T1 — Repo and process scaffolding** · S
  - Touches: `.gitignore`, `process/*`, `plans/*`, `docs/task.md`
  - Depends on: —
  - Done when:
    - [x] git is initialized and `original-plan.md`, `plan.md` and `tasks.md` are committed
    - [x] `decisions.md` and `validation-log.md` are seeded with the planning-phase entries
    - [x] The planning-session transcript is exported to `process/prompts/`

## M1 – Walking skeleton

- [x] **T2 — Scaffold the workspaces** · S
  - Touches: `package.json`, `server/`, `web/`
  - Depends on: T1
  - Done when:
    - [x] `npm run dev` starts Fastify and Vite, and the SPA calls `GET /api/health`
    - [x] Tailwind styles render
    - [x] `npm test` runs Vitest (one trivial test)

- [x] **T3 — DB schema, migrations and seed** · M
  - Touches: `server/src/db/*`
  - Depends on: T2
  - Done when:
    - [x] Drizzle schema for the 5 tables, including the UNIQUE constraints
    - [x] Migrations apply to a fresh `data.db`
    - [x] The seed creates 2 demo users, each with channels and alerts

- [x] **T4 — Admin Basic auth and Users CRUD** · M · ∥ T5
  - Touches: `server/src/routes/admin/*`, `web/src/admin/*`
  - Depends on: T3
  - Done when:
    - [x] `/admin` and `/api/admin/*` return 401 without credentials and work with admin/admin
    - [x] The admin can create, list, edit and delete users, including setting a password
    - [x] Emails go through `normalizeEmail()` on create and update (D27)

- [x] **T5 — User login and session** · M · ∥ T4
  - Touches: `server/src/routes/auth.ts`, `web/src/pages/Login.tsx`
  - Depends on: T3
  - Done when:
    - [x] A user can log in and out
    - [x] Protected user routes redirect to Login when there's no session
    - [x] Wrong credentials return 401
    - [x] Login looks up `normalizeEmail(input)`, so capitalisation doesn't matter (D27)
    - [x] Tests cover login

## M2 – Email end to end

- [x] **T6 — Channel interface, registry and email adapter (Ethereal)** · M
  - Touches: `server/src/services/channels/*`
  - Depends on: T3
  - Done when:
    - [x] The `Channel` interface and registry exist
    - [x] The email adapter sends through Ethereal and returns the preview URL
    - [x] Unit test with a mocked transport
    - [x] The config schema is validated

- [x] **T7 — User Services view** · M
  - Touches: `server/src/routes/channels.ts`, `web/src/pages/Services.tsx`
  - Depends on: T5, T6
  - Done when:
    - [x] A user can enable or disable email and Slack and edit their settings
    - [x] Invalid config is rejected with a field error
    - [x] The form is driven by the channel registry, so a new channel needs no page rewrite

- [x] **T8 — User Alerts view** · S · ∥ T7
  - Touches: `server/src/routes/alerts.ts`, `web/src/pages/Alerts.tsx`
  - Depends on: T5
  - Done when:
    - [x] Category toggles (News, Markets, Disasters) persist to `alerts`

- [x] **T9 — Source interface, manual source and synchronous pipeline** · M
  - Touches: `server/src/services/sources/*`, `server/src/pipeline/*`
  - Depends on: T6
  - Done when:
    - [x] `ingest()` dedupes events, matches them by category, sends to every enabled channel and writes `notifications` rows (sent or failed, with the error)
    - [x] Re-ingesting the same event sends nothing
    - [x] Tests cover dedupe, matching and the failure path

- [x] **T10 — Admin Alerts and Notifications views, manual trigger** · M
  - Touches: `server/src/routes/admin/*`, `web/src/admin/*`
  - Depends on: T4, T9
  - Done when:
    - [x] The admin sees every alert by user, and every notification with status, error and preview link
    - [x] The trigger form creates a manual event
    - [x] Demo: a subscribed demo user gets an Ethereal email; the screenshot is saved

## M3 – Real sources

- [x] **T11 — Scheduler, backfill rule and USGS source** · M
  - Touches: `server/src/services/sources/usgs/*`, `server/src/scheduler.ts`
  - Depends on: T9
  - Done when:
    - [x] A real USGS payload is saved to `process/scratch/` before the parser is written, and tests use it as a fixture
    - [x] Only events with M ≥ 5.0 (env-configurable) are ingested
    - [x] The first poll notifies nobody; later polls notify subscribers about new events only

- [x] **T12 — News RSS source** · S · ∥ T13
  - Touches: `server/src/services/sources/rss/*`
  - Depends on: T11
  - Done when:
    - [x] The feed URL is configurable and defaults to BBC News top stories. Confirm the URL is live before relying on it.
    - [x] The parser is tested against a real saved fixture
    - [x] Items are deduped on guid or link

## M4 – Slack

- [x] **T13 — Slack webhook adapter** · S · ∥ T12
  - Touches: `server/src/services/channels/slack/*`
  - Depends on: T6
  - Done when:
    - [x] The config schema validates the webhook URL
    - [x] A message is formatted with Block Kit (title, link, source)
    - [x] A non-2xx response is recorded as failed
    - [x] Unit test with mocked fetch
    - [x] A real webhook message reaches Slack; the screenshot is saved

## M5 – Extra sources (cut first if behind)

- [x] **T14 — GDACS source** · S · ∥ T15
  - Touches: `server/src/services/sources/gdacs/*`
  - Depends on: T11
  - Done when:
    - [x] Only Orange and Red alerts are ingested
    - [x] Tests run against a real fixture

- [x] **T15 — CoinGecko source** · S · ∥ T14
  - Touches: `server/src/services/sources/coingecko/*`
  - Depends on: T11
  - Done when:
    - [x] Fires for a top-10 coin with absolute 24h change ≥ 5%, at most once per coin per day
    - [x] A 429 response is handled without crashing
    - [x] Tests run against a real fixture

## Additions after the original plan

- [x] **T17 — User self-registration** · S (requested by the user after M5)
  - Touches: `server/src/routes/auth.ts`, `server/src/domain/credentials.ts`, `web/src/pages/Register.tsx`, `web/src/pages/Login.tsx`, `web/src/lib/auth.tsx`
  - Depends on: T5
  - Done when:
    - [x] A user registers with email, password and confirmation, and is signed in straight away
    - [x] Mismatch, weak password, bad email and duplicate email (any capitalisation) are rejected with field errors
    - [x] Email and password rules are shared with the admin Users form

## M6 – Wrap-up

- [x] **T16 — README, retrospective and final export** · M
  - Touches: `README.md`, `process/*`
  - Depends on: all of the above
  - Done when:
    - [x] README covers setup, running, the architecture, the importance rules, trade-offs, known limitations and next steps
    - [x] Short retrospective: what the AI got wrong and how it was caught
    - [x] Final prompt export, and screenshots are complete

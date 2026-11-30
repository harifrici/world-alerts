# World Alerts: a world-event notifier

A local MVP built from a one-paragraph product brief:

> "We want users to be able to set up alerts so they get notified when something important happens in the world — like breaking news, market movements, natural disasters, that kind of thing. Should work for both email and Slack. Make it flexible enough that we can add more channels later. We need an admin view too."

The app polls five real event sources and decides what counts as "important". Each user picks the categories they care about (News, Markets, Disasters) and gets notified by email and/or Slack. An admin view manages users and shows every alert and every delivery.

This was built together with an AI coding agent (Claude Code). The assignment ([docs/task.md](docs/task.md)) evaluates the process more than the code, so the process records come first below.

## For reviewers: where the process lives

| What | Where |
|---|---|
| The brief and my original plan, verbatim | [plans/task-notifier/original-plan.md](plans/task-notifier/original-plan.md) |
| The refined plan: goals, non-goals, design, risks | [plans/task-notifier/plan.md](plans/task-notifier/plan.md) |
| Task breakdown (T1–T17) with acceptance criteria, all ticked | [plans/task-notifier/tasks.md](plans/task-notifier/tasks.md) |
| **Decision log**: 60 decisions, each saying who decided (me, the AI, or the AI overruled) | [process/decisions.md](process/decisions.md) |
| **Validation log**: per task, what was checked, rejected or rewritten | [process/validation-log.md](process/validation-log.md) |
| **Retrospective**: what the AI got wrong and how it was caught | [process/retrospective.md](process/retrospective.md) |
| Full prompt history (rendered, plus the raw export) | [process/prompts/](process/prompts/README.md) |
| Real feed payloads fetched before writing each parser | [process/scratch/](process/scratch/) |
| Screenshots from every UI milestone | [process/screenshots/](process/screenshots/) |
| Milestone commits (M0 → M6) | `git log --oneline` |

How the work was run:
- **Plan first:** the AI and I refined my plan and validated it against the task doc before any code was written.
- **Then task by task.** Each task ended with tests and a live check, and then an AI code review before the commit.
- **Mutation checks:** when a new test suite passed on its first run, we broke the code on purpose and confirmed the tests caught it.
- **Real data:** every parser was written against a real payload fetched first, never against field names the AI remembered.

## Quick start

Requirements: **Node 24** (`.nvmrc`; npm 6 and Node < 22 can't run the toolchain, see D19).

```bash
nvm use
```

```bash
npm ci
```

```bash
npm run db:seed
```

```bash
npm run dev
```

- **App:** http://localhost:5173 (Vite; `/api` is proxied to Fastify on port 3000). Migrations run automatically when the server starts.
- **Demo users** (created by the seed; test values only):
  - `alice@example.com` / `password123`: News and Disasters, email on
  - `bob@example.com` / `password123`: Markets, email on
- **Create your own account:** `/register` (email + password).
- **Admin:** http://localhost:5173/admin, using HTTP Basic auth `admin` / `admin` (set `ADMIN_USER` / `ADMIN_PASS`; a startup warning reminds you).

Production-style run (Fastify serves the built SPA on one port):

```bash
npm run build && npm start
```

Then open http://localhost:3000.

Tests and type checks:

```bash
npm test && npm run typecheck
```

Configuration lives in [server/.env.example](server/.env.example) (copy it to `server/.env`; every variable is optional). `POLLING=off` disables the sources, for example while working on the UI.

### Demo walkthrough

1. **Sign in** as Alice. On **Services**, email is enabled. Click **Send test**.
2. **Email is captured by [Ethereal](https://ethereal.email)**, a test SMTP service: nothing reaches a real inbox (see "Real email sending" below). The admin **Notifications** view links to the preview of every sent email.
3. **Alerts:** toggle categories.
4. **Admin → Notifications → Trigger event:** creates a manual event that is sent at once to everyone subscribed to its category. This is the reliable demo path, because real sources only fire when something important actually happens.
5. **Slack (optional):**
   1. Create an incoming webhook at api.slack.com/apps → Incoming Webhooks → Add New Webhook.
   2. Paste the URL on **Services → Slack**, enable it and click **Send test**.

   The webhook URL is a secret. It's stored only in the local database, never logged, and never included in error messages.

## Architecture

```mermaid
flowchart LR
  subgraph Sources[services/sources: importance filters live here]
    U[usgs] & R[rss: BBC] & G[gdacs] & C[coingecko] & M[manual: admin trigger]
  end
  S[scheduler: one timer per source] --> U & R & G & C
  U & R & G & C & M -->|NormalizedEvent| P[pipeline]
  P -->|validate · dedupe · first-poll rule| DB[(SQLite)]
  P -->|enabled alerts × enabled channels| Ch[services/channels registry]
  Ch --> E[email: Nodemailer to Ethereal] & SL[slack: incoming webhook]
  P -->|notifications row: sent / failed + error| DB
  Web[React SPA: user app + /admin] --> API[Fastify API] --> DB
```

- **Stack:**
  - TypeScript end to end, in npm workspaces.
  - **`server/`:** Fastify 5, Zod 4, Drizzle ORM + better-sqlite3 (WAL), bcryptjs, Nodemailer 10, fast-xml-parser 5.
  - **`web/`:** Vite, React 19, React Router, Tailwind 4.
  - Vitest for tests.
- **Data model:**
  - `users`
  - `user_channels`: per-user channel config, validated by each channel's schema
  - `alerts`: user × category subscription
  - `events`: unique per source and external id
  - `notifications`: one row per alert × event × channel, `sent` or `failed` with the error and an Ethereal preview link
  - `sources`: which sources have completed a poll
- **Pipeline** (`server/src/services/pipeline`), synchronous by design (D10):
  1. Validate each event. One malformed item never aborts a batch.
  2. Dedupe on (source, external id) plus alias ids. A USGS quake can change its preferred id.
  3. Apply the first-poll rule: a source's first poll stores events without notifying, so starting the server doesn't flood users with the current feed. Manual events always notify.
  4. Match enabled alerts with each user's enabled channels.
  5. Send one at a time, with timeouts, and record every attempt. A failure never stops other sends.

  Admin triggers return **202** and send in the background. Shutdown order: scheduler → drain sends → close DB.
- **Auth:**
  - **Users:** email + password, with a signed httpOnly cookie session (7-day TTL).
  - **Admin:** separate HTTP Basic auth from env, applied to an encapsulated Fastify route scope. URL matching was replaced after a percent-encoding bypass found in review (D31).

### Adding a channel or a source

- **Channel:** implement `Channel` (`server/src/services/channels/types.ts`): `type`, `label`, a Zod `configSchema`, `configFields`, `defaultConfig`, `send`. Then add it to the registry in `channels/index.ts`.
  - The **Services page renders its form from the registry**, so the UI needs no changes; Slack was added this way.
  - New channel types also need adding to `CHANNEL_TYPES` in the schema. There are deliberately no CHECK constraints, so this needs no table rebuild (D25).
- **Source:** implement `Source` (`server/src/services/sources/types.ts`): `name`, `category`, `intervalMs`, `fetch()` returning only *important* events. Then add it to the scheduler list in `server/src/index.ts`.

## What counts as "something important"

Users only pick categories. Importance is decided per source and is configurable through env (D14):

| Source | Category | Important when | Deduped as |
|---|---|---|---|
| [USGS](https://earthquake.usgs.gov) earthquakes, polled every 5 min | Disasters | magnitude ≥ 5.0 (`USGS_MIN_MAGNITUDE`), type `earthquake` | USGS id, plus every network id as an alias |
| [GDACS](https://www.gdacs.org) disaster alerts, every 15 min | Disasters | **Orange or Red**, event still current, **not an earthquake** (USGS covers those, D54) | event + alert level, so an escalation to Red alerts again (D55) |
| [CoinGecko](https://www.coingecko.com) markets, every 10 min | Markets | a **top-10** coin moving **≥ 5%** in 24h, up or down, stablecoins included (D58) | coin + UTC day, so at most one alert per coin per day |
| [BBC News](https://feeds.bbci.co.uk/news/rss.xml) top stories, every 10 min | News | among the feed's **first 5 items**, in editorial order (`RSS_MAX_ITEMS`, D49) | guid without its `#N` revision suffix |
| Manual (admin trigger) | any | always | generated id |

The News rule is the weakest: "important" means "a BBC editor put it in the top five". It's honest and transparent, but it's a proxy. Markets is crypto-only, since CoinGecko is keyless and stock APIs need keys (D5). On a quiet day, GDACS and CoinGecko legitimately produce nothing.

## Key decisions and trade-offs

The full reasoning is in [process/decisions.md](process/decisions.md); these shaped the product most:

- **Category-only alerts + source thresholds** (D6, D14):
  - Users get one simple choice.
  - The definition of "important" stays in one place per source, documented and testable.
  - Trade-off: no keyword or severity filters per user.
- **Synchronous pipeline, no queue** (D10):
  - The simplest thing that works, made safe with send timeouts, per-attempt records and background sends for HTTP requests.
  - Trade-off: no retries; a failed send stays failed.
- **Every enabled channel gets every alert** (D9):
  - Per-alert channel choice is a later step (an `alert_channels` table).
- **Ethereal instead of real SMTP** (D2, D59):
  - Zero setup for reviewers, and no way to spam real inboxes from a demo.
  - Real Slack webhooks, because they need no OAuth (D3).
- **Admin as Basic auth from env, separate from users** (D12):
  - No role column, so no privilege escalation through user records.
  - Trade-offs: the browser handles the login prompt, and logout is best-effort (D52).
- **First-poll rule tracked in a `sources` table** (D57):
  - Initially inferred from "has stored events" to avoid a table (D17).
  - Review showed that silently swallows the first *real* alert of sparse sources, so the table came back in T15.
- **Open self-registration** (T17, D60):
  - Added after the core, on request.
  - Trade-off: no email verification or rate limiting yet (see Known limitations).

## Real email sending (designed, deferred: D59)

Email currently goes to Ethereal only. Adding real delivery is small, but must come with a guard.

**Change** (about 2 files plus tests):
- The email channel already sends over plain SMTP via Nodemailer; only `services/channels/email/ethereal.ts` is Ethereal-specific.
- If `SMTP_HOST` is set, build the transport from `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM`, with the existing timeouts. Otherwise keep Ethereal.
- Real sends have no preview link. Nodemailer already returns none for them, so the pipeline and the admin view need no change.

**Providers** (no new dependency, any SMTP relay works):
- **Gmail with an app password:** quickest for a demo, about 500 emails a day, but mail comes "from" that Gmail address.
- **Resend, Brevo, Postmark or Mailgun:** free tiers with SMTP credentials. They need a verified sender address or domain, and the domain option means DNS setup.

**Why it waits:**
- "Send to" is free text, and nothing checks the user owns the address.
- Test sends aren't rate-limited, and registration has no email verification.
- With real SMTP, any signed-in user could make the server email any address.

**Minimum guard:** in real-SMTP mode, send only to the account's own login address (or a domain allow-list from env) and rate-limit test sends. The proper fix is a verification link.

**Secrets:** `SMTP_PASS` goes only in the gitignored `server/.env`, like the Slack webhook.

## Known limitations

These are all deliberate or found in review and accepted for the MVP. Each one is in the validation log.

**Security and auth**
- **No rate limiting** on login, registration or test sends.
- **No email verification** (D60). A duplicate registration reveals that the address has an account.
- **bcrypt ignores password bytes beyond 72.**
- **Sessions:** a stateless cookie, so changing a password doesn't revoke sessions. The cookie isn't `Secure`, since this is plain-http localhost.
- **Admin:**
  - The default credentials are admin/admin.
  - The admin API has no CSRF hardening.
  - "Log out as admin" works in Chromium; Safari may keep the Basic credentials until it quits (D52).
  - Logout can be triggered cross-site through a text/plain form (a nuisance only).
- **The Slack webhook URL is shown in full to its owner** on the Services page.
- **Feeds:**
  - Feed responses have no size cap, and XML DOCTYPE entity limits weren't verified (RSS, GDACS).
  - Changing `RSS_FEED_URL` reuses the `bbc-news` history, so the new feed's top stories are sent at once.

**Delivery**
- Ethereal only (see above).
- No retries or queue.
- A test send that fails shows the raw transport error.
- Bad cached Ethereal credentials aren't replaced automatically: delete `server/data/ethereal.json`.
- `DATA_DIR` doesn't follow `DATABASE_PATH`.

**Sources**
- **USGS:** after a long outage, restart alerts can cover quakes up to 24 h old (no max-age rule).
- **CoinGecko:** a move still at 5% or more across UTC midnight alerts again (once per calendar day, not per move).
- **GDACS:** the filter uses the event's alert level, not the separate episode level (identical in all 179 real items checked).
- **BBC:** the HTML stripping runs after entity decoding, so a literal `<…>` in a headline is cut.
- **The category descriptions** on the Alerts page state the default thresholds, so changing them in env makes the text wrong.

**UI**
- **No automated web tests.** The UI was verified manually in a browser, with screenshots in `process/`.
- **No notification history for users.** Only the admin sees deliveries.
- **Small races:**
  - toggling two alert switches very fast
  - changing the Notifications filter during "Load more"
- **Small UX issues:**
  - The admin trigger says "sending" even with zero recipients.
  - The trigger's list refresh after submit is a fixed 1.5 s.
  - The admin Alerts list isn't paged.
  - Register doesn't return you to the page you came from.
  - The test email's footer reuses the "you subscribed to …" text.

## Next steps

1. **Real email, safely:**
   - verify addresses with a confirmation link
   - rate-limit login, registration and test sends
   - add the SMTP mode above
2. **Delivery reliability:** a DB-backed queue with retries and backoff, and alerts when a source keeps failing.
3. **User control:**
   - choose channels per alert
   - optional filters (keywords, minimum severity, region)
   - a notification history page
4. **Admin hardening:** a session-based admin login with real logout, and CSRF protection.
5. **Sources:**
   - response size caps
   - a source health view (last poll, last error)
   - a stocks source with an API key
   - a max-age rule for events seen after an outage
6. **Tests for the web app:** component tests, and a Playwright smoke test of the demo walkthrough.

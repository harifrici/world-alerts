# World-event alert notifier — plan

**Status:** Complete (T1–T17 done; see the README for the final state)
**Date:** 2026-11-30
**Owner:** frici

## Overview (from user)

See [original-plan.md](original-plan.md) for the brief and the user's own plan, both verbatim. In short:
- A local MVP web app.
- An admin creates users. Self-registration (email + password) was added later as T17.
- Notification channels live in `services/email` and `services/slack`. Email comes first. Event sources follow the same pattern.
- The data model is Users, Alerts and Notifications.
- `/admin` runs on the same server behind simple auth (admin/admin), with Users, Alerts and Notifications views.
- The user-facing app has Login and Services views. The notification list is deferred.
- Stack: TypeScript, React, Node, SQLite, Tailwind.

## Context

This is a take-home assignment ([docs/task.md](../../docs/task.md)). The input is a deliberately vague PM brief. The evaluation is on **process**: how the AI was directed, which decisions were made, and how AI output was checked, rejected or corrected. The code is evidence, not the point. That gives the process artifacts (decision log, validation log, prompt history) equal priority with the code.

## Goals

- A user can log in, configure email and Slack, subscribe to categories (news, markets, disasters), and receive a notification when an *important* event in that category occurs.
- An admin can manage users, see users' alerts, see every notification and its status, and trigger a manual event for demos.
- Adding a channel or a source means adding one module that implements an interface, plus a registry entry. No changes to the core pipeline.
- Every major milestone is a git commit, with its prompt history and validation notes.

## Non-goals (this iteration)

- Password reset, email verification, multiple admins (self-registration was added as T17)
- Real SMTP. Email goes to Ethereal test inboxes only, and real SMTP comes later behind the same interface.
- A queue, retries or backoff. Sending is synchronous for now.
- Choosing channels per alert, keyword or severity filters chosen by users
- A notification list in the user UI
- Deployment beyond running locally

## Design

### Architecture

```mermaid
flowchart LR
  subgraph Sources[services/sources]
    M[manual] & U[usgs] & R[rss] & G[gdacs] & C[coingecko]
  end
  S[scheduler<br/>setInterval per source] --> Sources
  Sources -->|normalized events,<br/>already filtered by importance| P[pipeline]
  P -->|insert, dedupe on source+external_id| DB[(SQLite)]
  P -->|match alerts by category| P
  P -->|for each enabled user channel| Ch[services/channels]
  Ch --> E[email → Ethereal] & SL[slack → webhook]
  P -->|notifications row: sent/failed| DB
  Web[React SPA<br/>user + /admin] --> API[Fastify API] --> DB
  Admin[admin: trigger manual event] --> API --> P
```

### Repo layout

```
server/            Fastify API, pipeline, services
  src/db/          drizzle schema, migrations, seed
  src/services/channels/{email,slack}/   + index.ts registry
  src/services/sources/{manual,usgs,rss,gdacs,coingecko}/ + index.ts registry
  src/pipeline/    ingest → match → dispatch
  src/routes/      user API, admin API (basic auth)
web/               Vite + React + Tailwind (user views + /admin routes)
plans/             plan, tasks, original plan
process/           decisions.md, validation-log.md, prompts/, scratch/, screenshots/
docs/task.md       assignment text
```

### Data model

- `users` (id, email UNIQUE, name, password_hash, created_at)
- `user_channels` (id, user_id, type `'email'|'slack'`, config JSON, enabled; UNIQUE(user_id, type)). The `config` shape is validated by each channel's Zod schema.
- `alerts` (id, user_id, category `'news'|'markets'|'disasters'`, enabled; UNIQUE(user_id, category))
- `events` (id, source, external_id, category, title, body, url, severity, occurred_at, created_at; UNIQUE(source, external_id))
- `notifications` (id, alert_id, event_id, channel, status `'sent'|'failed'`, error, preview_url, sent_at; UNIQUE(alert_id, event_id, channel))
- `sources` (name PRIMARY KEY, first_polled_at): added in T15 for the first-poll rule (D57)

### Interfaces

```ts
// services/channels
interface Channel<C> {
  type: string;                       // 'email' | 'slack'
  configSchema: ZodType<C>;           // validates user_channels.config
  send(cfg: C, event: Event): Promise<{ previewUrl?: string }>;
}

// services/sources
interface Source {
  name: string;                       // 'usgs'
  category: Category;
  intervalMs: number;
  fetch(): Promise<NormalizedEvent[]>; // returns only IMPORTANT events (thresholds applied here)
}
```

### "Something important": per-source thresholds

Each source adapter applies these rules. They are configurable through env, and users only pick categories.

| Source | Category | Important when | external_id |
|---|---|---|---|
| USGS earthquakes (GeoJSON) | disasters | magnitude ≥ 5.0 | USGS event id |
| GDACS (RSS) | disasters | alert level Orange or Red, current, not an earthquake (D54, D56) | event type + id + alert level (D55) |
| CoinGecko | markets | top-10 coin with absolute 24h change ≥ 5% | `coin-YYYY-MM-DD` (at most one per coin per UTC day) |
| News RSS | news | among the first 5 items of the BBC News top-stories feed (D49; default `https://feeds.bbci.co.uk/news/rss.xml`; URL configurable) | guid or link, without the `#N` suffix (D50) |
| Manual | any | always | generated |

The RSS rule is the weakest: "important" means "an editor put it in the top-stories feed". This is documented as a known limitation.

### Pipeline rules

- **Synchronous:** for each poll, insert new events, match them against enabled alerts, send to each of the user's enabled channels, and record the result.
- **Backfill:** a source's first poll stores events without notifying anyone. "First poll" means the source has no row in the `sources` table yet (D57; originally inferred from `events`, D17, which silently swallowed the first real alert of sparse sources). Manual events always notify.
- **Idempotency:** the UNIQUE constraints on events and notifications stop double-sends if a poll repeats.

### Auth

- **Users:** email and password (bcrypt), with an httpOnly signed cookie session.
- **Admin:** HTTP Basic auth on `/admin*` and `/api/admin/*`. Credentials come from `ADMIN_USER` and `ADMIN_PASS`, defaulting to admin/admin.

### Key decisions

These are summarized here. The full context and who decided each one are in [process/decisions.md](../../process/decisions.md).

| Decision | Chosen | Rejected | Why |
|---|---|---|---|
| Meaning of "no external services" | We self-host nothing; third-party APIs are OK | Fully offline | The user clarified the meaning |
| Email | Nodemailer to Ethereal | Real SMTP, Mailpit | Zero config for reviewers; real SMTP later |
| Slack | Real Incoming Webhooks | Mock | Real enough to demo, and needs no OAuth |
| Alert rule | Category only | Keywords or severity per user | Smallest useful version; importance is handled by source thresholds |
| Importance | Per-source thresholds | Severity chosen by the user; everything counts | The task explicitly flags this question |
| Routing | All of the user's enabled channels | Channels chosen per alert | Simplest; per-alert choice is deferred |
| Pipeline | Synchronous | DB queue, BullMQ | Get it working first, then upgrade |
| Backfill | Store without notifying | Notify recent items | Avoids flooding users on first run |
| Admin auth | HTTP Basic, from env | Role in the users table | Keeps admin entirely separate from users |
| Server | Fastify | Express | User preference |
| ORM | Drizzle with better-sqlite3 | Prisma | Light, typed, no codegen |

## Testing

- **Vitest:**
  - Source parsers against recorded fixture payloads, including the threshold filtering
  - Matcher
  - Pipeline dedupe and backfill
  - Channel adapters, with transports mocked
  - Zod config schemas
- **Manual checks per milestone:** end-to-end demo with the manual trigger, then the Ethereal preview URL, then the Slack message. Screenshots go in `process/screenshots/`.
- **Validation log:** every task ends with a check of the AI-generated output, recorded in `process/validation-log.md`.

## Risks & unknowns

| Risk | Impact | Mitigation |
|---|---|---|
| The AI makes up feed formats or field names (USGS, GDACS, CoinGecko) | Parsers break against real data | Fetch real payloads into `process/scratch/` before writing each parser, and write tests against those fixtures |
| The Ethereal account API is down or rate-limited | Email demo fails | Store the preview URL; if creating the account fails, log a clear error rather than crashing |
| CoinGecko free-tier rate limits | Market polls fail | Poll every 10 minutes or more, and handle 429 gracefully |
| The RSS "importance" rule is weak | Reviewers may question it | Document it openly as a limitation, with next steps |
| 24h budget | Scope doesn't fit | Build in milestone order; GDACS and CoinGecko are the first to cut |
| Basic auth in a SPA | Browser prompt UX, logout is awkward | Acceptable for the MVP; documented |

## Milestones

1. **M0 – Process setup** (T1): repo, process scaffolding, plans committed
2. **M1 – Walking skeleton** (T2–T5): schema, admin Users CRUD, user login
3. **M2 – Email end to end** (T6–T10): a manual event reaches a subscribed user's Ethereal inbox, and the admin sees it
4. **M3 – Real sources** (T11–T12): scheduler, backfill, USGS, RSS
5. **M4 – Slack** (T13)
6. **M5 – Extra sources** (T14–T15): GDACS, CoinGecko (optional; cut if behind schedule)
7. **M6 – Wrap-up** (T16): README, screenshots, final prompt export, retrospective

## Open questions

- [x] RSS feed choice: BBC News (D18)
- [x] `source_state` table: dropped for v1 (D17), then re-added as `sources` in T15 (D57)

## Changelog

- 2026-11-30: initial draft, from the user's original plan, refinement rounds and validation against the task doc
- 2026-11-30: chose BBC News as the default RSS feed (D18)
- 2026-11-30: dropped the `source_state` table; first poll is inferred from the events table (D17)
- 2026-11-30: added a `sources` table after all (D57): inferring the first poll from `events` silently swallowed the first real alert of sparse sources (GDACS, CoinGecko)
- 2026-11-30: added user self-registration (T17, D60) at the user's request; previously a non-goal
- 2026-11-30: T16 wrap-up: status set to complete; the importance table and backfill rule updated to what was built

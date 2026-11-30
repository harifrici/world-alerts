# Decision log

Format: decision · options considered · chosen · who drove it · why. Newest at the bottom.

## Planning phase (2026-11-30)

| # | Decision | Options | Chosen | Driven by | Why |
|---|---|---|---|---|---|
| D1 | What "no external services" means | Fully offline (local mail catcher, mock Slack and sources), or self-host nothing but allow third-party APIs | Self-host nothing; third-party APIs allowed | User: clarified, rejecting the AI's reading of "fully offline" | Real delivery and real data are more convincing, and nothing extra has to run |
| D2 | Email transport | Real SMTP from env with Ethereal as fallback (the AI's recommendation); real SMTP only; Ethereal only | Ethereal only | User: overrode the AI's recommendation | Zero config now; real SMTP later behind the same interface |
| D3 | Slack transport | Mock, or real Incoming Webhook | Real webhook | User | Real demo, and no OAuth needed |
| D4 | Event sources | Simulated only, real only, or both | Real keyless sources (USGS, news RSS, GDACS, CoinGecko) plus a manual trigger | User | Realistic data, with a deterministic demo path |
| D5 | Markets source | CoinGecko (keyless, crypto only), or a keyed stocks API | CoinGecko, provisionally | AI flagged that it covers crypto only | No key needed; limitation documented |
| D6 | Alert rule | Source plus filters (the AI's recommendation), category only, or parameters per source | Category only | User: overrode the AI's recommendation | Smallest useful version |
| D7 | Data model | 3 tables as originally planned, or 5 tables | 5 tables: users, user_channels, alerts, events, notifications | AI proposed, user accepted | Needed for dedupe, per-user channel config and admin visibility |
| D8 | User Alerts view | Add a view, merge it into Services, or admin-only | Add a user Alerts view | AI flagged that the original plan had no way for users to set up alerts, which the brief requires | The brief says *users* set up alerts |
| D9 | Routing | All of the user's enabled channels, or channels chosen per alert | All enabled channels; per-alert later | User | Simplicity |
| D10 | Pipeline | In-process poller with a DB queue (the AI's recommendation), synchronous, or BullMQ | Synchronous for now | User: overrode the AI's recommendation | Get it working end to end first, then upgrade |
| D11 | Backfill on first poll | Store without notifying, or notify recent items | Store without notifying | AI proposed, user accepted | Avoids flooding inboxes |
| D12 | Admin auth | Role in the users table (the AI's recommendation), or separate HTTP Basic auth | HTTP Basic auth from env | User: overrode the AI's recommendation | Keeps admin separate from users |
| D13 | Server framework | Express (the AI's recommendation), Fastify, or Prisma instead of Drizzle | Fastify with Drizzle | User: overrode the AI's recommendation | Preference |
| D14 | Definition of "something important" | Per-source thresholds, a minimum severity chosen by the user, or every item | Per-source thresholds (USGS M≥5, GDACS Orange or Red, CoinGecko absolute 24h change ≥ 5% on the top 10, RSS top-stories feed) | AI flagged the gap after reading the task doc; user chose | The task doc names this ambiguity explicitly; category-only alerts on their own would dodge it |
| D15 | Process artifacts | Full set (decision log, validation log, prompts, scratch, screenshots), or a lighter set | Full | AI proposed after reading the task doc; user accepted | The task evaluates process over product |
| D16 | Time budget | About 1 day, 2–3 days, or no limit | About 1 day; cut GDACS and CoinGecko first | User | Matches the 24h guidance |
| D17 | `source_state` table | Keep an explicit flag table (the AI's proposal), or infer the first poll from the events table | No table in v1. First poll = the source has no rows in `events`. | User: rejected the table the AI added | Simpler. Accepted gap: a source whose first polls return nothing important will store its first real event without notifying. |
| D18 | Default RSS feed | BBC News top stories, other outlets | BBC News top stories (`feeds.bbci.co.uk/news/rss.xml`) | AI proposed, user accepted | Keyless and stable. Being in the top-stories feed is the "importance" signal. The URL comes from AI recall and is checked in T12. |
| D19 | Node runtime | Node 14 (the machine default), 20, or 24 LTS | Node 24 LTS, pinned in `.nvmrc` and `engines` | AI found the blocker; user approved | Node 14 / npm 6 can't run npm workspaces, Vite 8 or Vitest 5 |
| D20 | TypeScript version | 7.0 (latest, native compiler) or 5.9 | ~5.9.3 | AI proposed; user approved | TypeScript is only used for type-checking; avoids new-compiler risk in a one-day build |
| D21 | API port variable | `PORT` or `API_PORT` | `API_PORT` (default 3000) | AI, after a bug found during the dev check | `PORT` is commonly set by tooling for the web server and caused a port clash |
| D22 | Migrations | `drizzle-kit push` or generated SQL files | Generated SQL, committed; applied on server start and through `db:migrate` | AI proposed; user approved | Leaves a reviewable migration history |
| D23 | Delete behaviour | Cascade, or keep notification history after a user is deleted | Cascade: channels, alerts and notifications go; events stay | AI proposed; user approved | Simplest. Notification history for a deleted user is lost (accepted for the MVP). |
| D24 | Password hashing library | `bcrypt` (native) or `bcryptjs` | `bcryptjs` | AI proposed; user approved | Same algorithm, no native build. npm's optional-binary bug had already struck once. |
| D25 | Enum enforcement | TS-only enums, or SQL CHECK constraints | **Revised after code review:** CHECK only on `notifications.status`. Category and channel type are validated in the app (TS enums now, Zod at the API boundary). | AI proposed CHECKs (user approved); AI code review then found the flaw | The sets are meant to grow. SQLite can only change a CHECK by rebuilding the table, and Drizzle's transactional migrator ignores `PRAGMA foreign_keys=OFF`, so rebuilding `alerts` or `events` would cascade-delete notifications. `notifications` is a leaf table, so a CHECK there is safe. |
| D26 | Seed behaviour | Reset demo state on every run, or insert-if-missing | Insert-if-missing | AI | Rerunning the seed never overwrites admin edits |
| D27 | Email case handling | `COLLATE NOCASE`, app-side normalization, or both | `normalizeEmail()` on every write and lookup, plus a unique index on `lower(email)` | AI code review finding | The DB backstop catches any write path that forgets to normalize, and normalized lookups keep login working regardless of capitalisation |

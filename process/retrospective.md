# Retrospective: what the AI got wrong, and how it was caught

**Build:** one working day, one Claude Code session, 17 tasks across milestones M0–M6.

**Sources:** every item below is recorded with its evidence in [validation-log.md](validation-log.md) and [decisions.md](decisions.md). This page groups them by **how** the problem was caught, because the catching methods are the reusable part.

**Tally:**
- 250 server tests at the end.
- About 90 deliberate mutations checked; every survivor was investigated.
- A code review on every task; 9 of them found something that was then fixed.
- 60 logged decisions, of which **8 were the human overruling the AI's recommendation**: D1, D2, D6, D10, D12, D13, D17, D49.

## 1. Caught by the human: wrong framing and scope

Plausible defaults the AI proposed, which the human rejected:
- **"No external services" read as "fully offline"** (D1). The AI recommended a local mail catcher and mock transports. The human meant "self-host nothing; third-party APIs are fine". That one sentence decided the whole source and channel strategy.
- **Overruled recommendations:**
  - Real SMTP with a fallback → Ethereal only (D2).
  - Keyword and severity filters → category only (D6).
  - A DB queue → synchronous first (D10).
  - An admin role column → separate Basic auth (D12).
  - Express → Fastify (D13).

  Each was the AI optimising for completeness, where the human optimised for a one-day scope.
- **A table added without asking** (`source_state`, D17), rejected. (Ironically, T14/T15 showed a table was needed after all; see §3.)
- **RSS importance cap:** the AI proposed 10; the human chose 5 (D49).
- **Gaps the AI caught in the human's plan.** It worked both ways:
  - There was no way for users to set up alerts, which the brief requires (D8).
  - "Something important" was undefined (D14).
  - The process artifacts the task doc asks for weren't planned (D15).

**Lesson:** the AI fills ambiguity with the "standard" answer. The human has to restate intent and scope explicitly and early. This is cheapest during planning, which is why the plan was validated against the task doc before any code.

## 2. Caught by AI code review, after tests, browser checks and curl had all passed

The rule became "review before every commit" (the human's instruction after T7). These would have shipped otherwise:

| Task | Bug | Why the earlier checks missed it |
|---|---|---|
| T4 | **Admin auth bypass:** `GET /api/%61dmin/users` returned 200 with no credentials. The guard matched the raw URL; the router decodes it. | 40 tests, a browser walkthrough and curl checks all used the canonical spelling |
| T3 | **The AI's own CHECK constraints** would make "add a channel later" cascade-delete all notifications during a SQLite table rebuild | The migration *looked* correct; the failure only appears on the *next* schema change |
| T3 | Emails unique only case-sensitively | No test tried `Alice@` vs `alice@` |
| T9 | **One malformed event aborted the whole batch.** It would block every later poll, silencing the source for good | Tests only used well-formed events |
| T11 | **USGS changes a quake's preferred id**, so the same quake would alert twice. Confirmed in real data: 21 of 31 quakes had several ids | The parser was correct for each payload taken alone |
| T13 | A user couldn't switch Slack off without a valid URL, so a saved webhook couldn't be removed | Tests covered the enabled path |
| T14 | **The first real GDACS alert after deploy would be stored silently**, because "first poll" meant "no stored events" and GDACS usually returns none | The design shortcut from D17; it only shows with a sparse source |

**Lesson:** reviews find *different* bugs from tests. Tests check the cases the author thought of; a review asks "what input makes this wrong?" Every review finding was confirmed with a probe or a failing test before it was fixed.

## 3. Caught by running the real thing (unit tests can't see these)

- **`PORT` collision** (T2): the dev runner set `PORT=5173` for Vite, so Fastify bound the same port. Unit tests use `inject()` and never bind a port.
- **Basic-auth prompt** (T4): a background `fetch` that gets a 401 never shows the browser's login dialog. Fixed with a sign-in redirect.
- **Error handler swallowed a deliberate 502** (T7). Found by a new test of the "test send failed" path, a bug in shared code from three tasks earlier.
- **npm optional-dependency bug, four times** (T2–T5): missing native binaries, and finally a corrupt lockfile. Only regenerating the lockfile fixes it; that's now a rule (D34).
- **Toolchain from memory was wrong:** the default Node was 14 (the tools need ≥ 22). The installed versions were newer than the AI's knowledge (React Router 8, Nodemailer 10), so APIs were checked against installed packages, not memory.

## 4. Caught by real data instead of the AI's memory

Every parser was written after fetching a real payload into `process/scratch/`. Each time, the data contradicted something:

- **USGS:** the `tsunami` flag does **not** mean a tsunami. The AI had planned to show it as a warning, which would be misinformation in a disaster alert (D46).
- **BBC:**
  - guids carry a `#N` revision suffix, so a revision would re-alert (D50).
  - Items are in editorial order, not by date.
  - The XML parser leaves numeric entities undecoded by default, and parses single-item feeds as an object, not an array.
- **GDACS:**
  - A drought's start date was in 2022, so the time shown is the alert's issue date (D55).
  - All 15 floods carry a placeholder severity ("Magnitude 0").
  - The feed had no qualifying event at all, which exposed §2's T14 bug.
- **CoinGecko:** the top 10 holds stablecoins (D58), and one item has a `null` change.

Expected test values were read with an independent tool (Python's ElementTree, or by hand), never copied from the parser's own output.

## 5. Caught by mutation checks: tests that looked fine but weren't

Whenever a new suite passed on its first run, the code was broken on purpose. Surviving mutants found real weaknesses:

- **Cross-user leak not covered** (T7): removing the `userId` filter passed every test. The isolation test happened to order rows so the leak was invisible.
- **Cookie parsing** (T5): loosening the regex passed, because every malformed value tested was also rejected by later checks.
- **Alias scoping** (T11): removing the source condition passed, because the test's alias was never stored as an id.
- **A wrong claim in the AI's own code comment** (T11): it said the alias check "also sees events inserted earlier in this batch", but filter-then-map doesn't. The test written for the claim failed against the real code.
- **Equivalent mutants** were identified and explained, not ignored: a no-op `sed` (T14) and a redundant null check (T15).

## 6. The AI's own slips during execution

Caught by re-reading, tests or side effects, then logged rather than hidden:

- **Mutations run against a watched dev server** (T14). The server reloaded the broken code, polled the real feed, and stored an ended drought as GDACS's "first poll". Cleaned up, and the dev server is now stopped before mutation runs.
- **Wrong test expectations, where the code was right:**
  - escaping asserted on a plain-text Slack header (T13)
  - `"$58,318.00"` expected where the formatter correctly gives `"$58,318"` (T15)

  Each time the *test* was fixed, after confirming which side was wrong.
- **Small slips:**
  - a garbled `setSession` draft (T5)
  - a stray npm script nobody planned (T12)
  - a `tidy` regex that produced "Aruba , Brazil" (T14)
  - a `cat` waiting on stdin that hung a command
  - `timeout` doesn't exist on macOS, so one check silently didn't run (T5)
- **Privacy:** the dev DB held a user with the human's real email. Screenshots were filtered or redacted, and every prompt export was scanned for the address, tokens and webhook URLs before each commit.

## 7. Verified only partly: honest gaps

- **Fixed but checked by code reading only:** the stale-401 login race (T5) and the startup SIGTERM race (T11).
- **Not testable in the embedded browser:** the native Basic-auth prompt (a fetch shim was used), and Safari's admin logout.
- **No automated web tests:** every UI behaviour was checked manually, with screenshots.
- **One unexplained test hang** (T9). It didn't reproduce; a stale process is the likely cause, but this is not proven.

## What I would keep, and what I would change

**Keep:**
- Plan → validate against the brief → build in vertical slices.
- Real payloads before parsers.
- A mutation check for every suite that passes on its first run.
- A code review before every commit.
- A decision log that records *who* decided. It made the human/AI split visible, and it kept the AI from silently re-deciding settled questions.

**Change:**
- **Set up web tests early:** UI regressions were only caught by hand.
- **Question "clever" simplifications as hard as additions.** D17 (no table) looked like good scope discipline, but caused the most subtle bug in the project.
- **Make "stop watchers before mutating code" a checklist item from day one,** not a lesson learned in T14.

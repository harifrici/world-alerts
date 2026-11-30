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

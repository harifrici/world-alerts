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

# Prompt history

All prompts used, exported from the Claude Code desktop session at each milestone and rendered with `scripts/render-transcript.mjs`.

- `session-1/prompts.md`: readable history of the main session. The user's prompts, their answers to the AI's multiple-choice questions, the AI's replies, and a one-line note for each tool call. It is cumulative and is re-exported at every milestone. The M0 snapshot (`01-planning/`) was replaced by this one and remains in git history.
- `session-1/transcript.jsonl`: raw export, including system context and tool results.
- `session-1/subagent-*/`: transcripts of AI subagents the main session started (for example the T5 code-review agent). In these, the "user" turns are the main session's prompts to the agent and are labelled as such.

Redactions: the user's email address. Nothing else is altered.

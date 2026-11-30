#!/usr/bin/env node
// Turns a Claude Code session export (transcript.jsonl) into a readable Markdown prompt history.
// Usage: node scripts/render-transcript.mjs <transcript.jsonl> <out-dir> [--redact <string>]... [--user-label <text>]
//   --user-label: heading for "user" turns. For subagent transcripts the "user" is the orchestrating Claude session,
//   not the human, so it must not be labelled as the user.
// Writes <out-dir>/prompts.md (readable) and <out-dir>/transcript.jsonl (raw, with redactions applied).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [, , input, outDir, ...rest] = process.argv;
if (!input || !outDir) {
  console.error('usage: render-transcript.mjs <transcript.jsonl> <out-dir> [--redact <string>]...');
  process.exit(1);
}
const redactions = [];
let userLabel = '🧑 User';
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--redact') redactions.push(rest[++i]);
  else if (rest[i] === '--user-label') userLabel = rest[++i];
}
const redact = (s) => redactions.reduce((acc, r) => acc.split(r).join('[redacted]'), s);

const raw = redact(readFileSync(input, 'utf8'));
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'transcript.jsonl'), raw);

const toolNames = new Map(); // tool_use id -> name
const out = ['# Prompt history', '', `Source: Claude Code session export. Rendered by \`scripts/render-transcript.mjs\`.`, ''];
const stripReminders = (t) => t.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
const userHeading = (t) =>
  t.startsWith('Base directory for this skill:') ? '## 📘 Skill instructions (loaded by the Skill tool)' : `## ${userLabel}`;

for (const line of raw.split('\n')) {
  if (!line.trim()) continue;
  const rec = JSON.parse(line);
  if (rec.type !== 'user' && rec.type !== 'assistant') continue;
  const content = rec.message?.content;
  if (rec.type === 'user') {
    if (typeof content === 'string') {
      const t = stripReminders(content);
      if (t) out.push(userHeading(t), '', t, '');
      continue;
    }
    for (const part of content ?? []) {
      if (part.type === 'text') {
        const t = stripReminders(part.text);
        if (t) out.push(userHeading(t), '', t, '');
      } else if (part.type === 'tool_result' && toolNames.get(part.tool_use_id) === 'AskUserQuestion') {
        const t = Array.isArray(part.content) ? part.content.map((c) => c.text ?? '').join('\n') : String(part.content);
        out.push(`## ${userLabel} (answer to question)`, '', t.trim(), '');
      }
    }
  } else {
    for (const part of content ?? []) {
      if (part.type === 'text' && part.text.trim()) out.push('## 🤖 Assistant', '', part.text.trim(), '');
      if (part.type === 'tool_use') {
        toolNames.set(part.id, part.name);
        if (part.name === 'AskUserQuestion') {
          out.push('## 🤖 Assistant (question)', '');
          for (const q of part.input.questions ?? []) {
            out.push(`**${q.question}**`, '');
            for (const o of q.options ?? []) out.push(`- *${o.label}*: ${o.description}`);
            out.push('');
          }
        } else {
          const desc = part.input?.description ?? part.input?.file_path ?? part.input?.skill ?? '';
          out.push(`> 🔧 \`${part.name}\`${desc ? ` — ${desc}` : ''}`, '');
        }
      }
    }
  }
}
writeFileSync(join(outDir, 'prompts.md'), out.join('\n'));
console.log(`wrote ${join(outDir, 'prompts.md')} and transcript.jsonl (${redactions.length} redaction(s))`);

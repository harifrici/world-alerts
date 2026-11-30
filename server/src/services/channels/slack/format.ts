import { CATEGORY_INFO } from '../../../domain/categories.js';
import { safeHttpUrl } from '../email/format.js';
import type { NotifiableEvent } from '../types.js';

/**
 * Slack mrkdwn treats `&`, `<` and `>` as control characters (`<url|text>` links, `<!channel>` mentions).
 * Feed text is untrusted, so escape them everywhere we use mrkdwn.
 * https://api.slack.com/reference/surfaces/formatting#escaping
 */
export const escapeMrkdwn = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
/** Escape, then clip to Slack's limit without leaving half an entity (`&am…`) at the cut. */
const escapeClip = (s: string, max: number) => {
  const escaped = escapeMrkdwn(s);
  return escaped.length > max ? `${escaped.slice(0, max - 1).replace(/&[a-z]{0,3}$/, '')}…` : escaped;
};

/** Block Kit limits: header text 150 chars, section text 3000, button url 3000. */
const LIMITS = { header: 150, section: 3000, url: 3000 } as const;

export type SlackMessage = { text: string; blocks: unknown[] };

export function formatSlack(e: NotifiableEvent): SlackMessage {
  const category = CATEGORY_INFO[e.category].label;
  const title = oneLine(e.title);
  const url = safeHttpUrl(e.url);
  const when = Number.isNaN(e.occurredAt.getTime())
    ? 'time unknown'
    : e.occurredAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const meta = [category, e.severity, e.source, when].filter(Boolean).join(' · ');

  const blocks: unknown[] = [
    // plain_text: no mrkdwn parsing, so no escaping needed (Slack renders it literally).
    { type: 'header', text: { type: 'plain_text', text: clip(title, LIMITS.header), emoji: false } },
  ];
  if (e.body) {
    blocks.push({ type: 'section', text: { type: 'mrkdwn', text: escapeClip(e.body, LIMITS.section) } });
  }
  blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: escapeClip(meta, LIMITS.section) }] });
  if (url && url.length <= LIMITS.url) {
    blocks.push({
      type: 'actions',
      elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open link' }, url }],
    });
  }

  // `text` is the fallback for notifications and clients without Block Kit; it is parsed as mrkdwn too.
  return { text: escapeClip(`[${category}] ${title}`, LIMITS.section), blocks };
}

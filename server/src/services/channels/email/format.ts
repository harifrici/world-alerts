import type { Category } from '../../../db/schema.js';
import type { NotifiableEvent } from '../types.js';

const CATEGORY_LABEL: Record<Category, string> = { news: 'News', markets: 'Markets', disasters: 'Disasters' };

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Only http(s) links are rendered; anything else (javascript:, data:, …) from a feed is dropped. */
export const safeHttpUrl = (url?: string | null) => (url && /^https?:\/\//i.test(url) ? url : null);

/** Collapse whitespace/newlines: subjects are single-line headers. */
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export function formatEmail(e: NotifiableEvent): { subject: string; text: string; html: string } {
  const category = CATEGORY_LABEL[e.category];
  const title = oneLine(e.title);
  const url = safeHttpUrl(e.url);
  // Feed dates are untrusted: `new Date('garbage')` is an Invalid Date, and toISOString() would throw.
  const when = Number.isNaN(e.occurredAt.getTime())
    ? 'time unknown'
    : e.occurredAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const meta = [category, e.severity, e.source, when].filter(Boolean).join(' · ');

  const subject = `[World Alerts] ${category}: ${title}`;

  const text = [title, meta, e.body ?? '', url ? `More: ${url}` : '', '', "You're receiving this because you subscribed to this category in World Alerts."]
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n');

  const html = `<!doctype html>
<html><body style="font-family:system-ui,sans-serif;color:#0f172a;max-width:560px">
  <p style="color:#64748b;font-size:12px;margin:0 0 4px">${escapeHtml(meta)}</p>
  <h2 style="margin:0 0 12px;font-size:18px">${escapeHtml(title)}</h2>
  ${e.body ? `<p style="margin:0 0 12px;line-height:1.5">${escapeHtml(e.body)}</p>` : ''}
  ${url ? `<p style="margin:0 0 12px"><a href="${escapeHtml(url)}">Read more</a></p>` : ''}
  <p style="color:#94a3b8;font-size:12px;margin-top:24px">You're receiving this because you subscribed to ${escapeHtml(category)} in World Alerts.</p>
</body></html>`;

  return { subject, text, html };
}

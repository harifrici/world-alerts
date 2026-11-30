import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import type { NormalizedEvent, Source } from '../types.js';

/**
 * GDACS disaster alerts (D4/D14). Verified against a real snapshot (process/scratch/gdacs-rss.xml, 179 items):
 *  - every item has `gdacs:eventtype` (EQ, TC, FL, DR, WF, VO…), `gdacs:eventid` and `gdacs:alertlevel` (Green/Orange/Red)
 *  - `gdacs:iscurrent` is "false" for events that are over
 *  - `gdacs:fromdate` is the event start (a drought's can be years old); `pubDate` is when this alert was issued
 *  - `gdacs:severity` and `guid` carry attributes, so they parse as objects
 */
export const GDACS_FEED_URL = 'https://www.gdacs.org/xml/rss.xml';
export const GDACS_SOURCE = 'gdacs';

/** Importance rule (D14): only Orange and Red alerts. */
export const ALERT_LEVELS = ['Orange', 'Red'] as const;
/** USGS is the earthquake source (D54); GDACS quakes would double-alert. */
export const SKIPPED_EVENT_TYPES = ['EQ'] as const;

const EVENT_TYPE_LABELS: Record<string, string> = {
  TC: 'Tropical cyclone',
  FL: 'Flood',
  DR: 'Drought',
  WF: 'Wildfire',
  VO: 'Volcano',
  TS: 'Tsunami',
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  trimValues: true,
  htmlEntities: true,
  isArray: (_name, jpath) => jpath === 'rss.channel.item',
});

const text = z.union([z.string(), z.object({ '#text': z.string() }).transform((o) => o['#text'])]);
const itemSchema = z.object({
  title: text,
  description: text.optional(),
  link: text.optional(),
  pubDate: text.optional(),
  'gdacs:eventtype': z.string().min(1),
  'gdacs:eventid': z.string().regex(/^\d+$/),
  'gdacs:alertlevel': z.string(),
  'gdacs:iscurrent': z.string().optional(),
  'gdacs:fromdate': text.optional(),
  // Text plus a numeric `value` attribute. Floods carry a placeholder (value="0", "Magnitude 0"): treat as absent.
  'gdacs:severity': z
    .union([z.string(), z.object({ '#text': z.string().optional(), '@_value': z.string().optional() })])
    .optional()
    .transform((v) => {
      if (v === undefined) return undefined;
      if (typeof v === 'string') return v.trim() || undefined;
      return v['@_value'] === '0' ? undefined : v['#text']?.trim() || undefined;
    }),
});
const feedSchema = z.object({ rss: z.object({ channel: z.object({ item: z.array(z.unknown()).default([]) }) }) });

/** GDACS titles list countries with empty slots ("Aruba, , Brazil"); tidy them for display. */
export const tidy = (s: string) => s.replace(/,(\s*,)+/g, ',').replace(/\s+/g, ' ').trim();

/** GDACS report links are http://; the same page is served over https. */
const httpsLink = (raw?: string) => (raw && /^http:\/\/(www\.)?gdacs\.org\//i.test(raw) ? raw.replace(/^http:/i, 'https:') : raw);

const parseDate = (s?: string) => {
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

export type GdacsParseResult = { events: NormalizedEvent[]; skipped: number };

export function parseGdacsFeed(xml: string): GdacsParseResult {
  const feed = feedSchema.parse(parser.parse(xml));
  const events: NormalizedEvent[] = [];
  let skipped = 0;
  for (const raw of feed.rss.channel.item) {
    const parsed = itemSchema.safeParse(raw);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const it = parsed.data;
    const type = it['gdacs:eventtype'];
    const level = it['gdacs:alertlevel'];
    if (!(ALERT_LEVELS as readonly string[]).includes(level)) continue;
    if ((SKIPPED_EVENT_TYPES as readonly string[]).includes(type)) continue;
    if (it['gdacs:iscurrent'] !== 'true') continue; // D56: ended events never alert

    // D55: alert time = when GDACS issued this alert; event start only as a fallback.
    const occurredAt = parseDate(it.pubDate) ?? parseDate(it['gdacs:fromdate']);
    if (!occurredAt || !tidy(it.title)) {
      skipped++;
      continue;
    }
    const label = EVENT_TYPE_LABELS[type] ?? type;
    events.push({
      // D55: one id per event *and level*, so Orange → Red alerts again; a downgrade back to Orange is a duplicate.
      externalId: `${type}${it['gdacs:eventid']}-${level}`,
      category: 'disasters',
      title: tidy(it.title),
      body: [it.description ? tidy(it.description) : '', it['gdacs:severity'] ? `${label}: ${tidy(it['gdacs:severity'])}.` : '']
        .filter(Boolean)
        .join(' ') || null,
      url: httpsLink(it.link) ?? null,
      severity: level,
      occurredAt,
    });
  }
  return { events, skipped };
}

export function createGdacsSource(
  opts: { feedUrl?: string; intervalMs?: number; fetch?: typeof fetch; timeoutMs?: number; log?: (msg: string, extra?: object) => void } = {},
): Source {
  const doFetch = opts.fetch ?? fetch;
  const log = opts.log ?? (() => {});
  return {
    name: GDACS_SOURCE,
    category: 'disasters',
    intervalMs: opts.intervalMs ?? 15 * 60_000,
    async fetch() {
      const res = await doFetch(opts.feedUrl ?? GDACS_FEED_URL, {
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
        headers: { accept: 'application/rss+xml, application/xml, text/xml' },
      });
      if (!res.ok) throw new Error(`gdacs feed HTTP ${res.status}`);
      const { events, skipped } = parseGdacsFeed(await res.text());
      if (skipped) log('gdacs: feed issues', { skipped });
      return events;
    },
  };
}

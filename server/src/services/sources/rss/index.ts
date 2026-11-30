import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import type { NormalizedEvent, Source } from '../types.js';

/**
 * News via RSS (D18). Verified against a real BBC snapshot (process/scratch/bbc-news-rss.xml):
 *  - items are in BBC's editorial order (not by date), so the first N items = "top stories" (D14, cap 5)
 *  - guid = article URL + "#N" suffix (e.g. ".../cqz0kxx24zrro#1"), isPermaLink="false"
 *  - links carry tracking params (?at_medium=RSS&at_campaign=rss)
 */
export const BBC_NEWS_FEED_URL = 'https://feeds.bbci.co.uk/news/rss.xml';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false, // keep everything as strings (no "2024" → number surprises)
  trimValues: true,
  htmlEntities: true, // decode numeric refs like &#233; (verified: off by default)
  isArray: (_name, jpath) => jpath === 'rss.channel.item', // a one-item feed must still be an array
});

// guid is a plain string, or an object when it has attributes ({"#text": ..., "@_isPermaLink": ...}).
const text = z.union([z.string(), z.object({ '#text': z.string() }).transform((o) => o['#text'])]);
const itemSchema = z.object({
  title: text,
  description: text.optional(),
  link: text.optional(),
  guid: text.optional(),
  pubDate: text.optional(),
});
const feedSchema = z.object({ rss: z.object({ channel: z.object({ item: z.array(z.unknown()).default([]) }) }) });

/** Dedupe key: the guid (or link) without its URL fragment, so BBC's "#1" → "#2" revision doesn't re-notify. */
const canonicalId = (raw: string) => raw.replace(/#.*$/, '');

/** Display link without tracking params (at_*, utm_*). Falls back to the raw value if it isn't a URL. */
export function cleanLink(raw: string): string {
  try {
    const u = new URL(raw);
    for (const key of [...u.searchParams.keys()]) if (/^(at_|utm_)/.test(key)) u.searchParams.delete(key);
    return u.toString();
  } catch {
    return raw;
  }
}

const stripHtml = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

export function parseRssFeed(
  xml: string,
  opts: { maxItems: number; now?: Date },
): { events: NormalizedEvent[]; skipped: number; undated: number } {
  const feed = feedSchema.parse(parser.parse(xml));
  const events: NormalizedEvent[] = [];
  let skipped = 0;
  let undated = 0;
  // Cap BEFORE parsing: importance is the item's editorial position, so a malformed top item is not replaced
  // by #6.
  for (const raw of feed.rss.channel.item.slice(0, opts.maxItems)) {
    const parsed = itemSchema.safeParse(raw);
    const idSource = parsed.success ? (parsed.data.guid ?? parsed.data.link) : undefined;
    if (!parsed.success || !idSource || !parsed.data.title.trim()) {
      skipped++;
      continue;
    }
    const item = parsed.data;
    const published = item.pubDate ? new Date(item.pubDate) : null;
    const validDate = published && !Number.isNaN(published.getTime());
    if (!validDate) undated++; // news without a usable date: fetch time is an acceptable stand-in
    const id = canonicalId(idSource);
    events.push({
      externalId: id,
      category: 'news',
      title: stripHtml(item.title),
      body: item.description ? stripHtml(item.description) || null : null,
      url: item.link ? cleanLink(item.link) : null,
      severity: null,
      occurredAt: validDate ? published : (opts.now ?? new Date()),
      aliases: [...new Set([id, idSource])],
    });
  }
  return { events, skipped, undated };
}

export function createRssSource(opts: {
  name: string;
  feedUrl: string;
  maxItems?: number;
  intervalMs?: number;
  fetch?: typeof fetch;
  timeoutMs?: number;
  log?: (msg: string, extra?: object) => void;
}): Source {
  const doFetch = opts.fetch ?? fetch;
  const log = opts.log ?? (() => {});
  const maxItems = opts.maxItems ?? 5;
  return {
    name: opts.name,
    category: 'news',
    intervalMs: opts.intervalMs ?? 10 * 60_000,
    async fetch() {
      const res = await doFetch(opts.feedUrl, {
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        headers: { accept: 'application/rss+xml, application/xml, text/xml' },
      });
      if (!res.ok) throw new Error(`${opts.name} feed HTTP ${res.status}`);
      const { events, skipped, undated } = parseRssFeed(await res.text(), { maxItems });
      if (skipped || undated) log(`${opts.name}: feed issues`, { skipped, undated });
      return events;
    },
  };
}

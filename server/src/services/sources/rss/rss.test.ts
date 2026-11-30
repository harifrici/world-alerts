import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { cleanLink, createRssSource, parseRssFeed } from './index.js';

// Real BBC News snapshot (2026-11-30). Expected values were read with Python's ElementTree, not with our parser.
const fixture = readFileSync(new URL('./fixtures/bbc-news.xml', import.meta.url), 'utf8');

const rss = (items: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>T</title>${items}</channel></rss>`;

describe('parseRssFeed (real BBC fixture)', () => {
  it('takes only the first 5 items, in feed (editorial) order, not by date', () => {
    const { events, skipped } = parseRssFeed(fixture, { maxItems: 5 });
    expect(skipped).toBe(0);
    expect(events.map((e) => e.externalId)).toEqual([
      'https://www.bbc.co.uk/news/articles/cqz0kxx24zrro',
      'https://www.bbc.co.uk/news/articles/cmly52nyq0ldo',
      'https://www.bbc.co.uk/news/videos/c3ewv48g2lj4o',
      'https://www.bbc.co.uk/news/articles/cqm25l1m7rl5o',
      'https://www.bbc.co.uk/news/articles/c9ly4zz6vr22o',
    ]);
    expect(events.map((e) => e.externalId)).not.toContain('https://www.bbc.co.uk/news/articles/ck1wr39prelgo'); // #6
  });

  it('maps item 2 field by field (CDATA, UTF-8 accents, tracking params stripped, guid fragment dropped)', () => {
    const e = parseRssFeed(fixture, { maxItems: 5 }).events[1]!;
    expect(e).toEqual({
      externalId: 'https://www.bbc.co.uk/news/articles/cmly52nyq0ldo',
      category: 'news',
      title: "Spain's right-wing parties look to form coalition as Sánchez quits Socialist Party over election loss",
      body: "Alberto Núñez Feijóo's People's Party can command a majority in Spain if it works with the anti-immigration Vox.",
      url: 'https://www.bbc.co.uk/news/articles/cmly52nyq0ldo',
      severity: null,
      occurredAt: new Date('2026-11-30T15:46:43Z'),
      aliases: ['https://www.bbc.co.uk/news/articles/cmly52nyq0ldo', 'https://www.bbc.co.uk/news/articles/cmly52nyq0ldo#1'],
    });
  });

  it('the cap is configurable', () => {
    expect(parseRssFeed(fixture, { maxItems: 1 }).events).toHaveLength(1);
    expect(parseRssFeed(fixture, { maxItems: 100 }).events).toHaveLength(30);
  });
});

describe('parseRssFeed (edge cases)', () => {
  it('a BBC guid revision (#1 → #2) maps to the same externalId', () => {
    const a = parseRssFeed(rss('<item><title>x</title><guid isPermaLink="false">https://b/n/1#1</guid></item>'), { maxItems: 5 });
    const b = parseRssFeed(rss('<item><title>x</title><guid isPermaLink="false">https://b/n/1#2</guid></item>'), { maxItems: 5 });
    expect(a.events[0]!.externalId).toBe(b.events[0]!.externalId);
  });

  it('a single-item feed works (XML parsers return an object, not an array)', () => {
    expect(parseRssFeed(rss('<item><title>only</title><guid>g1</guid></item>'), { maxItems: 5 }).events).toHaveLength(1);
  });

  it('decodes XML and numeric entities; strips HTML from title and description', () => {
    const [e] = parseRssFeed(
      rss('<item><title>Caf&#233; &amp; bar</title><description><![CDATA[<p>Hello <b>world</b></p>]]></description><guid>g</guid></item>'),
      { maxItems: 5 },
    ).events;
    expect(e!.title).toBe('Café & bar');
    expect(e!.body).toBe('Hello world');
  });

  it('falls back to the link when there is no guid; skips items with neither or with no title', () => {
    const { events, skipped } = parseRssFeed(
      rss('<item><title>a</title><link>https://x/a?utm_source=rss</link></item><item><title>b</title></item><item><guid>c</guid></item>'),
      { maxItems: 5 },
    );
    expect(events.map((e) => [e.externalId, e.url])).toEqual([['https://x/a?utm_source=rss', 'https://x/a']]);
    expect(skipped).toBe(2);
  });

  it('a missing or unparseable pubDate uses the fetch time instead of rejecting the story', () => {
    const now = new Date('2026-12-01T00:00:00Z');
    const { events, undated } = parseRssFeed(
      rss('<item><title>a</title><guid>a</guid></item><item><title>b</title><guid>b</guid><pubDate>Sun, 31 Nov garbage</pubDate></item>'),
      { maxItems: 5, now },
    );
    expect(undated).toBe(2);
    expect(events.map((e) => e.occurredAt)).toEqual([now, now]);
  });

  it('throws when the document is not RSS', () => {
    expect(() => parseRssFeed('<html><body>not a feed</body></html>', { maxItems: 5 })).toThrow();
  });
});

describe('cleanLink', () => {
  it.each([
    ['https://www.bbc.co.uk/news/articles/x?at_medium=RSS&at_campaign=rss', 'https://www.bbc.co.uk/news/articles/x'],
    ['https://e.com/a?id=7&utm_source=rss', 'https://e.com/a?id=7'],
    ['not a url', 'not a url'],
  ])('%s → %s', (input, expected) => expect(cleanLink(input)).toBe(expected));
});

describe('createRssSource', () => {
  it('fetches and parses with the configured cap', async () => {
    const fetchStub = vi.fn(async () => new Response(fixture, { status: 200, headers: { 'content-type': 'text/xml' } }));
    const src = createRssSource({ name: 'bbc-news', feedUrl: 'https://feeds.bbci.co.uk/news/rss.xml', fetch: fetchStub as unknown as typeof fetch });
    expect(await src.fetch()).toHaveLength(5);
    expect(src).toMatchObject({ name: 'bbc-news', category: 'news', intervalMs: 600_000 });
  });

  it('throws on non-2xx', async () => {
    const src = createRssSource({ name: 'bbc-news', feedUrl: 'u', fetch: (async () => new Response('', { status: 502 })) as unknown as typeof fetch });
    await expect(src.fetch()).rejects.toThrow('bbc-news feed HTTP 502');
  });
});

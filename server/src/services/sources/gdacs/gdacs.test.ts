import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { openDb, runMigrations } from '../../../db/client.js';
import { createChannelRegistry } from '../../channels/index.js';
import { createPipeline } from '../../pipeline/index.js';
import { createGdacsSource, GDACS_SOURCE, parseGdacsFeed, tidy } from './index.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
/** Real snapshot (trimmed): only Green alerts plus one Orange drought that has ended. */
const REAL = fixture('gdacs-rss.xml');
/** Same items, edited: the Vietnam flood is Orange/current, a Rat Islands quake is Red/current. */
const EDITED = fixture('gdacs-rss-edited.xml');

/** Edits one tag inside the item whose guid is `guid` (fixture-level surgery for escalation/current tests). */
const editItem = (xml: string, guid: string, edits: Record<string, string>) =>
  xml.replace(new RegExp(`<item>(?:(?!</item>).)*?>${guid}</guid>.*?</item>`, 's'), (item) =>
    Object.entries(edits).reduce((it, [tag, value]) => it.replace(new RegExp(`<${tag}>[^<]*</${tag}>`), `<${tag}>${value}</${tag}>`), item),
  );

describe('parseGdacsFeed', () => {
  it('the real feed today yields nothing: all Green, and the one Orange (a drought) has ended', () => {
    expect(parseGdacsFeed(REAL)).toEqual({ events: [], skipped: 0 });
  });

  it('maps a current Orange alert (expected values read independently with Python ElementTree)', () => {
    const { events, skipped } = parseGdacsFeed(EDITED);
    expect(skipped).toBe(0);
    expect(events).toEqual([
      {
        externalId: 'FL1104306-Orange',
        category: 'disasters',
        title: 'Orange flood alert in Vietnam',
        // The flood's severity is a placeholder (value="0", "Magnitude 0"), so the body is the description only.
        body: 'On 28/11/2026, a flood started in Vietnam, lasting until 30/11/2026 (last update). The flood caused 0 deaths and 0 displaced .',
        url: 'https://www.gdacs.org/report.aspx?eventtype=FL&eventid=1104306',
        severity: 'Orange',
        occurredAt: new Date('2026-11-30T06:58:02Z'), // pubDate, not fromdate (27 Nov)
      },
    ]);
  });

  it('skips earthquakes even at Red: USGS covers them (D54)', () => {
    expect(EDITED).toMatch(/<gdacs:eventtype>EQ<\/gdacs:eventtype>[\s\S]*?<gdacs:alertlevel>Red</);
    expect(parseGdacsFeed(EDITED).events.map((e) => e.externalId)).not.toContainEqual(expect.stringMatching(/^EQ/));
  });

  it('skips ended events (D56); the same drought alerts once current, dated by the alert not the 2022 start', () => {
    const current = editItem(REAL, 'DR1023877', { 'gdacs:iscurrent': 'true' });
    const [drought] = parseGdacsFeed(current).events;
    expect(drought).toMatchObject({
      externalId: 'DR1023877-Orange',
      title: 'Drought is on going in Aruba, Brazil, Colombia, Costa Rica, French Guiana, Guyana, Panama, Suriname, Venezuela',
      body: 'The Drought notification level is Orange. Drought: Medium impact for agricultural drought in 1683760 km2.',
      occurredAt: new Date('2026-07-03T12:57:35Z'),
    });
  });

  it('escalation gets a new id; a downgrade back to Orange is the old id (D55)', () => {
    const red = editItem(EDITED, 'FL1104306', { 'gdacs:alertlevel': 'Red' });
    expect(parseGdacsFeed(red).events.map((e) => [e.externalId, e.severity])).toEqual([['FL1104306-Red', 'Red']]);
  });

  it('falls back to fromdate when pubDate is missing or invalid; skips an item with no usable date', () => {
    const noPub = editItem(EDITED, 'FL1104306', { pubDate: 'garbage' });
    expect(parseGdacsFeed(noPub).events[0]!.occurredAt).toEqual(new Date('2026-11-27T01:00:00Z'));
    const noDates = editItem(noPub, 'FL1104306', { 'gdacs:fromdate': 'also garbage' });
    expect(parseGdacsFeed(noDates)).toEqual({ events: [], skipped: 1 });
  });

  it('counts malformed items as skipped without dropping the rest of the feed', () => {
    const broken = editItem(
      editItem(EDITED, 'WF1034167', { 'gdacs:eventid': 'not-a-number', 'gdacs:alertlevel': 'Red', 'gdacs:iscurrent': 'true' }),
      'FL1104286',
      { 'gdacs:eventid': '' },
    );
    const { events, skipped } = parseGdacsFeed(broken);
    expect(skipped).toBe(2);
    expect(events.map((e) => e.externalId)).toEqual(['FL1104306-Orange']);
  });

  it('handles a one-item feed (parsed as an object, not an array)', () => {
    const one = EDITED.replace(/(<\/item>)[\s\S]*(<\/channel>)/, '$1\n  $2');
    expect(one.match(/<item>/g)).toHaveLength(1);
    expect(parseGdacsFeed(one).events.map((e) => e.externalId)).toEqual(['FL1104306-Orange']);
  });

  it('upgrades only gdacs.org report links to https', () => {
    const other = editItem(EDITED, 'FL1104306', { link: 'http://example.org/x' });
    expect(parseGdacsFeed(other).events[0]!.url).toBe('http://example.org/x');
  });

  it('tidy collapses empty list slots and whitespace', () => {
    expect(tidy('Aruba, , Brazil,  ,, Chile \n x')).toBe('Aruba, Brazil, Chile x');
  });
});

describe('GDACS through the pipeline (dedupe by event + level)', () => {
  it('first poll is silent; Orange alerts once; escalation to Red alerts once; a downgrade and re-polls do not', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const pipeline = createPipeline({ db, channels: createChannelRegistry([]) });
    const poll = (xml: string) => pipeline.store(GDACS_SOURCE, parseGdacsFeed(xml).events);
    const current = (xml: string) => editItem(xml, 'DR1023877', { 'gdacs:iscurrent': 'true' });

    expect(poll(current(REAL)).counts).toMatchObject({ inserted: 1, backfilled: true }); // the drought, silently
    const orange = poll(current(EDITED));
    expect(orange.toNotify.map((e) => e.externalId)).toEqual(['FL1104306-Orange']);
    expect(poll(current(EDITED)).toNotify).toEqual([]); // re-poll
    const red = poll(current(editItem(EDITED, 'FL1104306', { 'gdacs:alertlevel': 'Red' })));
    expect(red.toNotify.map((e) => e.externalId)).toEqual(['FL1104306-Red']);
    expect(poll(current(EDITED)).toNotify).toEqual([]); // back to Orange: already alerted at that level
  });
});

describe('createGdacsSource', () => {
  it('fetches with a timeout and returns parsed events', async () => {
    const fetch = vi.fn(async () => new Response(EDITED));
    const events = await createGdacsSource({ fetch }).fetch();
    expect(events.map((e) => e.externalId)).toEqual(['FL1104306-Orange']);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://www.gdacs.org/xml/rss.xml');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('throws on a non-2xx response (the scheduler logs it and keeps polling)', async () => {
    const fetch = vi.fn(async () => new Response('busy', { status: 503 }));
    await expect(createGdacsSource({ fetch }).fetch()).rejects.toThrow('gdacs feed HTTP 503');
  });

  it('logs skipped items', async () => {
    const log = vi.fn();
    const broken = editItem(EDITED, 'FL1104306', { 'gdacs:eventid': 'x' });
    await createGdacsSource({ fetch: vi.fn(async () => new Response(broken)), log }).fetch();
    expect(log).toHaveBeenCalledWith('gdacs: feed issues', { skipped: 1 });
  });
});

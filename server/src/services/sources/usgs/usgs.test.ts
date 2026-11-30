import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createUsgsSource, parseUsgsFeed } from './index.js';

// Real snapshot of https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson (2026-11-30).
// Expected values below were read from the file by hand, not derived from the parser.
const fixture = JSON.parse(readFileSync(new URL('./fixtures/4.5_day.geojson', import.meta.url), 'utf8'));

describe('parseUsgsFeed (real fixture)', () => {
  it('keeps exactly the 16 earthquakes with magnitude ≥ 5.0 (31 in the feed)', () => {
    expect(fixture.features).toHaveLength(31);
    const { events, skipped } = parseUsgsFeed(fixture, 5.0);
    expect(skipped).toBe(0);
    expect(events.map((e) => e.externalId).sort()).toEqual([
      'us6000uecw', 'us6000ued7', 'us6000uee1', 'us6000uee5', 'us6000uee7', 'us6000ueea', 'us6000ueee', 'us6000uef8',
      'us6000uefc', 'us6000ueg6', 'us6000uegc', 'us6000uehf', 'us6000uehk', 'us6000uehy', 'us6000uei0', 'us6000uei4',
    ]);
  });

  it('includes the boundary (four quakes at exactly M5.0) and excludes M4.7', () => {
    const ids = parseUsgsFeed(fixture, 5.0).events.map((e) => e.externalId);
    for (const id of ['us6000uei0', 'us6000uehf', 'us6000uef8', 'us6000ued7']) expect(ids).toContain(id);
    expect(ids).not.toContain('us6000uej0'); // M4.7 Guatemala
  });

  it('maps the M7.4 Alaska quake field by field', () => {
    const e = parseUsgsFeed(fixture, 5.0).events.find((x) => x.externalId === 'us6000uee5')!;
    expect(e).toEqual({
      externalId: 'us6000uee5',
      category: 'disasters',
      title: 'M 7.4 - 295 km ESE of Attu Station, Alaska',
      body:
        '295 km ESE of Attu Station, Alaska. Depth 10 km. USGS PAGER alert level: green. ' +
        'Oceanic event: check tsunami.gov for official warnings.',
      url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us6000uee5',
      severity: 'M7.4',
      occurredAt: new Date('2026-11-30T03:07:41.480Z'),
      aliases: expect.arrayContaining(['us6000uee5']),
    });
  });

  it('passes every network id as an alias (M6.8 Mexico: ",pt26334002,us6000uei4,attpbhs0,")', () => {
    const e = parseUsgsFeed(fixture, 5.0).events.find((x) => x.externalId === 'us6000uei4')!;
    expect(e.aliases!.sort()).toEqual(['attpbhs0', 'pt26334002', 'us6000uei4']);
  });

  it('the threshold is configurable', () => {
    expect(parseUsgsFeed(fixture, 7.0).events.map((e) => e.externalId)).toEqual(['us6000uee5']);
    expect(parseUsgsFeed(fixture, 4.5).events).toHaveLength(31);
  });
});

describe('parseUsgsFeed (edge cases)', () => {
  const feature = (over: Record<string, unknown> = {}, props: Record<string, unknown> = {}) => ({
    type: 'Feature',
    id: 'x1',
    geometry: { type: 'Point', coordinates: [0, 0, 12.6] },
    properties: { mag: 6, place: 'Somewhere', time: 0, url: 'https://e', title: 'M 6.0 - Somewhere', type: 'earthquake', tsunami: 0, alert: null, ...props },
    ...over,
  });

  it('skips malformed features individually; the rest still parse', () => {
    const { events, skipped } = parseUsgsFeed(
      { features: [feature(), { id: 'bad' }, feature({ id: 'x2' }, { time: 'yesterday' }), feature({ id: 'x3' })] },
      5,
    );
    expect(skipped).toBe(2);
    expect(events.map((e) => e.externalId)).toEqual(['x1', 'x3']);
  });

  it('ignores non-earthquakes and null magnitudes', () => {
    const { events } = parseUsgsFeed(
      { features: [feature({ id: 'blast' }, { type: 'quarry blast' }), feature({ id: 'nomag' }, { mag: null }), feature()] },
      5,
    );
    expect(events.map((e) => e.externalId)).toEqual(['x1']);
  });

  it('never claims a tsunami warning; omits the oceanic note when the flag is 0', () => {
    const [plain] = parseUsgsFeed({ features: [feature()] }, 5).events;
    expect(plain!.body).toBe('Somewhere. Depth 13 km.');
    const [oceanic] = parseUsgsFeed({ features: [feature({}, { tsunami: 1 })] }, 5).events;
    expect(oceanic!.body).toContain('check tsunami.gov');
    expect(oceanic!.body).not.toMatch(/tsunami warning(?! s)/i);
  });

  it('throws when the payload is not a feature collection', () => {
    expect(() => parseUsgsFeed({ error: 'nope' }, 5)).toThrow();
  });
});

describe('createUsgsSource', () => {
  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  it('fetches the feed and returns parsed important events', async () => {
    const fetchStub = vi.fn(async () => jsonResponse(fixture));
    const src = createUsgsSource({ fetch: fetchStub as unknown as typeof fetch });
    const events = await src.fetch();
    expect(events).toHaveLength(16);
    expect(fetchStub).toHaveBeenCalledWith('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson', expect.any(Object));
    expect(src).toMatchObject({ name: 'usgs', category: 'disasters', intervalMs: 300_000 });
  });

  it('throws on non-2xx so the scheduler logs it', async () => {
    const src = createUsgsSource({ fetch: (async () => jsonResponse({}, 503)) as unknown as typeof fetch });
    await expect(src.fetch()).rejects.toThrow('USGS feed HTTP 503');
  });

  it('aborts a hanging request after the timeout', async () => {
    const hanging = ((_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    const src = createUsgsSource({ fetch: hanging, timeoutMs: 50 });
    await expect(src.fetch()).rejects.toThrow(/timeout|abort/i);
  });
});

import { z } from 'zod';
import type { NormalizedEvent, Source } from '../types.js';

/**
 * USGS earthquakes (D4/D14). Field names verified against a real feed snapshot
 * (process/scratch/usgs-4.5_day.geojson): `id` is top-level; `properties.time` is epoch ms;
 * `geometry.coordinates` is [lon, lat, depthKm].
 */
export const USGS_FEED_URL = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson';
export const USGS_SOURCE = 'usgs';

const featureSchema = z.object({
  id: z.string().min(1),
  properties: z.object({
    mag: z.number().nullable(),
    place: z.string().nullable(),
    time: z.number(),
    url: z.string().nullable(),
    title: z.string().nullable(),
    type: z.string(),
    tsunami: z.number().nullable().optional(),
    alert: z.string().nullable().optional(),
    /** All network ids for this quake, e.g. ",pt26334002,us6000uei4,attpbhs0,". The preferred `id` can change. */
    ids: z.string().nullable().optional(),
  }),
  geometry: z.object({ coordinates: z.array(z.number()).min(3) }).nullable(),
});
const feedSchema = z.object({ features: z.array(z.unknown()) });

/**
 * Pure: feed JSON → important events. Malformed features are skipped individually (T9 lesson: one bad item
 * must never sink the batch). Importance = type 'earthquake' and magnitude ≥ minMagnitude.
 */
export function parseUsgsFeed(json: unknown, minMagnitude: number): { events: NormalizedEvent[]; skipped: number } {
  const feed = feedSchema.parse(json); // not even a feature list → let the caller see the error
  const events: NormalizedEvent[] = [];
  let skipped = 0;
  for (const raw of feed.features) {
    const parsed = featureSchema.safeParse(raw);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const { id, properties: p, geometry } = parsed.data;
    if (p.type !== 'earthquake' || p.mag === null || p.mag < minMagnitude) continue;

    const depth = geometry?.coordinates[2];
    const body = [
      p.place ? `${p.place}.` : null,
      typeof depth === 'number' ? `Depth ${Math.round(depth)} km.` : null,
      p.alert ? `USGS PAGER alert level: ${p.alert}.` : null,
      // USGS: the tsunami flag marks large oceanic events; it does NOT mean a tsunami exists. Don't overstate it.
      p.tsunami === 1 ? 'Oceanic event: check tsunami.gov for official warnings.' : null,
    ]
      .filter(Boolean)
      .join(' ');

    events.push({
      externalId: id,
      category: 'disasters',
      title: p.title ?? `M ${p.mag} earthquake${p.place ? ` - ${p.place}` : ''}`,
      body: body || null,
      url: p.url,
      severity: `M${p.mag.toFixed(1)}`,
      occurredAt: new Date(p.time),
      aliases: [...new Set([id, ...(p.ids ?? '').split(',').filter(Boolean)])],
    });
  }
  return { events, skipped };
}

export function createUsgsSource(opts: {
  minMagnitude?: number;
  intervalMs?: number;
  feedUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  log?: (msg: string, extra?: object) => void;
} = {}): Source {
  const minMagnitude = opts.minMagnitude ?? 5.0;
  const doFetch = opts.fetch ?? fetch;
  const log = opts.log ?? (() => {});
  return {
    name: USGS_SOURCE,
    category: 'disasters',
    intervalMs: opts.intervalMs ?? 5 * 60_000,
    async fetch() {
      const res = await doFetch(opts.feedUrl ?? USGS_FEED_URL, {
        signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        headers: { accept: 'application/geo+json, application/json' },
      });
      if (!res.ok) throw new Error(`USGS feed HTTP ${res.status}`);
      const { events, skipped } = parseUsgsFeed(await res.json(), minMagnitude);
      if (skipped) log('usgs: skipped malformed features', { skipped });
      return events;
    },
  };
}

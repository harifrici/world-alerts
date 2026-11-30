import { z } from 'zod';
import type { NormalizedEvent, Source } from '../types.js';

/**
 * Market moves via CoinGecko's keyless `/coins/markets` (D4/D14). Verified against a real snapshot
 * (process/scratch/coingecko-markets.json): an array ordered by market cap; `price_change_percentage_24h` is a
 * percentage (e.g. -3.18463) and can be null (a tokenized loan product in the top 10 had none); `last_updated` is ISO.
 * Stablecoins stay in: a 5% move there is a depeg, which is exactly an important market event (D58).
 */
export const COINGECKO_SOURCE = 'coingecko';
export const COINGECKO_MARKETS_URL = 'https://api.coingecko.com/api/v3/coins/markets';

const coinSchema = z.object({
  id: z.string().min(1).max(100),
  symbol: z.string().min(1).max(30),
  name: z.string().min(1).max(100),
  current_price: z.number().nullable(),
  high_24h: z.number().nullable().optional(),
  low_24h: z.number().nullable().optional(),
  market_cap_rank: z.number().int().nullable().optional(),
  price_change_percentage_24h: z.number().nullable(),
  last_updated: z.string().nullable().optional(),
});
type Coin = z.infer<typeof coinSchema>;

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 6 });

const validDate = (s?: string | null) => {
  const d = s ? new Date(s) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};

function toEvent(coin: Coin, change: number, now: Date): NormalizedEvent {
  const at = validDate(coin.last_updated) ?? now;
  const pct = `${change >= 0 ? '+' : '-'}${Math.abs(change).toFixed(1)}%`;
  const symbol = coin.symbol.toUpperCase();
  const details = [
    coin.current_price != null ? `Price ${usd.format(coin.current_price)}` : null,
    coin.low_24h != null && coin.high_24h != null ? `24h range ${usd.format(coin.low_24h)} – ${usd.format(coin.high_24h)}` : null,
    coin.market_cap_rank != null ? `market-cap rank #${coin.market_cap_rank}` : null,
  ].filter(Boolean);
  return {
    // At most one alert per coin per UTC day (T15): the date is part of the dedupe id.
    externalId: `${coin.id}-${at.toISOString().slice(0, 10)}`,
    category: 'markets',
    title: `${coin.name} (${symbol}) ${change >= 0 ? 'up' : 'down'} ${pct.slice(1)} in 24h`,
    body: details.length ? `${details.join(' · ')}.` : null,
    url: `https://www.coingecko.com/en/coins/${encodeURIComponent(coin.id)}`,
    severity: pct,
    occurredAt: at,
  };
}

export function parseMarkets(
  json: unknown,
  opts: { minChangePct: number; topN: number; now?: Date },
): { events: NormalizedEvent[]; skipped: number } {
  const list = z.array(z.unknown()).parse(json);
  const events: NormalizedEvent[] = [];
  let skipped = 0;
  // Ordered by market cap; the rule covers the top N even if a coin in it is malformed (it's skipped, not replaced).
  for (const raw of list.slice(0, opts.topN)) {
    const parsed = coinSchema.safeParse(raw);
    if (!parsed.success) {
      skipped++;
      continue;
    }
    const change = parsed.data.price_change_percentage_24h;
    if (change == null || !Number.isFinite(change) || Math.abs(change) < opts.minChangePct) continue;
    events.push(toEvent(parsed.data, change, opts.now ?? new Date()));
  }
  return { events, skipped };
}

export function createCoinGeckoSource(
  opts: {
    minChangePct?: number;
    topN?: number;
    intervalMs?: number;
    fetch?: typeof fetch;
    timeoutMs?: number;
    log?: (msg: string, extra?: object) => void;
  } = {},
): Source {
  const doFetch = opts.fetch ?? fetch;
  const log = opts.log ?? (() => {});
  const topN = Math.min(250, Math.max(1, Math.floor(opts.topN ?? 10))); // API: integer per_page, max 250
  const minChangePct = opts.minChangePct ?? 5;
  const url = `${COINGECKO_MARKETS_URL}?${new URLSearchParams({
    vs_currency: 'usd',
    order: 'market_cap_desc',
    per_page: String(topN),
    page: '1',
  })}`;
  return {
    name: COINGECKO_SOURCE,
    category: 'markets',
    // The keyless tier allows a few calls a minute; every 10 minutes is far below that.
    intervalMs: opts.intervalMs ?? 10 * 60_000,
    async fetch() {
      const res = await doFetch(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000), headers: { accept: 'application/json' } });
      if (res.status === 429) {
        // Thrown, so the scheduler logs it and simply polls again next interval (no crash, no tight retry loop).
        const retryAfter = res.headers.get('retry-after');
        throw new Error(`coingecko rate limited (HTTP 429)${retryAfter ? `, retry after ${retryAfter}s` : ''}`);
      }
      if (!res.ok) throw new Error(`coingecko HTTP ${res.status}`);
      const { events, skipped } = parseMarkets(await res.json(), { minChangePct, topN });
      if (skipped) log('coingecko: malformed coins skipped', { skipped });
      return events;
    },
  };
}

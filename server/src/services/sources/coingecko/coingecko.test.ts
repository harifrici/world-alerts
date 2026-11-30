import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { openDb, runMigrations } from '../../../db/client.js';
import { createChannelRegistry } from '../../channels/index.js';
import { createPipeline } from '../../pipeline/index.js';
import { COINGECKO_SOURCE, createCoinGeckoSource, parseMarkets } from './index.js';

type Coin = Record<string, unknown> & { id: string };
/** Real top-10 snapshot (2026-11-30): nothing moved 5% (BTC -3.18% was the largest); figure-heloc's change is null. */
const REAL: Coin[] = JSON.parse(readFileSync(new URL('./fixtures/markets-top10.json', import.meta.url), 'utf8'));

/** The real snapshot with some coins' fields changed. Every edit is spelled out at the call site. */
const edited = (changes: Record<string, Partial<Coin>>) => REAL.map((c) => ({ ...c, ...changes[c.id] }));
const MOVES = edited({
  bitcoin: { price_change_percentage_24h: -6.2345 },
  ethereum: { price_change_percentage_24h: 5 }, // exactly on the threshold: counts
  tether: { price_change_percentage_24h: -4.99 }, // just under: doesn't
});
const opts = { minChangePct: 5, topN: 10 };

describe('parseMarkets', () => {
  it('the real snapshot yields nothing (no top-10 coin moved 5%), with no malformed coins', () => {
    expect(REAL).toHaveLength(10);
    expect(parseMarkets(REAL, opts)).toEqual({ events: [], skipped: 0 });
  });

  it('maps a move (expected values read from the fixture with Python)', () => {
    const { events } = parseMarkets(MOVES, opts);
    expect(events[0]).toEqual({
      externalId: 'bitcoin-2026-11-30',
      category: 'markets',
      title: 'Bitcoin (BTC) down 6.2% in 24h',
      body: 'Price $58,318 · 24h range $58,011 – $60,556 · market-cap rank #1.',
      url: 'https://www.coingecko.com/en/coins/bitcoin',
      severity: '-6.2%',
      occurredAt: new Date('2026-11-30T20:56:57.000Z'),
    });
  });

  it('threshold is inclusive (|change| >= 5) and applies to rises and falls', () => {
    const { events } = parseMarkets(MOVES, opts);
    expect(events.map((e) => [e.externalId, e.title, e.severity])).toEqual([
      ['bitcoin-2026-11-30', 'Bitcoin (BTC) down 6.2% in 24h', '-6.2%'],
      ['ethereum-2026-11-30', 'Ethereum (ETH) up 5.0% in 24h', '+5.0%'],
    ]);
    expect(parseMarkets(MOVES, { ...opts, minChangePct: 6 }).events.map((e) => e.externalId)).toEqual(['bitcoin-2026-11-30']);
  });

  it('stablecoins are covered like any other coin (a depeg is market news, D58)', () => {
    const depeg = edited({ tether: { price_change_percentage_24h: -7.5, current_price: 0.925 } });
    expect(parseMarkets(depeg, opts).events.map((e) => e.title)).toEqual(['Tether (USDT) down 7.5% in 24h']);
  });

  it('only the top N coins count', () => {
    const eleventh = [...REAL, { ...REAL[0]!, id: 'eleventh', price_change_percentage_24h: 50 }];
    expect(parseMarkets(eleventh, opts).events).toEqual([]);
    expect(parseMarkets(edited({ hyperliquid: { price_change_percentage_24h: 9 } }), { ...opts, topN: 9 }).events).toEqual([]);
  });

  it('skips a null change (as figure-heloc has in the real data); counts malformed coins as skipped', () => {
    expect(REAL.find((c) => c.id === 'figure-heloc')!.price_change_percentage_24h).toBeNull();
    const broken = edited({ bitcoin: { price_change_percentage_24h: -9, id: '' }, ethereum: { price_change_percentage_24h: '-9' } });
    const res = parseMarkets([...broken.slice(0, 9), 'not a coin'], opts);
    expect(res).toEqual({ events: [], skipped: 3 });
  });

  it('falls back to the poll time when last_updated is missing or invalid (it also sets the dedupe day)', () => {
    const now = new Date('2026-12-01T00:05:00Z');
    const noDate = edited({ bitcoin: { price_change_percentage_24h: -6, last_updated: 'garbage' } });
    expect(parseMarkets(noDate, { ...opts, now }).events[0]).toMatchObject({ externalId: 'bitcoin-2026-12-01', occurredAt: now });
  });

  it('omits missing price details instead of printing "null"', () => {
    const bare = edited({ bitcoin: { price_change_percentage_24h: 8, current_price: null, high_24h: null, market_cap_rank: null } });
    expect(parseMarkets(bare, opts).events[0]!.body).toBeNull();
  });

  it('rejects a non-array response', () => {
    expect(() => parseMarkets({ status: { error_code: 429 } }, opts)).toThrow();
  });
});

describe('CoinGecko through the pipeline (once per coin per day)', () => {
  it('alerts once per coin per UTC day; the next day alerts again', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const pipeline = createPipeline({ db, channels: createChannelRegistry([]) });
    const poll = (coins: Coin[]) => pipeline.store(COINGECKO_SOURCE, parseMarkets(coins, opts).events).toNotify.map((e) => e.externalId);
    const at = (iso: string, change: number) => edited({ bitcoin: { price_change_percentage_24h: change, last_updated: iso } });

    expect(poll(REAL)).toEqual([]); // first poll: nothing moved, but the source is now marked as polled (D57)
    expect(poll(at('2026-11-30T21:00:00Z', -6))).toEqual(['bitcoin-2026-11-30']);
    expect(poll(at('2026-11-30T21:10:00Z', -8))).toEqual([]); // same day, bigger move: still once
    expect(poll(at('2026-11-30T23:59:00Z', +6))).toEqual([]); // same day, reversed: still once
    expect(poll(at('2026-12-01T00:01:00Z', -6))).toEqual(['bitcoin-2026-12-01']);
  });
});

describe('createCoinGeckoSource', () => {
  const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), init);

  it('requests the top N by market cap in USD, with a timeout', async () => {
    const fetch = vi.fn(async () => json(MOVES));
    const events = await createCoinGeckoSource({ fetch }).fetch();
    expect(events).toHaveLength(2);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://api.coingecko.com/api/v3/coins/markets');
    expect(Object.fromEntries(u.searchParams)).toEqual({ vs_currency: 'usd', order: 'market_cap_desc', per_page: '10', page: '1' });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('a 429 throws a clear error (the scheduler logs it and polls again next interval)', async () => {
    const fetch = vi.fn(async () => json({ status: { error_code: 429 } }, { status: 429, headers: { 'retry-after': '60' } }));
    await expect(createCoinGeckoSource({ fetch }).fetch()).rejects.toThrow('coingecko rate limited (HTTP 429), retry after 60s');
  });

  it('other non-2xx responses throw', async () => {
    const fetch = vi.fn(async () => json({}, { status: 500 }));
    await expect(createCoinGeckoSource({ fetch }).fetch()).rejects.toThrow('coingecko HTTP 500');
  });

  it('logs malformed coins', async () => {
    const log = vi.fn();
    await createCoinGeckoSource({ fetch: vi.fn(async () => json(edited({ bitcoin: { id: '' } }))), log }).fetch();
    expect(log).toHaveBeenCalledWith('coingecko: malformed coins skipped', { skipped: 1 });
  });
});

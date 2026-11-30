import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startScheduler, type Scheduler } from './scheduler.js';
import type { Source } from './sources/types.js';

let scheduler: Scheduler | null = null;
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await scheduler?.stop();
  scheduler = null;
  vi.useRealTimers();
});

const okIngest = () => vi.fn(async () => ({ received: 0, rejected: 0, inserted: 0, sent: 0, failed: 0, backfilled: false }));
const source = (fetchImpl: Source['fetch'], intervalMs = 1000, name = 's1'): Source => ({ name, category: 'news', intervalMs, fetch: fetchImpl });

describe('scheduler', () => {
  it('polls once immediately, then every intervalMs, passing events to the pipeline', async () => {
    const fetch = vi.fn(async () => [{ externalId: 'a', category: 'news' as const, title: 't', occurredAt: new Date() }]);
    const ingest = okIngest();
    scheduler = startScheduler({ sources: [source(fetch)], pipeline: { ingest } });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(ingest).toHaveBeenCalledWith('s1', [expect.objectContaining({ externalId: 'a' })]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('never overlaps a source with itself: ticks during a slow poll are skipped', async () => {
    let finish!: () => void;
    const fetch = vi.fn(() => new Promise<never[]>((r) => (finish = () => r([]))));
    const log = vi.fn();
    scheduler = startScheduler({ sources: [source(fetch)], pipeline: { ingest: okIngest() }, log });
    await vi.advanceTimersByTimeAsync(3500); // 3 ticks while the first poll hangs
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.filter(([m]) => String(m).includes('skipped'))).toHaveLength(3);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(2);
    finish(); // release the second poll too, or afterEach's stop() (correctly) waits for it forever
  });

  it('a failing poll is logged and later ticks still run', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('USGS feed HTTP 503')).mockResolvedValue([]);
    const log = vi.fn();
    scheduler = startScheduler({ sources: [source(fetch)], pipeline: { ingest: okIngest() }, log });
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledWith('poll failed', { source: 's1', error: 'USGS feed HTTP 503' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('sources are independent: a slow one does not block another', async () => {
    const slow = vi.fn(() => new Promise<never[]>(() => {}));
    const fast = vi.fn(async () => []);
    scheduler = startScheduler({ sources: [source(slow, 1000, 'slow'), source(fast, 1000, 'fast')], pipeline: { ingest: okIngest() } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(fast).toHaveBeenCalledTimes(3);
    scheduler = null; // the slow poll never finishes; don't await stop() on it
  });

  it('stop() prevents further polls and waits for an in-flight poll', async () => {
    let finish!: () => void;
    const fetch = vi.fn(() => new Promise<never[]>((r) => (finish = () => r([]))));
    const ingest = okIngest();
    const s = startScheduler({ sources: [source(fetch)], pipeline: { ingest } });
    await vi.advanceTimersByTimeAsync(0);
    let stopped = false;
    const stopping = s.stop().then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false); // still waiting for the in-flight poll
    finish();
    await stopping;
    expect(ingest).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

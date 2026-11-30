import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { openDb, runMigrations, type Db } from '../../db/client.js';
import { alerts, events, notifications, sources, userChannels, users, type Category, type ChannelType } from '../../db/schema.js';
import { createChannelRegistry } from '../channels/index.js';
import { createSlackChannel } from '../channels/slack/index.js';
import type { Channel, NotifiableEvent } from '../channels/types.js';
import { buildManualEvent } from '../sources/manual.js';
import type { NormalizedEvent } from '../sources/types.js';
import { createPipeline } from './index.js';

type Delivery = { channel: ChannelType; to: string; title: string };
let deliveries: Delivery[];
let db: Db;

const fakeChannel = (type: ChannelType): Channel<{ to: string }> => ({
  type,
  label: type,
  configSchema: z.object({ to: z.string() }),
  configFields: [{ name: 'to', label: 'To', input: 'text' }],
  defaultConfig: (u) => ({ to: u.email }),
  async send(config, event: NotifiableEvent) {
    if (config.to.startsWith('fail')) throw new Error(`boom for ${config.to} ` + 'x'.repeat(1000));
    deliveries.push({ channel: type, to: config.to, title: event.title });
    return { previewUrl: `https://preview/${type}/${config.to}` };
  },
});

const pipelineWith = (types: ChannelType[] = ['email', 'slack']) =>
  createPipeline({ db, channels: createChannelRegistry(types.map(fakeChannel)) });

const addUser = (email: string, opts: { categories?: Category[]; disabledCategories?: Category[]; channels?: [ChannelType, boolean, string?][] }) => {
  const u = db.insert(users).values({ email, name: email, passwordHash: 'x' }).returning().get();
  for (const c of opts.categories ?? []) db.insert(alerts).values({ userId: u.id, category: c, enabled: true }).run();
  for (const c of opts.disabledCategories ?? []) db.insert(alerts).values({ userId: u.id, category: c, enabled: false }).run();
  for (const [type, enabled, to] of opts.channels ?? [['email', true]])
    db.insert(userChannels).values({ userId: u.id, type, enabled, config: { to: to ?? email } }).run();
  return u;
};

const ev = (externalId: string, category: Category = 'disasters', title = `Event ${externalId}`): NormalizedEvent => ({
  externalId,
  category,
  title,
  occurredAt: new Date('2026-11-30T10:00:00Z'),
});

/** Seeds one prior event so the source is past its first ingest (backfill rule). */
const warmUp = async (pipeline: ReturnType<typeof pipelineWith>, source = 'usgs') => {
  await pipeline.ingest(source, [ev('warm-up', 'news')]);
};

beforeEach(() => {
  deliveries = [];
  db = openDb(':memory:');
  runMigrations(db);
});

describe('pipeline.ingest', () => {
  it('notifies every enabled channel of every user subscribed to the category, and records each send', async () => {
    const alice = addUser('alice@x', { categories: ['disasters'], channels: [['email', true], ['slack', true, 'alice-slack']] });
    addUser('bob@x', { categories: ['disasters'] });
    const p = pipelineWith();
    await warmUp(p);

    const res = await p.ingest('usgs', [ev('q1')]);
    expect(res).toEqual({ received: 1, rejected: 0, inserted: 1, sent: 3, failed: 0, backfilled: false });
    expect(deliveries.map((d) => `${d.channel}:${d.to}`).sort()).toEqual(['email:alice@x', 'email:bob@x', 'slack:alice-slack']);

    const rows = db.select().from(notifications).all();
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.status === 'sent' && r.error === null && r.previewUrl?.startsWith('https://preview/'))).toBe(true);
    const aliceAlert = db.select().from(alerts).where(eq(alerts.userId, alice.id)).get()!;
    expect(rows.filter((r) => r.alertId === aliceAlert.id).map((r) => r.channel).sort()).toEqual(['email', 'slack']);
  });

  it('skips other categories, disabled alerts, disabled channels and users without channels', async () => {
    addUser('news-only@x', { categories: ['news'] });
    addUser('disabled-alert@x', { disabledCategories: ['disasters'] });
    addUser('disabled-channel@x', { categories: ['disasters'], channels: [['email', false]] });
    addUser('no-channels@x', { categories: ['disasters'], channels: [] });
    addUser('target@x', { categories: ['disasters'] });
    const p = pipelineWith();
    await warmUp(p);

    const res = await p.ingest('usgs', [ev('q1')]);
    expect(deliveries.map((d) => d.to)).toEqual(['target@x']);
    expect(res.sent).toBe(1);
    expect(db.select().from(notifications).all()).toHaveLength(1);
  });

  it('dedupes on (source, externalId): re-ingesting sends nothing and stores nothing new', async () => {
    addUser('alice@x', { categories: ['disasters'] });
    const p = pipelineWith();
    await warmUp(p);

    await p.ingest('usgs', [ev('q1')]);
    const again = await p.ingest('usgs', [ev('q1'), ev('q1')]);
    expect(again).toMatchObject({ received: 2, inserted: 0, sent: 0, failed: 0 });
    expect(deliveries).toHaveLength(1);
    expect(db.select().from(events).where(eq(events.source, 'usgs')).all()).toHaveLength(2); // warm-up + q1
  });

  it('dedupes within a single batch too', async () => {
    addUser('alice@x', { categories: ['disasters'] });
    const p = pipelineWith();
    await warmUp(p);
    const res = await p.ingest('usgs', [ev('dup'), ev('dup')]);
    expect(res).toMatchObject({ received: 2, inserted: 1, sent: 1 });
  });

  it('the same externalId from a different source is a different event', async () => {
    addUser('alice@x', { categories: ['disasters'] });
    const p = pipelineWith();
    await warmUp(p, 'usgs');
    await warmUp(p, 'gdacs');
    await p.ingest('usgs', [ev('42')]);
    await p.ingest('gdacs', [ev('42')]);
    expect(deliveries).toHaveLength(2);
  });

  it('records a failure with a truncated error and keeps sending to everyone else', async () => {
    addUser('fail@x', { categories: ['disasters'] });
    addUser('ok@x', { categories: ['disasters'] });
    const p = pipelineWith();
    await warmUp(p);

    const res = await p.ingest('usgs', [ev('q1')]);
    expect(res).toMatchObject({ sent: 1, failed: 1 });
    expect(deliveries.map((d) => d.to)).toEqual(['ok@x']);
    const failed = db.select().from(notifications).where(eq(notifications.status, 'failed')).get()!;
    expect(failed.error).toMatch(/^boom for fail@x/);
    expect(failed.error!.length).toBe(500);
    expect(failed.previewUrl).toBeNull();
  });

  it('skips channel types that are not registered (e.g. a channel removed from the registry)', async () => {
    addUser('alice@x', { categories: ['disasters'], channels: [['email', true], ['slack', true, 'hook']] });
    const p = pipelineWith(['email']);
    await warmUp(p);
    const res = await p.ingest('usgs', [ev('q1')]);
    expect(res).toMatchObject({ sent: 1, failed: 0 });
    expect(db.select().from(notifications).all().map((n) => n.channel)).toEqual(['email']);
  });

  it('real Slack channel: sends to an enabled webhook and records Slack errors as failures (T13)', async () => {
    const hook = (id: string) => `https://hooks.slack.com/services/T0/B0/${id}`;
    const fetch = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/revoked') ? new Response('invalid_token', { status: 403 }) : new Response('ok'),
    );
    const p = createPipeline({ db, channels: createChannelRegistry([createSlackChannel({ fetch })]) });
    for (const [email, id] of [['alice@x', 'good'], ['bob@x', 'revoked']] as const) {
      const u = db.insert(users).values({ email, name: email, passwordHash: 'x' }).returning().get();
      db.insert(alerts).values({ userId: u.id, category: 'disasters', enabled: true }).run();
      db.insert(userChannels).values({ userId: u.id, type: 'slack', enabled: true, config: { webhookUrl: hook(id) } }).run();
    }
    await warmUp(p);
    expect(await p.ingest('usgs', [ev('q1')])).toMatchObject({ sent: 1, failed: 1 });
    expect(fetch.mock.calls.map(([url]) => String(url)).sort()).toEqual([hook('good'), hook('revoked')]);
    const rows = db.select().from(notifications).all();
    expect(rows.map((r) => [r.channel, r.status, r.error]).sort()).toEqual([
      ['slack', 'failed', 'Slack webhook returned HTTP 403: invalid_token'],
      ['slack', 'sent', null],
    ]);
  });

  it('records invalid stored channel config as a failure (validated before sending)', async () => {
    const u = addUser('alice@x', { categories: ['disasters'], channels: [] });
    db.insert(userChannels).values({ userId: u.id, type: 'email', enabled: true, config: { wrong: 1 } }).run();
    const p = pipelineWith();
    await warmUp(p);
    const res = await p.ingest('usgs', [ev('q1')]);
    expect(res).toMatchObject({ sent: 0, failed: 1 });
    expect(deliveries).toHaveLength(0);
  });

  describe('first-ingest backfill (D11)', () => {
    it("a source's first ingest stores events but notifies nobody", async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      const res = await p.ingest('usgs', [ev('old1'), ev('old2')]);
      expect(res).toEqual({ received: 2, rejected: 0, inserted: 2, sent: 0, failed: 0, backfilled: true });
      expect(deliveries).toHaveLength(0);
      expect(db.select().from(notifications).all()).toHaveLength(0);
    });

    it('the next ingest notifies only for events that are new', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      await p.ingest('usgs', [ev('old1')]);
      const res = await p.ingest('usgs', [ev('old1'), ev('new1')]);
      expect(res).toMatchObject({ inserted: 1, sent: 1, backfilled: false });
      expect(deliveries.map((d) => d.title)).toEqual(['Event new1']);
    });

    it('backfill is per source: another source with history does not count', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      await warmUp(p, 'usgs');
      await warmUp(p, 'usgs');
      const res = await p.ingest('gdacs', [ev('g1')]);
      expect(res.backfilled).toBe(true);
      expect(deliveries).toHaveLength(0);
    });

    it('a first poll that yields nothing still counts: the first real event afterwards notifies (D57)', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      expect(await p.ingest('gdacs', [])).toMatchObject({ inserted: 0, backfilled: false });
      const res = await p.ingest('gdacs', [ev('cyclone')]);
      expect(res).toMatchObject({ inserted: 1, sent: 1, backfilled: false });
      expect(deliveries.map((d) => d.title)).toEqual(['Event cyclone']);
    });

    it('a first poll whose events were all rejected also counts as polled', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      await p.ingest('gdacs', [{ ...ev('bad'), occurredAt: new Date('nope') }]);
      expect(await p.ingest('gdacs', [ev('good')])).toMatchObject({ sent: 1, backfilled: false });
    });

    it('a first poll whose transaction fails does not end the first-poll state', async () => {
      const p = pipelineWith();
      db.run(sql`ALTER TABLE events RENAME TO events_gone`);
      expect(() => p.store('usgs', [ev('q1')])).toThrow();
      db.run(sql`ALTER TABLE events_gone RENAME TO events`);
      expect(db.select().from(sources).all()).toEqual([]);
      expect(p.store('usgs', [ev('q1')]).counts.backfilled).toBe(true);
    });

    it('marks the source once, keeping the first poll time', async () => {
      const p = pipelineWith();
      await p.ingest('usgs', [ev('a')]);
      const first = db.select().from(sources).all();
      await p.ingest('usgs', [ev('b')]);
      await p.ingest('usgs', []);
      expect(first).toHaveLength(1);
      expect(db.select().from(sources).all()).toEqual(first);
    });

    it('alwaysNotify (manual events) notifies even on the very first ingest', async () => {
      addUser('alice@x', { categories: ['news'] });
      const p = pipelineWith();
      const res = await p.ingest('manual', [buildManualEvent({ category: 'news', title: 'Hello' })], { alwaysNotify: true });
      expect(res).toMatchObject({ inserted: 1, sent: 1, backfilled: false });
      expect(deliveries[0]!.title).toBe('Hello');
    });
  });

  describe('malformed events (regression: one bad item used to abort the whole batch)', () => {
    it('rejects an Invalid Date event but stores and notifies the valid ones in the same batch', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      await warmUp(p);
      const bad = { ...ev('bad'), occurredAt: new Date('Sun, 31 Nov 2026 garbage') };
      const res = await p.ingest('usgs', [ev('good1'), bad, ev('good2')]);
      expect(res).toMatchObject({ received: 3, rejected: 1, inserted: 2, sent: 2, failed: 0 });
      const stored = db.select({ id: events.externalId }).from(events).where(eq(events.source, 'usgs')).all().map((r) => r.id);
      expect(stored.sort()).toEqual(['good1', 'good2', 'warm-up']);
    });

    it('rejects empty titles, unknown categories and blank ids; truncates overlong text', async () => {
      const p = pipelineWith();
      await warmUp(p);
      const res = await p.ingest('usgs', [
        { ...ev('t1'), title: '   ' },
        { ...ev('c1'), category: 'sports' as never },
        { ...ev('x'), externalId: '  ' },
        { ...ev('long'), title: 'T'.repeat(2000), body: 'B'.repeat(10_000), severity: 'S'.repeat(500) },
      ]);
      expect(res).toMatchObject({ received: 4, rejected: 3, inserted: 1 });
      const long = db.select().from(events).where(eq(events.externalId, 'long')).get()!;
      expect(long.title).toHaveLength(500);
      expect(long.body).toHaveLength(5000);
      expect(long.severity).toHaveLength(100);
    });

    it('a batch of only bad events stores nothing and does not throw', async () => {
      const p = pipelineWith();
      await warmUp(p);
      const res = await p.ingest('usgs', [{ ...ev('bad'), occurredAt: new Date(NaN) }]);
      expect(res).toMatchObject({ received: 1, rejected: 1, inserted: 0 });
    });
  });

  describe('alias dedupe (regression: USGS can switch a quake\'s preferred id between polls)', () => {
    const quake = (externalId: string, aliases: string[]) => ({ ...ev(externalId), aliases });

    it('the same quake under a different preferred id is not notified twice', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      await warmUp(p);
      await p.ingest('usgs', [quake('pt26334002', ['pt26334002', 'us6000uei4', 'attpbhs0'])]);
      const later = await p.ingest('usgs', [quake('us6000uei4', ['pt26334002', 'us6000uei4', 'attpbhs0'])]);
      expect(later).toMatchObject({ inserted: 0, sent: 0 });
      expect(deliveries).toHaveLength(1);
    });

    it('dedupes aliases within one batch too', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      await warmUp(p);
      const res = await p.ingest('usgs', [quake('a1', ['a1', 'b1']), quake('b1', ['b1', 'a1'])]);
      expect(res).toMatchObject({ received: 2, inserted: 1, sent: 1 });
    });

    it('aliases only match within the same source', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      await warmUp(p, 'usgs');
      await warmUp(p, 'gdacs');
      await p.ingest('usgs', [quake('x1', ['x1'])]);
      // g1's alias "x1" IS a stored externalId, but under another source: must not count as a duplicate.
      const res = await p.ingest('gdacs', [quake('g1', ['g1', 'x1'])]);
      expect(res).toMatchObject({ inserted: 1, sent: 1 });
    });

    it('a quake whose aliases are all new is still inserted', async () => {
      addUser('alice@x', { categories: ['disasters'] });
      const p = pipelineWith();
      await warmUp(p);
      await p.ingest('usgs', [quake('q1', ['q1', 'n1'])]);
      const res = await p.ingest('usgs', [quake('q2', ['q2', 'n2'])]);
      expect(res).toMatchObject({ inserted: 1, sent: 1 });
    });
  });

  it('an empty batch is a no-op', async () => {
    const res = await pipelineWith().ingest('usgs', []);
    expect(res).toEqual({ received: 0, rejected: 0, inserted: 0, sent: 0, failed: 0, backfilled: false });
  });
});

describe('buildManualEvent', () => {
  it('trims, drops empty optionals and assigns a unique externalId', () => {
    const a = buildManualEvent({ category: 'news', title: '  Hi  ', body: '  ', url: '', severity: ' ' });
    const b = buildManualEvent({ category: 'news', title: 'Hi' });
    expect(a).toMatchObject({ category: 'news', title: 'Hi', body: undefined, url: undefined, severity: undefined });
    expect(a.externalId).not.toBe(b.externalId);
  });

  it.each([
    [{ category: 'sports', title: 'x' }],
    [{ category: 'news', title: '   ' }],
    [{ category: 'news', title: 'x', url: 'javascript:alert(1)' }],
    [{ category: 'news', title: 'x', url: 'not a url' }],
  ])('rejects %j', (input) => {
    expect(() => buildManualEvent(input as never)).toThrow();
  });

  it('accepts an https URL', () => {
    expect(buildManualEvent({ category: 'news', title: 'x', url: 'https://bbc.co.uk/news' }).url).toBe('https://bbc.co.uk/news');
  });
});

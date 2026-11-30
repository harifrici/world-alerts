import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { alerts, events, notifications, userChannels, users } from '../../db/schema.js';
import { createChannelRegistry } from '../../services/channels/index.js';
import type { Channel } from '../../services/channels/types.js';
import { adminAuthHeader, makeTestApp } from '../../test/helpers.js';

/** Fake email channel whose sends block until the test calls release(). */
let release: () => void;
let gate: Promise<void>;
let sends: string[];
const gatedEmail: Channel<{ to: string }> = {
  type: 'email',
  label: 'Email',
  configSchema: z.object({ to: z.string() }),
  configFields: [{ name: 'to', label: 'To', input: 'email' }],
  defaultConfig: (u) => ({ to: u.email }),
  async send(config, event) {
    await gate;
    if (config.to.startsWith('fail')) throw new Error('SMTP 550');
    sends.push(`${config.to}:${event.title}`);
    return { previewUrl: `https://ethereal.email/message/${sends.length}` };
  },
};

let app: FastifyInstance;
let db: Db;

beforeEach(() => {
  sends = [];
  gate = new Promise((r) => (release = r));
  ({ app, db } = makeTestApp({ channels: createChannelRegistry([gatedEmail]) }));
});
afterEach(async () => {
  release();
  await app.close();
});

const admin = (method: 'GET' | 'POST', url: string, payload?: unknown, auth: string | null = adminAuthHeader()) =>
  app.inject({ method, url, payload: payload as object, headers: auth ? { authorization: auth } : {} });

const subscriber = (email: string, categories: ('news' | 'markets' | 'disasters')[], disabled: ('news' | 'markets' | 'disasters')[] = []) => {
  const u = db.insert(users).values({ email, name: email.split('@')[0]!, passwordHash: 'x' }).returning().get();
  for (const c of categories) db.insert(alerts).values({ userId: u.id, category: c, enabled: true }).run();
  for (const c of disabled) db.insert(alerts).values({ userId: u.id, category: c, enabled: false }).run();
  db.insert(userChannels).values({ userId: u.id, type: 'email', enabled: true, config: { to: email } }).run();
  return u;
};

describe('auth', () => {
  it.each([
    ['GET', '/api/admin/alerts'],
    ['GET', '/api/admin/notifications'],
    ['POST', '/api/admin/events/manual'],
    ['GET', '/api/%61dmin/notifications'],
    ['POST', '/api/admin/events/%6Danual'],
  ] as const)('%s %s needs admin credentials', async (method, url) => {
    const res = await admin(method, url, { category: 'news', title: 'x' }, null);
    expect(res.statusCode).toBe(401);
    expect(db.select().from(events).all()).toHaveLength(0);
  });
});

describe('GET /api/admin/alerts', () => {
  it('lists every user with an on/off per category (disabled rows count as off)', async () => {
    subscriber('alice@x', ['news', 'disasters'], ['markets']);
    db.insert(users).values({ email: 'nobody@x', name: 'nobody', passwordHash: 'x' }).run();
    const res = await admin('GET', '/api/admin/alerts');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { id: 1, email: 'alice@x', name: 'alice', categories: { news: true, markets: false, disasters: true } },
      { id: 2, email: 'nobody@x', name: 'nobody', categories: { news: false, markets: false, disasters: false } },
    ]);
    expect(res.body).not.toMatch(/password/i);
  });
});

describe('POST /api/admin/events/manual', () => {
  it('answers 202 while sends are still pending; drain() completes them and records rows', async () => {
    subscriber('alice@x', ['disasters']);
    subscriber('bob@x', ['news']);

    const res = await admin('POST', '/api/admin/events/manual', { category: 'disasters', title: 'Quake', severity: 'M6' });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ eventId: expect.any(Number), status: 'sending' });
    // Response arrived, but the gated send hasn't run: nothing delivered or recorded yet.
    expect(sends).toHaveLength(0);
    expect(db.select().from(notifications).all()).toHaveLength(0);

    release();
    await app.pipeline.drain();
    expect(sends).toEqual(['alice@x:Quake']);
    const rows = db.select().from(notifications).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'sent', previewUrl: 'https://ethereal.email/message/1' });
  });

  it('notifies even though "manual" has no prior events (alwaysNotify)', async () => {
    subscriber('alice@x', ['news']);
    release();
    await admin('POST', '/api/admin/events/manual', { category: 'news', title: 'First ever' });
    await app.pipeline.drain();
    expect(sends).toEqual(['alice@x:First ever']);
  });

  it('400 with field issues for invalid input; nothing stored', async () => {
    const res = await admin('POST', '/api/admin/events/manual', { category: 'sports', title: '  ', url: 'javascript:alert(1)' });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues.map((i: { path: string }) => i.path).sort()).toEqual(['category', 'title', 'url']);
    expect(db.select().from(events).all()).toHaveLength(0);
  });

  it('app.close() waits for in-flight background sends before closing the DB', async () => {
    subscriber('alice@x', ['news']);
    await admin('POST', '/api/admin/events/manual', { category: 'news', title: 'Shutdown test' });

    const realClose = db.$client.close.bind(db.$client);
    let rowsAtClose = -1;
    db.$client.close = () => {
      rowsAtClose = db.select().from(notifications).all().length;
      return realClose();
    };
    const closing = app.close();
    await new Promise((r) => setTimeout(r, 20));
    release();
    await closing;
    expect(rowsAtClose).toBe(1);
    app = makeTestApp().app; // afterEach closes a fresh app
  });
});

describe('GET /api/admin/notifications', () => {
  const seed = async (n: number) => {
    subscriber('alice@x', ['news']);
    subscriber('fail@x', ['news']);
    release();
    for (let i = 1; i <= n; i++) await admin('POST', '/api/admin/events/manual', { category: 'news', title: `Event ${i}` });
    await app.pipeline.drain();
  };

  it('newest first, joined with user and event, with totals per status', async () => {
    await seed(2);
    const body = (await admin('GET', '/api/admin/notifications')).json();
    expect(body.totals).toEqual({ sent: 2, failed: 2 });
    expect(body.items).toHaveLength(4);
    expect(body.items.map((i: { id: number }) => i.id)).toEqual([4, 3, 2, 1]);
    expect(body.items[0]).toMatchObject({
      status: 'failed',
      error: 'SMTP 550',
      previewUrl: null,
      user: { email: 'fail@x' },
      event: { title: 'Event 2', category: 'news', source: 'manual' },
    });
    expect(body.nextBefore).toBeNull();
  });

  it('filters by status and pages with before/limit', async () => {
    await seed(3);
    const sent = (await admin('GET', '/api/admin/notifications?status=sent')).json();
    expect(sent.items.every((i: { status: string }) => i.status === 'sent')).toBe(true);
    expect(sent.items).toHaveLength(3);

    const page1 = (await admin('GET', '/api/admin/notifications?limit=2')).json();
    expect(page1.items.map((i: { id: number }) => i.id)).toEqual([6, 5]);
    expect(page1.nextBefore).toBe(5);
    const page2 = (await admin('GET', `/api/admin/notifications?limit=2&before=${page1.nextBefore}`)).json();
    expect(page2.items.map((i: { id: number }) => i.id)).toEqual([4, 3]);
  });

  it('400 for a bad status or an out-of-range limit', async () => {
    expect((await admin('GET', '/api/admin/notifications?status=pending')).statusCode).toBe(400);
    expect((await admin('GET', '/api/admin/notifications?limit=1000')).statusCode).toBe(400);
    expect((await admin('GET', '/api/admin/notifications?limit=0')).statusCode).toBe(400);
  });
});

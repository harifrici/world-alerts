import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../db/client.js';
import { alerts, events, notifications } from '../../db/schema.js';
import { makeTestApp, signIn } from '../../test/helpers.js';

let app: FastifyInstance;
let db: Db;
let alice: Awaited<ReturnType<typeof signIn>>;
let bob: Awaited<ReturnType<typeof signIn>>;

beforeEach(async () => {
  ({ app, db } = makeTestApp());
  alice = await signIn(app, db, 'alice@example.com');
  bob = await signIn(app, db, 'bob@example.com');
});
afterEach(async () => {
  await app.close();
});

const req = (who: typeof alice | null, method: 'GET' | 'PUT', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object, cookies: who ? who.cookies : {} });
const enabledMap = async (who: typeof alice) =>
  Object.fromEntries((await req(who, 'GET', '/api/me/alerts')).json().map((a: { category: string; enabled: boolean }) => [a.category, a.enabled]));

describe('GET /api/me/alerts', () => {
  it('lists every category, all off by default, with label and description', async () => {
    const res = await req(alice, 'GET', '/api/me/alerts');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.map((a: { category: string }) => a.category)).toEqual(['news', 'markets', 'disasters']);
    for (const a of body) {
      expect(a.enabled).toBe(false);
      expect(a.label).toBeTruthy();
      expect(a.description).toBeTruthy();
    }
  });

  it("never shows another user's subscriptions (Bob sees all off after Alice subscribes)", async () => {
    await req(alice, 'PUT', '/api/me/alerts/disasters', { enabled: true });
    expect(await enabledMap(bob)).toEqual({ news: false, markets: false, disasters: false });
  });

  it('401 when signed out, including encoded spellings', async () => {
    for (const url of ['/api/me/alerts', '/api/me/%61lerts', '/%61pi/me/alerts']) {
      expect((await req(null, 'GET', url)).statusCode).toBe(401);
    }
  });
});

describe('PUT /api/me/alerts/:category', () => {
  it('subscribes and unsubscribes; GET reflects it', async () => {
    const on = await req(alice, 'PUT', '/api/me/alerts/news', { enabled: true });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ category: 'news', label: 'News', enabled: true });
    expect(await enabledMap(alice)).toEqual({ news: true, markets: false, disasters: false });

    await req(alice, 'PUT', '/api/me/alerts/news', { enabled: false });
    expect(await enabledMap(alice)).toEqual({ news: false, markets: false, disasters: false });
  });

  it('unsubscribing keeps the row (upsert), so notification history survives', async () => {
    await req(alice, 'PUT', '/api/me/alerts/news', { enabled: true });
    const alert = db.select().from(alerts).where(eq(alerts.userId, alice.user.id)).get()!;
    const ev = db
      .insert(events)
      .values({ source: 'manual', externalId: 'e1', category: 'news', title: 't', occurredAt: new Date() })
      .returning()
      .get();
    db.insert(notifications).values({ alertId: alert.id, eventId: ev.id, channel: 'email', status: 'sent' }).run();

    await req(alice, 'PUT', '/api/me/alerts/news', { enabled: false });
    await req(alice, 'PUT', '/api/me/alerts/news', { enabled: true });

    const rows = db.select().from(alerts).where(eq(alerts.userId, alice.user.id)).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(alert.id);
    expect(db.select().from(notifications).all()).toHaveLength(1);
  });

  it("only changes the signed-in user's row", async () => {
    await req(bob, 'PUT', '/api/me/alerts/markets', { enabled: true });
    await req(alice, 'PUT', '/api/me/alerts/markets', { enabled: false });
    expect((await enabledMap(bob)).markets).toBe(true);
  });

  it('400 for an unknown category or a malformed body; 401 when signed out', async () => {
    expect((await req(alice, 'PUT', '/api/me/alerts/sports', { enabled: true })).statusCode).toBe(400);
    expect((await req(alice, 'PUT', '/api/me/alerts/news', { enabled: 'yes' })).statusCode).toBe(400);
    expect((await req(alice, 'PUT', '/api/me/alerts/news', { enabled: true, userId: bob.user.id })).statusCode).toBe(400);
    expect((await req(null, 'PUT', '/api/me/alerts/news', { enabled: true })).statusCode).toBe(401);
    expect(db.select().from(alerts).all()).toHaveLength(0);
  });
});

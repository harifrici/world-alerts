import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { openDb, runMigrations, type Db } from './client.js';
import { alerts, events, normalizeEmail, notifications, sources, userChannels, users } from './schema.js';
import { seed } from './seed.js';

let db: Db;

// Drizzle wraps driver errors ("Failed to run the query ..."); the SQLite message is on .cause.
const dbError = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return `${err.message} | ${err.cause?.message ?? ''}`;
  }
  throw new Error('expected a DB error, but the statement succeeded');
};

beforeEach(() => {
  db = openDb(':memory:');
  runMigrations(db);
});

const addUser = (email = 'u@example.com') =>
  db.insert(users).values({ email, name: 'U', passwordHash: 'x' }).returning().get();

const addEvent = (externalId = 'e1') =>
  db
    .insert(events)
    .values({ source: 'manual', externalId, category: 'news', title: 'T', occurredAt: new Date() })
    .returning()
    .get();

describe('schema', () => {
  it('migrations create all 6 tables', () => {
    const names = db
      .all<{ name: string }>(sql`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .map((r) => r.name)
      .filter((n) => !n.startsWith('sqlite_') && !n.startsWith('__drizzle'))
      .sort();
    expect(names).toEqual(['alerts', 'events', 'notifications', 'sources', 'user_channels', 'users']);
  });

  it('migration 0001 marks every source that already has events as polled (D57), at its earliest event', () => {
    const insert = readFileSync(new URL('../../drizzle/0001_sources.sql', import.meta.url), 'utf8')
      .split('--> statement-breakpoint')
      .map((stmt) => stmt.replace(/^\s*--.*$/gm, '').trim())
      .find((stmt) => stmt.startsWith('INSERT'))!;
    const at = (iso: string) => new Date(iso);
    for (const [source, externalId, createdAt] of [
      ['usgs', 'a', '2026-11-30T10:00:00Z'],
      ['usgs', 'b', '2026-11-30T09:00:00Z'],
      ['bbc-news', 'c', '2026-11-30T11:00:00Z'],
    ] as const) {
      db.insert(events).values({ source, externalId, category: 'news', title: 'T', occurredAt: new Date(), createdAt: at(createdAt) }).run();
    }
    db.run(sql.raw(insert));
    expect(db.select().from(sources).orderBy(sources.name).all()).toEqual([
      { name: 'bbc-news', firstPolledAt: at('2026-11-30T11:00:00Z') },
      { name: 'usgs', firstPolledAt: at('2026-11-30T09:00:00Z') },
    ]);
  });

  it('rejects duplicate user email', () => {
    addUser('dup@example.com');
    expect(dbError(() => addUser('dup@example.com'))).toMatch(/UNIQUE/);
  });

  it('rejects an email that differs only by case', () => {
    addUser('alice@example.com');
    expect(dbError(() => addUser('Alice@Example.com'))).toMatch(/UNIQUE/);
  });

  it('normalizeEmail trims and lower-cases', () => {
    expect(normalizeEmail('  Alice@Example.COM ')).toBe('alice@example.com');
  });

  it('rejects a second channel of the same type for a user', () => {
    const u = addUser();
    db.insert(userChannels).values({ userId: u.id, type: 'email', config: {} }).run();
    expect(() => db.insert(userChannels).values({ userId: u.id, type: 'email', config: {} }).run()).toThrow(/UNIQUE/);
  });

  it('rejects a duplicate alert per user and category', () => {
    const u = addUser();
    db.insert(alerts).values({ userId: u.id, category: 'news' }).run();
    expect(() => db.insert(alerts).values({ userId: u.id, category: 'news' }).run()).toThrow(/UNIQUE/);
  });

  it('dedupes events on (source, external_id)', () => {
    addEvent('same');
    expect(() => addEvent('same')).toThrow(/UNIQUE/);
  });

  it('rejects a duplicate notification for (alert, event, channel)', () => {
    const u = addUser();
    const a = db.insert(alerts).values({ userId: u.id, category: 'news' }).returning().get();
    const e = addEvent();
    const n = { alertId: a.id, eventId: e.id, channel: 'email' as const, status: 'sent' as const };
    db.insert(notifications).values(n).run();
    expect(() => db.insert(notifications).values(n).run()).toThrow(/UNIQUE/);
  });

  it('CHECK constraint rejects an unknown notification status even when bypassing TS types', () => {
    const u = addUser();
    const a = db.insert(alerts).values({ userId: u.id, category: 'news' }).returning().get();
    const e = addEvent();
    expect(
      dbError(() =>
        db.run(sql`INSERT INTO notifications (alert_id, event_id, channel, status, sent_at) VALUES (${a.id}, ${e.id}, 'email', 'bogus', 0)`),
      ),
    ).toMatch(/CHECK constraint failed: notifications_status_ck/);
  });

  it('enforces foreign keys', () => {
    expect(() => db.insert(alerts).values({ userId: 999, category: 'news' }).run()).toThrow(/FOREIGN KEY/);
  });

  it('deleting a user cascades to channels, alerts and notifications, but keeps events', () => {
    const u = addUser();
    db.insert(userChannels).values({ userId: u.id, type: 'email', config: { to: 'u@example.com' } }).run();
    const a = db.insert(alerts).values({ userId: u.id, category: 'news' }).returning().get();
    const e = addEvent();
    db.insert(notifications).values({ alertId: a.id, eventId: e.id, channel: 'email', status: 'sent' }).run();

    db.delete(users).where(eq(users.id, u.id)).run();

    expect(db.select().from(userChannels).all()).toHaveLength(0);
    expect(db.select().from(alerts).all()).toHaveLength(0);
    expect(db.select().from(notifications).all()).toHaveLength(0);
    expect(db.select().from(events).all()).toHaveLength(1);
  });

  it('round-trips JSON config and booleans', () => {
    const u = addUser();
    db.insert(userChannels).values({ userId: u.id, type: 'slack', config: { webhookUrl: 'https://x' }, enabled: true }).run();
    const row = db.select().from(userChannels).get();
    expect(row?.config).toEqual({ webhookUrl: 'https://x' });
    expect(row?.enabled).toBe(true);
  });
});

describe('seed', () => {
  it('is idempotent', () => {
    seed(db);
    seed(db);
    expect(db.select().from(users).all()).toHaveLength(2);
    expect(db.select().from(userChannels).all()).toHaveLength(3);
    expect(db.select().from(alerts).all()).toHaveLength(3);
  });
});

import { sql } from 'drizzle-orm';
import { check, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const CHANNEL_TYPES = ['email', 'slack'] as const;
export const CATEGORIES = ['news', 'markets', 'disasters'] as const;
export const NOTIFICATION_STATUSES = ['sent', 'failed'] as const;

export type ChannelType = (typeof CHANNEL_TYPES)[number];
export type Category = (typeof CATEGORIES)[number];
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

// No CHECK constraints on category / channel type: those sets are meant to grow ("add more channels later"),
// and SQLite can only change a CHECK by rebuilding the table. Drizzle's migrator runs in a transaction where
// PRAGMA foreign_keys=OFF is ignored, so rebuilding a parent table (alerts, events) would cascade-delete
// notifications. These values are validated in the app (TS enums + Zod) instead. See decision D25.
// Builds "col IN ('a','b')" for a CHECK constraint. Values are our own constants, never user input.
const oneOf = (column: string, values: readonly string[]) =>
  sql.raw(`${column} IN (${values.map((v) => `'${v}'`).join(', ')})`);

const now = () => new Date();

/** Canonical form for stored and looked-up emails. Use on every write and lookup (seed, admin CRUD, login). */
export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export const users = sqliteTable(
  'users',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  // Case-insensitive uniqueness at the DB level, as a backstop for any write path that skips normalizeEmail.
  (t) => [uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`)],
);

/** Columns safe to send to clients. password_hash must never leave the server. */
export const publicUserColumns = { id: users.id, email: users.email, name: users.name, createdAt: users.createdAt };
export type PublicUser = { id: number; email: string; name: string; createdAt: Date };

export const userChannels = sqliteTable(
  'user_channels',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type', { enum: CHANNEL_TYPES }).notNull(),
    // Shape is validated per channel type by that channel's Zod schema (services/channels).
    config: text('config', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [uniqueIndex('user_channels_user_type_uq').on(t.userId, t.type)],
);

export const alerts = sqliteTable(
  'alerts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    category: text('category', { enum: CATEGORIES }).notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [uniqueIndex('alerts_user_category_uq').on(t.userId, t.category)],
);

export const events = sqliteTable(
  'events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    source: text('source').notNull(),
    externalId: text('external_id').notNull(),
    category: text('category', { enum: CATEGORIES }).notNull(),
    title: text('title').notNull(),
    body: text('body'),
    url: text('url'),
    // Human-readable, source-specific (e.g. "M6.1", "Red", "+7.2%"). Importance filtering happens in the source.
    severity: text('severity'),
    occurredAt: integer('occurred_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex('events_source_external_uq').on(t.source, t.externalId)],
);

/**
 * One row per source that has completed a poll (D57). The first-poll rule (D11) checks this table, not `events`:
 * a sparse source (GDACS, CoinGecko) often returns nothing, and its first real alert must not count as the backfill.
 */
export const sources = sqliteTable('sources', {
  name: text('name').primaryKey(),
  firstPolledAt: integer('first_polled_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
});

export const notifications = sqliteTable(
  'notifications',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    alertId: integer('alert_id')
      .notNull()
      .references(() => alerts.id, { onDelete: 'cascade' }),
    eventId: integer('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    // Channel type as text, deliberately no FK to user_channels: the record stays valid if config changes.
    channel: text('channel', { enum: CHANNEL_TYPES }).notNull(),
    status: text('status', { enum: NOTIFICATION_STATUSES }).notNull(),
    error: text('error'),
    previewUrl: text('preview_url'),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex('notifications_alert_event_channel_uq').on(t.alertId, t.eventId, t.channel),
    check('notifications_status_ck', oneOf('status', NOTIFICATION_STATUSES)),
  ],
);

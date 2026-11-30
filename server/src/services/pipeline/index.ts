import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { alerts, CATEGORIES, events, notifications, sources, userChannels, type ChannelType, type NotificationStatus } from '../../db/schema.js';
import type { ChannelRegistry } from '../channels/index.js';
import type { NotifiableEvent } from '../channels/types.js';
import type { NormalizedEvent } from '../sources/types.js';

export type IngestResult = {
  received: number;
  /** Malformed events dropped before storage (logged). Never stored, so they can't block the batch. */
  rejected: number;
  /** New events stored (duplicates by source+externalId are dropped). */
  inserted: number;
  sent: number;
  failed: number;
  /** True when this was the source's first ingest: events were stored but nobody was notified (D11). */
  backfilled: boolean;
};

export type StoredEvent = typeof events.$inferSelect;

export type StoreResult = {
  counts: Pick<IngestResult, 'received' | 'rejected' | 'inserted' | 'backfilled'>;
  /** Newly stored events that should be notified (empty on a backfilled first ingest). */
  toNotify: StoredEvent[];
};

export type Pipeline = {
  /** Validate → dedupe → store, applying the first-ingest rule. Synchronous (SQLite). */
  store(source: string, events: NormalizedEvent[], opts?: { alwaysNotify?: boolean }): StoreResult;
  /** Match → send → record, for already-stored events. */
  notify(events: StoredEvent[]): Promise<{ sent: number; failed: number }>;
  /** store + notify, awaited. Used by the scheduler (T11) and the demo script. */
  ingest(source: string, events: NormalizedEvent[], opts?: { alwaysNotify?: boolean }): Promise<IngestResult>;
  /** Fire-and-forget notify, tracked so drain() can wait for it (HTTP requests don't wait for sends). */
  notifyInBackground(events: StoredEvent[]): void;
  /** Resolves when all background sends have finished. Called on shutdown and in tests. */
  drain(): Promise<void>;
};

const MAX_ERROR_LENGTH = 500;

const cap = (max: number) =>
  z
    .string()
    .nullish()
    .transform((s) => (s ? s.slice(0, max) : null));

/**
 * Sources are untrusted (feeds). Validate every event before it reaches the DB: one malformed item must not
 * abort the batch (a failed transaction stores nothing, so the same bad item would block every later poll).
 * Hard errors reject the event; overlong optional text is truncated.
 */
const eventSchema = z.object({
  externalId: z.string().trim().min(1).max(500),
  category: z.enum(CATEGORIES),
  title: z
    .string()
    .trim()
    .min(1)
    .transform((s) => s.slice(0, 500)),
  body: cap(5000),
  url: cap(2000),
  severity: cap(100),
  occurredAt: z.date(), // rejects Invalid Date
  aliases: z.array(z.string().min(1).max(500)).max(50).optional(),
});

/**
 * Synchronous pipeline (D10): store → dedupe → match → send → record. No queue or retries yet.
 * Sends run one after another; SMTP timeouts (T6) bound how long one send can take. HTTP callers use
 * store() + notifyInBackground() so a request never waits for every send (T9 review).
 */
export function createPipeline(deps: { db: Db; channels: ChannelRegistry; log?: (msg: string, extra?: object) => void }): Pipeline {
  const { db, channels } = deps;
  const log = deps.log ?? (() => {});
  const inFlight = new Set<Promise<unknown>>();

  const store: Pipeline['store'] = (source, incoming, opts = {}) => {
    const counts = { received: incoming.length, rejected: 0, inserted: 0, backfilled: false };

    const valid = incoming.flatMap((e) => {
      const parsed = eventSchema.safeParse(e);
      if (parsed.success) return [parsed.data];
      counts.rejected++;
      log('rejected malformed event', {
        source,
        externalId: (e as { externalId?: unknown })?.externalId,
        issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
      return [];
    });
    // First-poll rule (D11/D17/D57): a source that has never completed a poll stores without notifying.
    // Tracked in `sources`, not by "has stored events": a sparse source's first poll often yields nothing.
    const firstIngest = !opts.alwaysNotify && !db.select({ name: sources.name }).from(sources).where(eq(sources.name, source)).get();
    const markPolled = (tx: Pick<Db, 'insert'>) => tx.insert(sources).values({ name: source }).onConflictDoNothing().run();

    if (valid.length === 0) {
      markPolled(db);
      return { counts, toNotify: [] };
    }

    // Dedupe: only rows that were actually inserted move on. Re-polling the same feed sends nothing.
    // Per event, in order: alias check, then insert. One loop (not filter-then-map) so the alias check also sees
    // events inserted earlier in this same batch. The same real-world event under another id is a duplicate.
    // The poll mark is in the same transaction: a failed batch must not end the source's first-poll state.
    const inserted = db.transaction((tx) => {
      markPolled(tx);
      const rows: StoredEvent[] = [];
      for (const e of valid) {
        if (e.aliases?.length) {
          const seen = tx
            .select({ id: events.id })
            .from(events)
            .where(and(eq(events.source, source), inArray(events.externalId, e.aliases)))
            .limit(1)
            .get();
          if (seen) continue;
        }
        const row = tx
          .insert(events)
          .values({
            source,
            externalId: e.externalId,
            category: e.category,
            title: e.title,
            body: e.body,
            url: e.url,
            severity: e.severity,
            occurredAt: e.occurredAt,
          })
          .onConflictDoNothing()
          .returning()
          .get();
        if (row) rows.push(row);
      }
      return rows;
    });
    counts.inserted = inserted.length;

    if (firstIngest) {
      counts.backfilled = true;
      log('first ingest for source: stored without notifying', { source, inserted: inserted.length });
      return { counts, toNotify: [] };
    }
    return { counts, toNotify: inserted };
  };

  const notify: Pipeline['notify'] = async (stored) => {
    const totals = { sent: 0, failed: 0 };
    for (const ev of stored) {
      // Every enabled alert for this category × that user's enabled channels.
      const targets = db
        .select({ alertId: alerts.id, channel: userChannels.type, config: userChannels.config })
        .from(alerts)
        .innerJoin(userChannels, and(eq(userChannels.userId, alerts.userId), eq(userChannels.enabled, true)))
        .where(and(eq(alerts.category, ev.category), eq(alerts.enabled, true)))
        .orderBy(asc(alerts.id), asc(userChannels.type))
        .all();

      const notifiable: NotifiableEvent = {
        source: ev.source,
        category: ev.category,
        title: ev.title,
        body: ev.body,
        url: ev.url,
        severity: ev.severity,
        occurredAt: ev.occurredAt,
      };

      for (const t of targets) {
        if (!channels.getChannel(t.channel)) continue; // e.g. a stored row for a channel no longer in the registry

        let status: NotificationStatus;
        let error: string | null = null;
        let previewUrl: string | null = null;
        try {
          previewUrl = (await channels.sendVia(t.channel, t.config, notifiable)).previewUrl ?? null;
          status = 'sent';
        } catch (err) {
          status = 'failed';
          error = (err instanceof Error ? err.message : String(err)).slice(0, MAX_ERROR_LENGTH);
          log('notification failed', { eventId: ev.id, alertId: t.alertId, channel: t.channel, error });
        }

        db.insert(notifications)
          .values({ alertId: t.alertId, eventId: ev.id, channel: t.channel as ChannelType, status, error, previewUrl })
          .onConflictDoNothing()
          .run();
        totals[status]++;
      }
    }
    return totals;
  };

  return {
    store,
    notify,
    async ingest(source, incoming, opts) {
      const { counts, toNotify } = store(source, incoming, opts);
      const { sent, failed } = await notify(toNotify);
      return { ...counts, sent, failed };
    },
    notifyInBackground(stored) {
      if (stored.length === 0) return;
      const job = notify(stored)
        .catch((err) => log('background notify crashed', { error: err instanceof Error ? err.message : String(err) }))
        .finally(() => inFlight.delete(job));
      inFlight.add(job);
    },
    async drain() {
      while (inFlight.size > 0) await Promise.all([...inFlight]);
    },
  };
}

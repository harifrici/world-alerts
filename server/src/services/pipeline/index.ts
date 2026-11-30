import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { alerts, CATEGORIES, events, notifications, userChannels, type ChannelType, type NotificationStatus } from '../../db/schema.js';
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

export type Pipeline = {
  ingest(source: string, events: NormalizedEvent[], opts?: { alwaysNotify?: boolean }): Promise<IngestResult>;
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
});

/**
 * Synchronous pipeline (D10): store → dedupe → match → send inline → record. No queue or retries yet.
 * Sends run one after another; SMTP timeouts (T6) bound how long one send can take.
 */
export function createPipeline(deps: { db: Db; channels: ChannelRegistry; log?: (msg: string, extra?: object) => void }): Pipeline {
  const { db, channels } = deps;
  const log = deps.log ?? (() => {});

  return {
    async ingest(source, incoming, opts = {}) {
      const result: IngestResult = { received: incoming.length, rejected: 0, inserted: 0, sent: 0, failed: 0, backfilled: false };

      const valid = incoming.flatMap((e) => {
        const parsed = eventSchema.safeParse(e);
        if (parsed.success) return [parsed.data];
        result.rejected++;
        log('rejected malformed event', {
          source,
          externalId: (e as { externalId?: unknown })?.externalId,
          issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        });
        return [];
      });
      if (valid.length === 0) return result;

      // First-ingest rule (D11/D17): a source with no stored events yet is "first poll"; store, don't notify.
      const firstIngest =
        !opts.alwaysNotify && !db.select({ id: events.id }).from(events).where(eq(events.source, source)).limit(1).get();

      // Dedupe: only rows that were actually inserted move on. Re-polling the same feed sends nothing.
      const inserted = db.transaction((tx) =>
        valid
          .map((e) =>
            tx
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
              .get(),
          )
          .filter((row): row is NonNullable<typeof row> => row !== undefined),
      );
      result.inserted = inserted.length;

      if (firstIngest) {
        result.backfilled = true;
        log('first ingest for source: stored without notifying', { source, inserted: inserted.length });
        return result;
      }

      for (const ev of inserted) {
        // Every enabled alert for this category × that user's enabled channels.
        const targets = db
          .select({ alertId: alerts.id, channel: userChannels.type, config: userChannels.config })
          .from(alerts)
          .innerJoin(userChannels, and(eq(userChannels.userId, alerts.userId), eq(userChannels.enabled, true)))
          .where(and(eq(alerts.category, ev.category), eq(alerts.enabled, true)))
          .orderBy(asc(alerts.id), asc(userChannels.type))
          .all();

        const notifiable: NotifiableEvent = {
          source,
          category: ev.category,
          title: ev.title,
          body: ev.body,
          url: ev.url,
          severity: ev.severity,
          occurredAt: ev.occurredAt,
        };

        for (const t of targets) {
          if (!channels.getChannel(t.channel)) continue; // e.g. an enabled 'slack' row before T13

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
          if (status === 'sent') result.sent++;
          else result.failed++;
        }
      }
      return result;
    },
  };
}

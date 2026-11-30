import { and, count, desc, eq, lt } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { alerts, CATEGORIES, events, notifications, NOTIFICATION_STATUSES, users, type Category } from '../../db/schema.js';
import { buildManualEvent, MANUAL_SOURCE, type ManualEventInput } from '../../services/sources/manual.js';

const notificationsQuery = z.object({
  status: z.enum(NOTIFICATION_STATUSES).optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Admin read views + manual trigger. Registered inside the Basic-auth /api/admin scope (D31). */
export const adminOverviewRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  /** Every user × category subscription (read-only: subscriptions are the user's to manage). */
  app.get('/alerts', async () => {
    const allUsers = db.select({ id: users.id, email: users.email, name: users.name }).from(users).orderBy(users.id).all();
    const rows = db.select().from(alerts).all();
    return allUsers.map((u) => ({
      ...u,
      categories: Object.fromEntries(
        CATEGORIES.map((c) => [c, rows.some((r) => r.userId === u.id && r.category === c && r.enabled)]),
      ) as Record<Category, boolean>,
    }));
  });

  /** Newest first, paged by id (`before`). Joins user and event so the admin sees who got what. */
  app.get('/notifications', async (req) => {
    const q = notificationsQuery.parse(req.query);
    const where = and(
      q.status ? eq(notifications.status, q.status) : undefined,
      q.before ? lt(notifications.id, q.before) : undefined,
    );
    const rows = db
      .select({
        id: notifications.id,
        sentAt: notifications.sentAt,
        status: notifications.status,
        channel: notifications.channel,
        error: notifications.error,
        previewUrl: notifications.previewUrl,
        userId: users.id,
        userEmail: users.email,
        userName: users.name,
        eventId: events.id,
        eventTitle: events.title,
        eventCategory: events.category,
        eventSource: events.source,
        eventSeverity: events.severity,
      })
      .from(notifications)
      .innerJoin(alerts, eq(notifications.alertId, alerts.id))
      .innerJoin(users, eq(alerts.userId, users.id))
      .innerJoin(events, eq(notifications.eventId, events.id))
      .where(where)
      .orderBy(desc(notifications.id))
      .limit(q.limit)
      .all();

    const totals = Object.fromEntries(NOTIFICATION_STATUSES.map((s) => [s, 0])) as Record<string, number>;
    for (const t of db.select({ status: notifications.status, n: count() }).from(notifications).groupBy(notifications.status).all()) {
      totals[t.status] = t.n;
    }

    return {
      items: rows.map((r) => ({
        id: r.id,
        sentAt: r.sentAt,
        status: r.status,
        channel: r.channel,
        error: r.error,
        previewUrl: r.previewUrl,
        user: { id: r.userId, email: r.userEmail, name: r.userName },
        event: { id: r.eventId, title: r.eventTitle, category: r.eventCategory, source: r.eventSource, severity: r.eventSeverity },
      })),
      totals,
      nextBefore: rows.length === q.limit ? rows[rows.length - 1]!.id : null,
    };
  });

  /**
   * Manual trigger. Stores the event and answers 202 immediately; sending happens in the background
   * (T9 review: a request must not wait N × SMTP timeout, or a retry would create a duplicate event).
   */
  app.post('/events/manual', async (req, reply) => {
    const event = buildManualEvent((req.body ?? {}) as ManualEventInput);
    const { toNotify } = app.pipeline.store(MANUAL_SOURCE, [event], { alwaysNotify: true });
    app.pipeline.notifyInBackground(toNotify);
    return reply.code(202).send({ eventId: toNotify[0]?.id ?? null, status: 'sending' });
  });
};

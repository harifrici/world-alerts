import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { alerts, CATEGORIES } from '../../db/schema.js';
import { CATEGORY_INFO, CATEGORY_LIST } from '../../domain/categories.js';

const categoryParams = z.object({ category: z.enum(CATEGORIES) });
const putBody = z.object({ enabled: z.boolean() }).strict();

/**
 * /api/me/alerts — category subscriptions (D6), always scoped to req.user.
 * Unsubscribing sets enabled=false and keeps the row: deleting it would cascade-delete that alert's
 * notification history (D23), which the admin Notifications view needs.
 */
export const meAlertRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/', async (req) => {
    const rows = db.select().from(alerts).where(eq(alerts.userId, req.user!.id)).all();
    return CATEGORY_LIST.map((c) => ({ ...c, enabled: rows.find((r) => r.category === c.category)?.enabled ?? false }));
  });

  app.put('/:category', async (req) => {
    const { category } = categoryParams.parse(req.params);
    const { enabled } = putBody.parse(req.body);
    const row = db
      .insert(alerts)
      .values({ userId: req.user!.id, category, enabled })
      .onConflictDoUpdate({ target: [alerts.userId, alerts.category], set: { enabled } })
      .returning()
      .get();
    return { category, ...CATEGORY_INFO[category], enabled: row.enabled };
  });
};

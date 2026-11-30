import { and, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { CHANNEL_TYPES, userChannels, type PublicUser } from '../../db/schema.js';
import { HttpError } from '../../lib/http.js';
import type { AnyChannel, ChannelRegistry } from '../../services/channels/index.js';
import type { NotifiableEvent } from '../../services/channels/types.js';

const typeParams = z.object({ type: z.enum(CHANNEL_TYPES) });
const putBody = z.object({ enabled: z.boolean(), config: z.unknown() }).strict();

const SAMPLE_EVENT = (): NotifiableEvent => ({
  source: 'test',
  category: 'news',
  title: 'Test notification from World Alerts',
  body: 'If you can read this, this channel is set up correctly.',
  url: null,
  severity: null,
  occurredAt: new Date(),
});

type Row = typeof userChannels.$inferSelect;

/** What the Services UI needs to render one channel card, entirely from the registry (D35). */
const view = (channel: AnyChannel, row: Row | undefined, user: PublicUser) => ({
  type: channel.type,
  label: channel.label,
  configFields: channel.configFields,
  enabled: row?.enabled ?? false,
  config: row ? row.config : channel.defaultConfig(user),
});

/** Re-throws a channel-config validation error with paths under `config.` so the UI can map them to fields. */
function parseConfig(channel: AnyChannel, raw: unknown) {
  const result = channel.configSchema.safeParse(raw);
  if (result.success) return result.data as Record<string, unknown>;
  throw new z.ZodError(result.error.issues.map((i) => ({ ...i, path: ['config', ...i.path] })));
}

/** /api/me/channels — always scoped to req.user; no user id is ever taken from the request. */
export const meChannelRoutes: FastifyPluginAsync<{ db: Db; channels: ChannelRegistry }> = async (app, { db, channels }) => {
  const requireChannel = (type: (typeof CHANNEL_TYPES)[number]) => {
    const channel = channels.getChannel(type);
    if (!channel) throw new HttpError(404, `Channel "${type}" is not available`);
    return channel;
  };
  const findRow = (userId: number, type: string) =>
    db
      .select()
      .from(userChannels)
      .where(and(eq(userChannels.userId, userId), eq(userChannels.type, type as Row['type'])))
      .get();

  app.get('/', async (req) => {
    const user = req.user!;
    const rows = db.select().from(userChannels).where(eq(userChannels.userId, user.id)).all();
    return channels.listChannels().map((ch) => view(ch, rows.find((r) => r.type === ch.type), user));
  });

  app.put('/:type', async (req) => {
    const user = req.user!;
    const { type } = typeParams.parse(req.params);
    const channel = requireChannel(type);
    const body = putBody.parse(req.body);
    const config = parseConfig(channel, body.config);
    const row = db
      .insert(userChannels)
      .values({ userId: user.id, type, config, enabled: body.enabled })
      .onConflictDoUpdate({ target: [userChannels.userId, userChannels.type], set: { config, enabled: body.enabled } })
      .returning()
      .get();
    return view(channel, row, user);
  });

  app.post('/:type/test', async (req) => {
    const user = req.user!;
    const { type } = typeParams.parse(req.params);
    const channel = requireChannel(type);
    const row = findRow(user.id, type);
    const config = parseConfig(channel, row ? row.config : channel.defaultConfig(user));
    try {
      return await channel.send(config, SAMPLE_EVENT());
    } catch (err) {
      req.log.warn({ err, type }, 'test notification failed');
      throw new HttpError(502, `Delivery failed: ${(err as Error).message}`);
    }
  });
};

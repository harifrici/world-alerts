import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adminAuthHook, registerAdminAuth, type AdminCredentials } from './auth/admin.js';
import { requireUser } from './auth/session.js';
import type { Db } from './db/client.js';
import { registerErrorHandler } from './lib/http.js';
import { adminOverviewRoutes } from './routes/admin/overview.js';
import { adminUserRoutes } from './routes/admin/users.js';
import { authRoutes } from './routes/auth.js';
import { meAlertRoutes } from './routes/me/alerts.js';
import { meChannelRoutes } from './routes/me/channels.js';
import { defaultChannels, type ChannelRegistry } from './services/channels/index.js';
import { createPipeline, type Pipeline } from './services/pipeline/index.js';

declare module 'fastify' {
  interface FastifyInstance {
    pipeline: Pipeline;
  }
}

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export type AppOptions = {
  db: Db;
  admin: AdminCredentials;
  sessionSecret: string;
  /** Notification channels; defaults to the real registry. Tests inject fakes. */
  channels?: ChannelRegistry;
  serveWeb?: boolean;
};

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  const serveWeb = Boolean(opts.serveWeb && existsSync(webDist));

  const channels = opts.channels ?? defaultChannels;
  // One pipeline per app, sharing the injected channel registry. Used by the admin trigger (T10) and the scheduler (T11).
  app.decorate('pipeline', createPipeline({ db: opts.db, channels, log: (msg, extra) => app.log.info(extra ?? {}, msg) }));

  registerErrorHandler(app);
  // Shutdown: let background sends finish before the DB closes (they write notification rows).
  app.addHook('onClose', async () => {
    await app.pipeline.drain();
    opts.db.$client.close();
  });

  app.register(fastifyCookie, { secret: opts.sessionSecret });
  registerAdminAuth(app, { credentials: opts.admin, guardPages: serveWeb });

  app.get('/api/health', async () => ({ ok: true }));
  app.register(authRoutes, { prefix: '/api/auth', db: opts.db });

  // Signed-in user's API. Like /api/admin, guarded by route scope, never by URL matching.
  app.register(
    async (me) => {
      me.addHook('onRequest', requireUser(opts.db));
      me.get('/', async (req) => req.user);
      me.register(meChannelRoutes, { prefix: '/channels', db: opts.db, channels });
      me.register(meAlertRoutes, { prefix: '/alerts', db: opts.db });
    },
    { prefix: '/api/me' },
  );

  // Every admin API route lives in this encapsulated scope, so its auth hook covers whatever route the
  // router matches here, including percent-encoded spellings like /api/%61dmin/users.
  app.register(
    async (admin) => {
      admin.addHook('onRequest', adminAuthHook(admin));
      // Top-level navigation here makes the browser show its Basic-auth prompt (fetch() 401s often don't),
      // then lands the admin on the admin UI with credentials cached for later API calls.
      admin.get('/session', async (_req, reply) => reply.redirect('/admin/users'));
      admin.register(adminUserRoutes, { prefix: '/users', db: opts.db });
      admin.register(adminOverviewRoutes, { db: opts.db });
    },
    { prefix: '/api/admin' },
  );

  if (serveWeb) {
    app.register(fastifyStatic, { root: webDist });
    // SPA fallback: unknown non-API GETs get index.html so client-side routes work.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  return app;
}

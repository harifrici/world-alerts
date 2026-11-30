import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adminAuthHook, registerAdminAuth, type AdminCredentials } from './auth/admin.js';
import type { Db } from './db/client.js';
import { registerErrorHandler } from './lib/http.js';
import { adminUserRoutes } from './routes/admin/users.js';

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export type AppOptions = {
  db: Db;
  admin: AdminCredentials;
  serveWeb?: boolean;
};

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });
  const serveWeb = Boolean(opts.serveWeb && existsSync(webDist));

  registerErrorHandler(app);
  app.addHook('onClose', async () => opts.db.$client.close());

  registerAdminAuth(app, { credentials: opts.admin, guardPages: serveWeb });

  app.get('/api/health', async () => ({ ok: true }));

  // Every admin API route lives in this encapsulated scope, so its auth hook covers whatever route the
  // router matches here, including percent-encoded spellings like /api/%61dmin/users.
  app.register(
    async (admin) => {
      admin.addHook('onRequest', adminAuthHook(admin));
      // Top-level navigation here makes the browser show its Basic-auth prompt (fetch() 401s often don't),
      // then lands the admin on the admin UI with credentials cached for later API calls.
      admin.get('/session', async (_req, reply) => reply.redirect('/admin/users'));
      admin.register(adminUserRoutes, { prefix: '/users', db: opts.db });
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

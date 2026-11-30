import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function buildApp(opts: { serveWeb?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: process.env.NODE_ENV !== 'test' });

  app.get('/api/health', async () => ({ ok: true }));

  if (opts.serveWeb && existsSync(webDist)) {
    app.register(fastifyStatic, { root: webDist });
    // SPA fallback: unknown non-API GETs get index.html so client-side routes work.
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'Not found' });
    });
  }

  return app;
}

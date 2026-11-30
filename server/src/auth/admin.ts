import fastifyBasicAuth from '@fastify/basic-auth';
import type { FastifyInstance, onRequestHookHandler } from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';

export type AdminCredentials = { user: string; pass: string };

// Hash first so both buffers have equal length; timingSafeEqual throws on length mismatch.
const sha256 = (s: string) => createHash('sha256').update(s).digest();
const safeEqual = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

const decodePath = (url: string) => {
  const path = url.split('?')[0] ?? '';
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // malformed escapes: match on the raw path
  }
};

/**
 * True for SPA admin pages (/admin, /admin/*). Matches the *decoded* path: the router decodes
 * percent-escapes, so "/%61dmin" must be treated as "/admin". API routes are not matched by URL at all;
 * they are guarded by route scope (see adminAuthHook).
 */
export const isAdminPage = (url: string) => {
  const path = decodePath(url);
  return path === '/admin' || path.startsWith('/admin/');
};

/**
 * HTTP Basic auth for the admin area (D12). The 401 carries WWW-Authenticate, so browsers show
 * their native credentials prompt. There is no logout: a Basic-auth limitation.
 */
export function registerAdminAuth(app: FastifyInstance, opts: { credentials: AdminCredentials; guardPages: boolean }) {
  // @fastify/basic-auth is fastify-plugin wrapped, so `app.basicAuth` is decorated on the root instance.
  app.register(fastifyBasicAuth, {
    authenticate: { realm: 'admin' },
    async validate(username, password) {
      // Evaluate both comparisons (no short-circuit) so timing doesn't reveal which one failed.
      const okUser = safeEqual(username, opts.credentials.user);
      const okPass = safeEqual(password, opts.credentials.pass);
      if (!(okUser && okPass)) return new Error('Invalid admin credentials');
    },
  });

  if (opts.guardPages) {
    app.addHook('onRequest', (req, reply, done) => {
      if (!isAdminPage(req.url)) return done();
      adminAuthHook(app).call(app, req, reply, done);
    });
  }
}

/**
 * onRequest hook for the encapsulated /api/admin scope. Because it is attached to the scope, it runs for
 * every route the router matches inside it, however the URL was spelled. Never guard API routes by URL string.
 */
export const adminAuthHook = (app: FastifyInstance) => app.basicAuth as onRequestHookHandler;

import { buildApp } from './app.js';
import { openDb, runMigrations } from './db/client.js';
import { startScheduler, type Scheduler } from './services/scheduler.js';
import { createCoinGeckoSource } from './services/sources/coingecko/index.js';
import { createGdacsSource } from './services/sources/gdacs/index.js';
import { BBC_NEWS_FEED_URL, createRssSource } from './services/sources/rss/index.js';
import { createUsgsSource } from './services/sources/usgs/index.js';

// API_PORT (not PORT): dev tooling often sets PORT for the web server, which would make both bind the same port.
const port = Number(process.env.API_PORT ?? 3000);

const admin = { user: process.env.ADMIN_USER ?? 'admin', pass: process.env.ADMIN_PASS ?? 'admin' };
const DEV_SESSION_SECRET = 'dev-only-session-secret-change-me';
// `||`, not `??`: an empty SESSION_SECRET= line in .env must not silently sign cookies with an empty key.
const sessionSecret = process.env.SESSION_SECRET || DEV_SESSION_SECRET;
if (sessionSecret.length < 32) {
  console.error('SESSION_SECRET must be at least 32 characters.');
  process.exit(1);
}

const db = openDb();
runMigrations(db);

const app = buildApp({ db, admin, sessionSecret, serveWeb: process.env.NODE_ENV === 'production' });

if (admin.user === 'admin' && admin.pass === 'admin') {
  app.log.warn('Admin is using the default admin/admin credentials. Set ADMIN_USER / ADMIN_PASS to change them.');
}
if (sessionSecret === DEV_SESSION_SECRET) {
  app.log.warn('Using the built-in dev SESSION_SECRET. Set SESSION_SECRET to a long random string outside local dev.');
}

const envNumber = (name: string, fallback: number) => {
  const raw = process.env[name];
  const n = raw === undefined || raw === '' ? fallback : Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
  return n;
};

let scheduler: Scheduler | null = null;
// Set by the signal handler. listen() may resolve after a SIGTERM arrived during startup; never start polling then,
// or the first poll would write to an already-closed DB (T11 review).
let shuttingDown = false;

// Shutdown order: stop polling (and wait for running polls) → app.close() drains background sends → DB closes.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    shuttingDown = true;
    void (async () => {
      await scheduler?.stop();
      await app.close();
      process.exit(0);
    })();
  });
}

app
  .listen({ port, host: '127.0.0.1' })
  .then(() => {
    if (shuttingDown) return;
    if (process.env.POLLING === 'off') {
      app.log.info('POLLING=off: source polling disabled');
      return;
    }
    const log = (msg: string, extra?: object) => app.log.info(extra ?? {}, msg);
    scheduler = startScheduler({
      pipeline: app.pipeline,
      log,
      sources: [
        createUsgsSource({
          minMagnitude: envNumber('USGS_MIN_MAGNITUDE', 5.0),
          intervalMs: envNumber('USGS_POLL_MS', 5 * 60_000),
          log,
        }),
        createRssSource({
          name: 'bbc-news',
          feedUrl: process.env.RSS_FEED_URL || BBC_NEWS_FEED_URL,
          maxItems: envNumber('RSS_MAX_ITEMS', 5),
          intervalMs: envNumber('RSS_POLL_MS', 10 * 60_000),
          log,
        }),
        createGdacsSource({ intervalMs: envNumber('GDACS_POLL_MS', 15 * 60_000), log }),
        createCoinGeckoSource({
          minChangePct: envNumber('COINGECKO_MIN_CHANGE_PCT', 5),
          topN: envNumber('COINGECKO_TOP_N', 10),
          intervalMs: envNumber('COINGECKO_POLL_MS', 10 * 60_000),
          log,
        }),
      ],
    });
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });

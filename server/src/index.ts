import { buildApp } from './app.js';
import { openDb, runMigrations } from './db/client.js';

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

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}

app.listen({ port, host: '127.0.0.1' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});

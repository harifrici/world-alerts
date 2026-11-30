import { buildApp } from './app.js';
import { openDb, runMigrations } from './db/client.js';

// API_PORT (not PORT): dev tooling often sets PORT for the web server, which would make both bind the same port.
const port = Number(process.env.API_PORT ?? 3000);

const admin = { user: process.env.ADMIN_USER ?? 'admin', pass: process.env.ADMIN_PASS ?? 'admin' };

const db = openDb();
runMigrations(db);

const app = buildApp({ db, admin, serveWeb: process.env.NODE_ENV === 'production' });

if (admin.user === 'admin' && admin.pass === 'admin') {
  app.log.warn('Admin is using the default admin/admin credentials. Set ADMIN_USER / ADMIN_PASS to change them.');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}

app.listen({ port, host: '127.0.0.1' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});

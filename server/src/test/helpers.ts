import { buildApp } from '../app.js';
import { openDb, runMigrations } from '../db/client.js';

export const ADMIN = { user: 'admin', pass: 's3cret-test' };
export const adminAuthHeader = (user = ADMIN.user, pass = ADMIN.pass) =>
  `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;

/** Fresh app over an in-memory, migrated DB. */
export function makeTestApp(opts: { serveWeb?: boolean } = {}) {
  const db = openDb(':memory:');
  runMigrations(db);
  const app = buildApp({ db, admin: ADMIN, sessionSecret: 'test-session-secret', serveWeb: opts.serveWeb });
  return { app, db };
}

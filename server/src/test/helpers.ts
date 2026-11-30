import { buildApp } from '../app.js';
import { openDb, runMigrations } from '../db/client.js';
import { createChannelRegistry, type ChannelRegistry } from '../services/channels/index.js';

export const ADMIN = { user: 'admin', pass: 's3cret-test' };
export const adminAuthHeader = (user = ADMIN.user, pass = ADMIN.pass) =>
  `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;

/** Fresh app over an in-memory, migrated DB. */
export function makeTestApp(opts: { serveWeb?: boolean; channels?: ChannelRegistry } = {}) {
  const db = openDb(':memory:');
  runMigrations(db);
  const app = buildApp({
    db,
    admin: ADMIN,
    sessionSecret: 'test-session-secret',
    serveWeb: opts.serveWeb,
    // Empty by default: a test that forgets to inject fakes can never reach a real channel (network).
    channels: opts.channels ?? createChannelRegistry([]),
  });
  return { app, db };
}

/** Inserts a user (cheap bcrypt) and returns it with a signed-in session cookie value. */
export async function signIn(app: Awaited<ReturnType<typeof makeTestApp>>['app'], db: Awaited<ReturnType<typeof makeTestApp>>['db'], email: string) {
  const { users } = await import('../db/schema.js');
  const bcrypt = (await import('bcryptjs')).default;
  const user = db.insert(users).values({ email, name: email.split('@')[0]!, passwordHash: bcrypt.hashSync('password123', 4) }).returning().get();
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'password123' } });
  const sid = res.cookies.find((c) => c.name === 'sid')!.value;
  return { user, cookies: { sid } };
}

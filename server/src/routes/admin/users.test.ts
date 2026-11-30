import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Db } from '../../db/client.js';
import { alerts, userChannels, users } from '../../db/schema.js';
import { adminAuthHeader, makeTestApp } from '../../test/helpers.js';

let app: FastifyInstance;
let db: Db;

beforeEach(() => {
  ({ app, db } = makeTestApp());
});
afterEach(async () => {
  await app.close();
});

const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: unknown, auth = adminAuthHeader()) =>
  app.inject({ method, url, payload: payload as object, headers: auth ? { authorization: auth } : {} });

const create = (body: Record<string, unknown> = {}) =>
  call('POST', '/api/admin/users', { email: 'alice@example.com', name: 'Alice', password: 'password123', ...body });

describe('admin auth', () => {
  it('401 with WWW-Authenticate when no credentials', async () => {
    const res = await call('GET', '/api/admin/users', undefined, '');
    expect(res.statusCode).toBe(401);
    expect(res.headers['www-authenticate']).toMatch(/^Basic realm="admin"/);
  });

  it('401 with wrong password', async () => {
    const res = await call('GET', '/api/admin/users', undefined, adminAuthHeader('admin', 'nope'));
    expect(res.statusCode).toBe(401);
  });

  it('401 with wrong username', async () => {
    const res = await call('GET', '/api/admin/users', undefined, adminAuthHeader('root', 's3cret-test'));
    expect(res.statusCode).toBe(401);
  });

  it('/api/admin/session redirects to the admin UI once authenticated', async () => {
    expect((await call('GET', '/api/admin/session', undefined, '')).statusCode).toBe(401);
    const res = await call('GET', '/api/admin/session');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/admin/users');
  });

  // Regression: the guard used to match the raw URL, so percent-encoded paths that the router decodes
  // (e.g. /api/%61dmin/users) reached admin routes with no credentials.
  it.each([
    ['GET', '/api/%61dmin/users'],
    ['GET', '/api/admin/%75sers'],
    ['GET', '/%61pi/admin/users'],
    ['GET', '/api/%61dmin/session'],
    ['POST', '/api/%61dmin/users'],
    ['PATCH', '/api/%61dmin/users/1'],
    ['DELETE', '/api/%61dmin/users/1'],
  ] as const)('%s %s without credentials is 401, never reaches the route', async (method, url) => {
    const before = db.select().from(users).all().length;
    const res = await call(method, url, method === 'GET' || method === 'DELETE' ? undefined : { name: 'x' }, '');
    expect(res.statusCode).toBe(401);
    expect(db.select().from(users).all()).toHaveLength(before);
  });

  it('does not guard /admin pages when the SPA is not served (dev)', async () => {
    const res = await call('GET', '/admin', undefined, '');
    expect(res.statusCode).toBe(404); // no SPA in tests; the point is it is not 401
  });
});

describe('admin users CRUD', () => {
  it('creates, lists, updates and deletes a user', async () => {
    const created = await create();
    expect(created.statusCode).toBe(201);
    const user = created.json();
    expect(user).toMatchObject({ email: 'alice@example.com', name: 'Alice' });

    const list = await call('GET', '/api/admin/users');
    expect(list.json()).toHaveLength(1);

    const updated = await call('PATCH', `/api/admin/users/${user.id}`, { name: 'Alice B' });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().name).toBe('Alice B');

    const del = await call('DELETE', `/api/admin/users/${user.id}`);
    expect(del.statusCode).toBe(204);
    expect((await call('GET', '/api/admin/users')).json()).toHaveLength(0);
  });

  it('never returns the password hash', async () => {
    const created = await create();
    const list = await call('GET', '/api/admin/users');
    const patched = await call('PATCH', `/api/admin/users/${created.json().id}`, { password: 'newpassword1' });
    for (const body of [created.body, list.body, patched.body]) {
      expect(body).not.toMatch(/password|\$2[aby]\$/i);
    }
  });

  it('stores a bcrypt hash of the password and normalizes email', async () => {
    await create({ email: '  Alice@Example.COM ' });
    const row = db.select().from(users).get();
    expect(row?.email).toBe('alice@example.com');
    expect(await bcrypt.compare('password123', row!.passwordHash)).toBe(true);
  });

  it('409 on an email that differs only by case', async () => {
    await create();
    const res = await create({ email: 'ALICE@example.com' });
    expect(res.statusCode).toBe(409);
  });

  it('409 when updating to another user\'s email', async () => {
    await create();
    const bob = (await create({ email: 'bob@example.com', name: 'Bob' })).json();
    const res = await call('PATCH', `/api/admin/users/${bob.id}`, { email: 'Alice@example.com' });
    expect(res.statusCode).toBe(409);
  });

  it('400 with field issues on invalid input', async () => {
    const res = await call('POST', '/api/admin/users', { email: 'not-an-email', name: '', password: 'short' });
    expect(res.statusCode).toBe(400);
    const paths = res.json().issues.map((i: { path: string }) => i.path).sort();
    expect(paths).toEqual(['email', 'name', 'password']);
  });

  it('PATCH with empty password keeps the current password', async () => {
    const { id } = (await create()).json();
    await call('PATCH', `/api/admin/users/${id}`, { password: '' });
    const row = db.select().from(users).where(eq(users.id, id)).get();
    expect(await bcrypt.compare('password123', row!.passwordHash)).toBe(true);
  });

  it('PATCH with a new password replaces it', async () => {
    const { id } = (await create()).json();
    await call('PATCH', `/api/admin/users/${id}`, { password: 'brandnew99' });
    const row = db.select().from(users).where(eq(users.id, id)).get();
    expect(await bcrypt.compare('brandnew99', row!.passwordHash)).toBe(true);
  });

  it('PATCH rejects unknown fields', async () => {
    const { id } = (await create()).json();
    const res = await call('PATCH', `/api/admin/users/${id}`, { passwordHash: 'x' });
    expect(res.statusCode).toBe(400);
  });

  it('404 for missing users on PATCH and DELETE; 400 for a bad id', async () => {
    expect((await call('PATCH', '/api/admin/users/999', { name: 'X' })).statusCode).toBe(404);
    expect((await call('PATCH', '/api/admin/users/999', {})).statusCode).toBe(404);
    expect((await call('DELETE', '/api/admin/users/999')).statusCode).toBe(404);
    expect((await call('DELETE', '/api/admin/users/abc')).statusCode).toBe(400);
  });

  it('DELETE cascades to the user\'s channels and alerts', async () => {
    const { id } = (await create()).json();
    db.insert(userChannels).values({ userId: id, type: 'email', config: { to: 'alice@example.com' } }).run();
    db.insert(alerts).values({ userId: id, category: 'news' }).run();
    await call('DELETE', `/api/admin/users/${id}`);
    expect(db.select().from(userChannels).all()).toHaveLength(0);
    expect(db.select().from(alerts).all()).toHaveLength(0);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE, SESSION_TTL_MS } from '../auth/session.js';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { makeTestApp } from '../test/helpers.js';

let app: FastifyInstance;
let db: Db;
let aliceId: number;

beforeEach(() => {
  ({ app, db } = makeTestApp());
  aliceId = db
    .insert(users)
    .values({ email: 'alice@example.com', name: 'Alice', passwordHash: bcrypt.hashSync('password123', 4) })
    .returning()
    .get().id;
});
afterEach(async () => {
  vi.useRealTimers();
  await app.close();
});

const login = (email = 'alice@example.com', password = 'password123') =>
  app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });

const sessionCookie = (res: Awaited<ReturnType<typeof login>>) => res.cookies.find((c) => c.name === SESSION_COOKIE);

const me = (sid?: string) =>
  app.inject({ method: 'GET', url: '/api/me', cookies: sid === undefined ? {} : { [SESSION_COOKIE]: sid } });

describe('POST /api/auth/login', () => {
  it('signs in and sets a hardened session cookie', async () => {
    const res = await login();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: aliceId, email: 'alice@example.com', name: 'Alice' });
    expect(res.body).not.toMatch(/password|\$2[aby]\$/i);
    const c = sessionCookie(res);
    expect(c).toBeDefined();
    expect(c).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: SESSION_TTL_MS / 1000 });
    expect(c!.value).toMatch(new RegExp(`^${aliceId}\\.\\d+\\..+`)); // "<id>.<issuedAt>.<signature>"
  });

  it('accepts the email in any case and with surrounding whitespace', async () => {
    expect((await login('  ALICE@Example.com ')).statusCode).toBe(200);
  });

  it('wrong password and unknown email get the same generic 401 and no cookie', async () => {
    const wrong = await login('alice@example.com', 'nope-nope');
    const unknown = await login('nobody@example.com', 'password123');
    for (const res of [wrong, unknown]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: 'Invalid email or password' });
      expect(sessionCookie(res)).toBeUndefined();
    }
  });

  it('runs bcrypt for unknown emails too (no user-enumeration shortcut)', async () => {
    const spy = vi.spyOn(bcrypt, 'compare');
    await login('nobody@example.com', 'password123');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('400 on a malformed body', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email: 'a@b.c' } });
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /api/me', () => {
  it('returns the signed-in user', async () => {
    const sid = sessionCookie(await login())!.value;
    const res = await me(sid);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: aliceId, email: 'alice@example.com' });
    expect(res.body).not.toMatch(/password/i);
  });

  it('401 without a cookie', async () => {
    expect((await me()).statusCode).toBe(401);
  });

  it('401 for a tampered cookie (user id swapped, signature kept)', async () => {
    const bob = db.insert(users).values({ email: 'bob@example.com', name: 'Bob', passwordHash: 'x' }).returning().get();
    const sid = sessionCookie(await login())!.value;
    const forged = sid.replace(/^\d+\./, `${bob.id}.`);
    expect(forged).not.toBe(sid);
    expect((await me(forged)).statusCode).toBe(401);
  });

  it('401 for an unsigned cookie value', async () => {
    expect((await me(`${aliceId}.${Date.now()}`)).statusCode).toBe(401);
  });

  it('401 once the session is older than the TTL', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T00:00:00Z'));
    const sid = sessionCookie(await login())!.value;
    vi.setSystemTime(new Date(Date.parse('2026-11-01T00:00:00Z') + SESSION_TTL_MS - 1000));
    expect((await me(sid)).statusCode).toBe(200);
    vi.setSystemTime(new Date(Date.parse('2026-11-01T00:00:00Z') + SESSION_TTL_MS + 1000));
    expect((await me(sid)).statusCode).toBe(401);
  });

  it('tolerates small clock skew but rejects a cookie issued in the future', async () => {
    const t0 = Date.parse('2026-11-01T00:00:00Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(t0));
    const sid = sessionCookie(await login())!.value;
    vi.setSystemTime(new Date(t0 - 30_000)); // server clock 30s behind the issuer: within skew
    expect((await me(sid)).statusCode).toBe(200);
    vi.setSystemTime(new Date(t0 - 5 * 60_000)); // 5 min behind: issuedAt is in the future
    expect((await me(sid)).statusCode).toBe(401);
  });

  it('401 for a validly signed cookie with a malformed value', async () => {
    await app.ready(); // signCookie is a plugin decorator; plugins load lazily on first inject
    const signed = (value: string) => app.signCookie(value);
    // `${aliceId}.${now}.junk` is the case only the anchored regex rejects: valid id, fresh timestamp, trailing data.
    const now = Date.now();
    for (const value of ['abc', `${aliceId}`, `${aliceId}.x`, `${aliceId}.${now}.junk`, `${aliceId}.${now}x`, `-1.${now}`, '']) {
      expect((await me(signed(value))).statusCode).toBe(401);
    }
  });

  it('401 after the user is deleted', async () => {
    const sid = sessionCookie(await login())!.value;
    db.delete(users).where(eq(users.id, aliceId)).run();
    expect((await me(sid)).statusCode).toBe(401);
  });

  it.each(['/api/%6De', '/%61pi/me', '/api/me/'])('%s without a cookie is 401 (no encoded-path bypass)', async (url) => {
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
  });
});

describe('POST /api/auth/logout', () => {
  it('clears the cookie', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout' });
    expect(res.statusCode).toBe(204);
    const c = sessionCookie(res);
    expect(c?.value).toBe('');
    expect(c?.expires?.getTime()).toBeLessThan(Date.now());
  });
});

describe('POST /api/auth/register (T17)', () => {
  const register = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/auth/register', payload });
  const valid = { email: '  Jane.Doe@Example.COM ', password: 'longenough1', confirmPassword: 'longenough1' };
  const issues = (res: Awaited<ReturnType<typeof register>>) => res.json().issues as { path: string; message: string }[];

  it('creates the user (normalized email, name from the local part) and signs them in', async () => {
    const res = await register(valid);
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({ email: 'jane.doe@example.com', name: 'jane.doe' });
    expect(res.body).not.toMatch(/password|\$2[aby]\$/i);

    const sid = sessionCookie(res);
    expect(sid).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect((await me(sid!.value)).json()).toMatchObject({ id: body.id, email: 'jane.doe@example.com' });

    const row = db.select().from(users).where(eq(users.id, body.id)).get()!;
    expect(await bcrypt.compare('longenough1', row.passwordHash)).toBe(true);
    expect((await login('JANE.DOE@example.com', 'longenough1')).statusCode).toBe(200);
  });

  it("400 on the confirm field when the passwords don't match; nothing is stored", async () => {
    const res = await register({ ...valid, confirmPassword: 'longenough2' });
    expect(res.statusCode).toBe(400);
    expect(issues(res)).toEqual([{ path: 'confirmPassword', message: "Passwords don't match" }]);
    expect(db.select().from(users).all()).toHaveLength(1);
    expect(sessionCookie(res)).toBeUndefined();
  });

  it('400 with field issues for a bad email and a short password', async () => {
    const res = await register({ email: 'nope', password: 'short', confirmPassword: 'short' });
    expect(res.statusCode).toBe(400);
    expect(issues(res)).toEqual([
      { path: 'email', message: 'Enter a valid email address' },
      { path: 'password', message: 'Password must be at least 8 characters' },
    ]);
  });

  it('409 for an existing email, whatever the capitalisation; the existing account is untouched', async () => {
    const before = db.select().from(users).where(eq(users.id, aliceId)).get();
    const res = await register({ ...valid, email: 'ALICE@example.com' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('An account with this email already exists. Sign in instead.');
    expect(sessionCookie(res)).toBeUndefined();
    expect(db.select().from(users).where(eq(users.id, aliceId)).get()).toEqual(before);
  });

  it('rejects extra fields (no setting a name or id through registration) and a missing confirmation', async () => {
    expect((await register({ ...valid, name: 'Admin' })).statusCode).toBe(400);
    expect((await register({ ...valid, id: 1 })).statusCode).toBe(400);
    const { confirmPassword: _, ...noConfirm } = valid;
    expect((await register(noConfirm)).statusCode).toBe(400);
    expect(db.select().from(users).all()).toHaveLength(1);
  });
});

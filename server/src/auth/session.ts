import { eq } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest, onRequestHookHandler } from 'fastify';
import type { Db } from '../db/client.js';
import { publicUserColumns, users, type PublicUser } from '../db/schema.js';
import { HttpError } from '../lib/http.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: PublicUser;
  }
}

/**
 * Stateless session (D32): a signed cookie "<userId>.<issuedAtMs>" (HMAC via @fastify/cookie).
 * No server-side revocation; deleting the user ends their session because every request re-loads the user.
 */
export const SESSION_COOKIE = 'sid';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60_000;

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const, // blocks the cookie on cross-site POSTs: CSRF protection for the user API
  path: '/',
  // Not `secure`: the MVP is served over plain http on localhost.
};

export function setSession(reply: FastifyReply, userId: number, now = Date.now()) {
  reply.setCookie(SESSION_COOKIE, `${userId}.${now}`, {
    ...cookieOptions,
    signed: true,
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export function clearSession(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, cookieOptions);
}

/** User id from a valid, unexpired session cookie; null otherwise. */
export function readSessionUserId(req: FastifyRequest, now = Date.now()): number | null {
  const raw = req.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const unsigned = req.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;
  const match = /^(\d+)\.(\d+)$/.exec(unsigned.value);
  if (!match) return null;
  const issuedAt = Number(match[2]);
  if (now - issuedAt > SESSION_TTL_MS || issuedAt > now + CLOCK_SKEW_MS) return null;
  return Number(match[1]);
}

/** onRequest hook for the encapsulated /api/me scope: loads req.user or responds 401. */
export const requireUser =
  (db: Db): onRequestHookHandler =>
  async (req) => {
    const userId = readSessionUserId(req);
    const user = userId === null ? undefined : db.select(publicUserColumns).from(users).where(eq(users.id, userId)).get();
    if (!user) throw new HttpError(401, 'Not signed in');
    req.user = user;
  };

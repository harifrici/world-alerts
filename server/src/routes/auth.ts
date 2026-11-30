import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { clearSession, setSession } from '../auth/session.js';
import type { Db } from '../db/client.js';
import { normalizeEmail, publicUserColumns, users } from '../db/schema.js';
import { emailField, passwordField } from '../domain/credentials.js';
import { HttpError, isUniqueViolation } from '../lib/http.js';

// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-not-a-real-password', 10);

// Deliberately loose: format errors would hint at which part was wrong. Any failure is one generic 401.
const loginBody = z.object({ email: z.string().min(1), password: z.string().min(1) });

// Self-registration (T17): email + password twice. Unlike login, field errors are fine here (nothing to hide).
const registerBody = z
  .object({ email: emailField, password: passwordField, confirmPassword: z.string() })
  .strict()
  .refine((b) => b.password === b.confirmPassword, { path: ['confirmPassword'], message: "Passwords don't match" });

/** Display name for a self-registered user (D60): the email's local part. The admin can rename them. */
const nameFromEmail = (email: string) => email.slice(0, email.lastIndexOf('@')).slice(0, 100) || email;

export const authRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.post('/login', async (req, reply) => {
    const { email, password } = loginBody.parse(req.body);
    const row = db.select().from(users).where(eq(users.email, normalizeEmail(email))).get();
    const ok = await bcrypt.compare(password, row?.passwordHash ?? DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, 'Invalid email or password');
    setSession(reply, row.id);
    return { id: row.id, email: row.email, name: row.name, createdAt: row.createdAt };
  });

  app.post('/register', async (req, reply) => {
    const { email, password } = registerBody.parse(req.body);
    const passwordHash = await bcrypt.hash(password, 10);
    let created;
    try {
      created = db.insert(users).values({ email, name: nameFromEmail(email), passwordHash }).returning(publicUserColumns).get();
    } catch (e) {
      // D60: say so plainly (it reveals the address has an account; accepted for the MVP).
      if (isUniqueViolation(e)) throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
      throw e;
    }
    setSession(reply, created.id); // signed in straight away, same cookie as login
    return reply.code(201).send(created);
  });

  app.post('/logout', async (_req, reply) => {
    clearSession(reply);
    return reply.code(204).send();
  });
};

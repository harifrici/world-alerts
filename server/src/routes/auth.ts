import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { clearSession, setSession } from '../auth/session.js';
import type { Db } from '../db/client.js';
import { normalizeEmail, users } from '../db/schema.js';
import { HttpError } from '../lib/http.js';

// Compared against when the email is unknown, so response time doesn't reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('timing-equalizer-not-a-real-password', 10);

// Deliberately loose: format errors would hint at which part was wrong. Any failure is one generic 401.
const loginBody = z.object({ email: z.string().min(1), password: z.string().min(1) });

export const authRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.post('/login', async (req, reply) => {
    const { email, password } = loginBody.parse(req.body);
    const row = db.select().from(users).where(eq(users.email, normalizeEmail(email))).get();
    const ok = await bcrypt.compare(password, row?.passwordHash ?? DUMMY_HASH);
    if (!row || !ok) throw new HttpError(401, 'Invalid email or password');
    setSession(reply, row.id);
    return { id: row.id, email: row.email, name: row.name, createdAt: row.createdAt };
  });

  app.post('/logout', async (_req, reply) => {
    clearSession(reply);
    return reply.code(204).send();
  });
};

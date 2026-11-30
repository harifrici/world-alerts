import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { normalizeEmail, users } from '../../db/schema.js';
import { HttpError, isUniqueViolation } from '../../lib/http.js';

const email = z.string().trim().pipe(z.email()).transform(normalizeEmail);
const name = z.string().trim().min(1, 'Name is required');
const password = z.string().min(8, 'Password must be at least 8 characters');

const createBody = z.object({ email, name, password });
const updateBody = z
  .object({ email: email.optional(), name: name.optional(), password: z.union([z.literal(''), password]).optional() })
  .strict();
const idParams = z.object({ id: z.coerce.number().int().positive() });

// Explicit column list: password_hash must never leave the server.
const publicColumns = { id: users.id, email: users.email, name: users.name, createdAt: users.createdAt };

const hash = (pw: string) => bcrypt.hash(pw, 10);

export const adminUserRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/', async () => db.select(publicColumns).from(users).orderBy(users.id).all());

  app.post('/', async (req, reply) => {
    const body = createBody.parse(req.body);
    try {
      const created = db
        .insert(users)
        .values({ email: body.email, name: body.name, passwordHash: await hash(body.password) })
        .returning(publicColumns)
        .get();
      return reply.code(201).send(created);
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'A user with this email already exists');
      throw e;
    }
  });

  app.patch('/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = updateBody.parse(req.body);
    const patch: Partial<typeof users.$inferInsert> = {};
    if (body.email !== undefined) patch.email = body.email;
    if (body.name !== undefined) patch.name = body.name;
    if (body.password) patch.passwordHash = await hash(body.password); // '' = keep current password
    if (Object.keys(patch).length === 0) {
      const current = db.select(publicColumns).from(users).where(eq(users.id, id)).get();
      if (!current) throw new HttpError(404, 'User not found');
      return current;
    }
    try {
      const updated = db.update(users).set(patch).where(eq(users.id, id)).returning(publicColumns).get();
      if (!updated) throw new HttpError(404, 'User not found');
      return updated;
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'A user with this email already exists');
      throw e;
    }
  });

  app.delete('/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const deleted = db.delete(users).where(eq(users.id, id)).returning({ id: users.id }).get();
    if (!deleted) throw new HttpError(404, 'User not found');
    return reply.code(204).send();
  });
};

import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** better-sqlite3 UNIQUE violations, also when wrapped by Drizzle (code on .cause). */
export const isUniqueViolation = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || err?.cause?.code === 'SQLITE_CONSTRAINT_UNIQUE';
};

/** JSON error shape for the whole API: { error, issues? }. Never leaks internals on 5xx. */
export function registerErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'Invalid input',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    // Our own HttpErrors carry intentional, client-safe messages at any status (e.g. 502 "Delivery failed: …").
    if (err instanceof HttpError) {
      if (err.statusCode >= 500) req.log.warn({ err }, err.message);
      return reply.code(err.statusCode).send({ error: err.message });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: (err as Error).message });
    }
    req.log.error(err);
    return reply.code(500).send({ error: 'Internal server error' });
  });
}

import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { HttpError, registerErrorHandler } from './http.js';

const appThrowing = (err: unknown) => {
  const app = Fastify();
  registerErrorHandler(app);
  app.get('/', async () => {
    throw err;
  });
  return app;
};

describe('error handler', () => {
  it('passes HttpError status and message through, including 5xx', async () => {
    const res = await appThrowing(new HttpError(502, 'Delivery failed: x')).inject('/');
    expect(res.statusCode).toBe(502);
    expect(res.json()).toEqual({ error: 'Delivery failed: x' });
  });

  it('hides unexpected errors behind a generic 500', async () => {
    const res = await appThrowing(new Error('db password is hunter2')).inject('/');
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: 'Internal server error' });
  });

  it('hides a non-HttpError that carries a 5xx statusCode', async () => {
    const res = await appThrowing(Object.assign(new Error('upstream secret detail'), { statusCode: 503 })).inject('/');
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret');
  });
});

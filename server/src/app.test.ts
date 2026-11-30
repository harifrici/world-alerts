import { describe, it, expect } from 'vitest';
import { isAdminPage } from './auth/admin.js';
import { makeTestApp } from './test/helpers.js';

describe('GET /api/health', () => {
  it('returns ok without auth', async () => {
    const { app } = makeTestApp();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    await app.close();
  });
});

describe('isAdminPage', () => {
  it.each([
    ['/admin', true],
    ['/admin/users', true],
    ['/admin/users?x=1', true],
    ['/%61dmin/users', true], // router decodes percent-escapes, so the guard must too
    ['/%2561dmin', false], // double-encoded: decodes once to "/%61dmin", which the router treats as a literal path
    ['/administrator', false],
    ['/assets/index.js', false],
    ['/api/admin/users', false], // API is guarded by route scope, not by URL
    ['/%E0%A4%A', false], // malformed escape must not throw
  ])('%s -> %s', (url, expected) => {
    expect(isAdminPage(url)).toBe(expected);
  });
});

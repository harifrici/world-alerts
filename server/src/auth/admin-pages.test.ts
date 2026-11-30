import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { adminAuthHeader, makeTestApp } from '../test/helpers.js';

// Page guarding only applies when the server serves the built SPA (prod), so this needs web/dist.
const hasDist = existsSync(fileURLToPath(new URL('../../../web/dist/index.html', import.meta.url)));

describe.skipIf(!hasDist)('admin pages in production mode', () => {
  it.each(['/admin', '/admin/users', '/%61dmin/users', '/admin%2Fusers'])('%s needs credentials', async (url) => {
    const { app } = makeTestApp({ serveWeb: true });
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url, headers: { authorization: adminAuthHeader() } })).statusCode).toBe(200);
    await app.close();
  });

  it('public pages stay public', async () => {
    const { app } = makeTestApp({ serveWeb: true });
    expect((await app.inject({ method: 'GET', url: '/' })).statusCode).toBe(200);
    await app.close();
  });
});

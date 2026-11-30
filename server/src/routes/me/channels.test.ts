import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { userChannels } from '../../db/schema.js';
import { createChannelRegistry } from '../../services/channels/index.js';
import type { Channel, NotifiableEvent } from '../../services/channels/types.js';
import { makeTestApp, signIn } from '../../test/helpers.js';

type Sent = { config: { to: string }; event: NotifiableEvent };
let sent: Sent[];

const fakeEmail: Channel<{ to: string }> = {
  type: 'email',
  label: 'Email',
  configSchema: z.object({ to: z.string().trim().pipe(z.email('Enter a valid email address')) }),
  configFields: [{ name: 'to', label: 'Send to', input: 'email' }],
  defaultConfig: (u) => ({ to: u.email }),
  async send(config, event) {
    if (config.to === 'bounce@example.com') throw new Error('SMTP 550 mailbox unavailable');
    sent.push({ config, event });
    return { previewUrl: 'https://ethereal.email/message/fake' };
  },
};

let app: FastifyInstance;
let db: Db;
let alice: Awaited<ReturnType<typeof signIn>>;
let bob: Awaited<ReturnType<typeof signIn>>;

beforeEach(async () => {
  sent = [];
  ({ app, db } = makeTestApp({ channels: createChannelRegistry([fakeEmail]) }));
  alice = await signIn(app, db, 'alice@example.com');
  bob = await signIn(app, db, 'bob@example.com');
});
afterEach(async () => {
  await app.close();
});

const req = (who: typeof alice | null, method: 'GET' | 'PUT' | 'POST', url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object, cookies: who ? who.cookies : {} });

describe('GET /api/me/channels', () => {
  it('lists registered channels with defaults before anything is saved', async () => {
    const res = await req(alice, 'GET', '/api/me/channels');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([
      { type: 'email', label: 'Email', configFields: fakeEmail.configFields, enabled: false, config: { to: 'alice@example.com' } },
    ]);
  });

  it('does not list channel types that are in the DB but not registered (e.g. a removed channel)', async () => {
    db.insert(userChannels).values({ userId: alice.user.id, type: 'slack', config: { webhookUrl: '' } }).run();
    const types = (await req(alice, 'GET', '/api/me/channels')).json().map((c: { type: string }) => c.type);
    expect(types).toEqual(['email']);
  });

  it("never shows another user's saved config (Bob sees his defaults after Alice saves)", async () => {
    await req(alice, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: 'alice-private@alice.dev' } });
    const bobView = (await req(bob, 'GET', '/api/me/channels')).json();
    expect(bobView[0]).toMatchObject({ enabled: false, config: { to: 'bob@example.com' } });
    expect(JSON.stringify(bobView)).not.toContain('alice-private');
  });

  it('401 when signed out, including encoded spellings', async () => {
    for (const url of ['/api/me/channels', '/api/me/%63hannels', '/api/%6De/channels']) {
      expect((await req(null, 'GET', url)).statusCode).toBe(401);
    }
  });
});

describe('PUT /api/me/channels/:type', () => {
  it('saves (upserts) and the next GET reflects it', async () => {
    const put = await req(alice, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: ' alerts@alice.dev ' } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toMatchObject({ enabled: true, config: { to: 'alerts@alice.dev' } });

    await req(alice, 'PUT', '/api/me/channels/email', { enabled: false, config: { to: 'other@alice.dev' } });
    const rows = db.select().from(userChannels).where(eq(userChannels.userId, alice.user.id)).all();
    expect(rows).toHaveLength(1); // upsert, not a second row
    expect((await req(alice, 'GET', '/api/me/channels')).json()[0]).toMatchObject({ enabled: false, config: { to: 'other@alice.dev' } });
  });

  it('strips unknown config keys (only schema fields are stored)', async () => {
    await req(alice, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: 'a@b.co', evil: 'x' } });
    const row = db.select().from(userChannels).where(eq(userChannels.userId, alice.user.id)).get();
    expect(row?.config).toEqual({ to: 'a@b.co' });
  });

  it('400 with the issue on config.<field> for invalid config, and nothing is stored', async () => {
    const res = await req(alice, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: 'nope' } });
    expect(res.statusCode).toBe(400);
    expect(res.json().issues).toEqual([{ path: 'config.to', message: 'Enter a valid email address' }]);
    expect(db.select().from(userChannels).all()).toHaveLength(0);
  });

  it('a disabled channel can be saved with blank fields (switch off and clear a secret); enabling re-validates', async () => {
    const put = (enabled: boolean, config: unknown) => req(alice, 'PUT', '/api/me/channels/email', { enabled, config });
    expect((await put(true, { to: 'a@b.co' })).statusCode).toBe(200);

    const cleared = await put(false, { to: '  ', evil: '' });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toMatchObject({ enabled: false, config: { to: '' } });
    const row = db.select().from(userChannels).where(eq(userChannels.userId, alice.user.id)).get();
    expect(row).toMatchObject({ enabled: false, config: { to: '' } }); // unknown keys never stored

    expect((await put(true, { to: '' })).json().issues).toEqual([{ path: 'config.to', message: 'Enter a valid email address' }]);
    expect((await put(false, { to: 'nope' })).statusCode).toBe(400); // non-blank values are still validated
    expect((await put(false, {})).statusCode).toBe(400); // an empty object is not "blank fields"
  });

  it('400 for a malformed body', async () => {
    expect((await req(alice, 'PUT', '/api/me/channels/email', { enabled: 'yes', config: {} })).statusCode).toBe(400);
    expect((await req(alice, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: 'a@b.co' }, userId: 2 })).statusCode).toBe(400);
  });

  it('404 for a DB-known but unregistered channel, 400 for an unknown type', async () => {
    expect((await req(alice, 'PUT', '/api/me/channels/slack', { enabled: true, config: {} })).statusCode).toBe(404);
    expect((await req(alice, 'PUT', '/api/me/channels/sms', { enabled: true, config: {} })).statusCode).toBe(400);
  });

  it('only ever touches the signed-in user\'s row', async () => {
    await req(bob, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: 'bob@example.com' } });
    await req(alice, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: 'alice-new@example.com' } });
    const bobRow = db
      .select()
      .from(userChannels)
      .where(and(eq(userChannels.userId, bob.user.id), eq(userChannels.type, 'email')))
      .get();
    expect(bobRow?.config).toEqual({ to: 'bob@example.com' });
    expect((await req(bob, 'GET', '/api/me/channels')).json()[0].config).toEqual({ to: 'bob@example.com' });
  });

  it('401 when signed out', async () => {
    expect((await req(null, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: 'a@b.co' } })).statusCode).toBe(401);
  });
});

describe('POST /api/me/channels/:type/test', () => {
  it('sends a sample notification with the saved config and returns the preview URL', async () => {
    await req(alice, 'PUT', '/api/me/channels/email', { enabled: false, config: { to: 'saved@alice.dev' } });
    const res = await req(alice, 'POST', '/api/me/channels/email/test');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ previewUrl: 'https://ethereal.email/message/fake' });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.config).toEqual({ to: 'saved@alice.dev' });
    expect(sent[0]!.event.title).toMatch(/test notification/i);
  });

  it('falls back to the default config when nothing is saved', async () => {
    await req(alice, 'POST', '/api/me/channels/email/test');
    expect(sent[0]!.config).toEqual({ to: 'alice@example.com' });
  });

  it('502 with the delivery error when the channel fails', async () => {
    await req(alice, 'PUT', '/api/me/channels/email', { enabled: true, config: { to: 'bounce@example.com' } });
    const res = await req(alice, 'POST', '/api/me/channels/email/test');
    expect(res.statusCode).toBe(502);
    expect(res.json().error).toBe('Delivery failed: SMTP 550 mailbox unavailable');
  });

  it('401 when signed out; 404 for an unregistered channel', async () => {
    expect((await req(null, 'POST', '/api/me/channels/email/test')).statusCode).toBe(401);
    expect((await req(alice, 'POST', '/api/me/channels/slack/test')).statusCode).toBe(404);
    expect(sent).toHaveLength(0);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import nodemailer from 'nodemailer';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NotifiableEvent } from '../types.js';
import { createEtherealCredentials } from './ethereal.js';
import { formatEmail } from './format.js';
import { createEmailChannel, emailConfigSchema, smtpTransportOptions, type MailSender } from './index.js';

const event = (over: Partial<NotifiableEvent> = {}): NotifiableEvent => ({
  source: 'usgs',
  category: 'disasters',
  title: 'M6.1 earthquake',
  body: 'Strong shaking reported.',
  url: 'https://earthquake.usgs.gov/x',
  severity: 'M6.1',
  occurredAt: new Date('2026-11-30T10:00:00Z'),
  ...over,
});

describe('email config schema', () => {
  it('accepts and trims a valid address', () => {
    expect(emailConfigSchema.parse({ to: '  a@b.co ' })).toEqual({ to: 'a@b.co' });
  });
  it.each([{}, { to: '' }, { to: 'nope' }, { to: 42 }])('rejects %j', (cfg) => {
    expect(emailConfigSchema.safeParse(cfg).success).toBe(false);
  });
});

describe('formatEmail', () => {
  it('builds subject, text and html', () => {
    const m = formatEmail(event());
    expect(m.subject).toBe('[World Alerts] Disasters: M6.1 earthquake');
    expect(m.text).toContain('Disasters · M6.1 · usgs · 2026-11-30 10:00 UTC');
    expect(m.text).toContain('More: https://earthquake.usgs.gov/x');
    expect(m.html).toContain('<a href="https://earthquake.usgs.gov/x">');
  });

  it('escapes HTML from feed content', () => {
    const m = formatEmail(event({ title: '<script>alert(1)</script>', body: 'a & b "q" <img src=x onerror=1>' }));
    expect(m.html).not.toMatch(/<script>|<img/);
    expect(m.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(m.html).toContain('a &amp; b &quot;q&quot; &lt;img');
  });

  it('drops non-http(s) links', () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'ftp://x']) {
      const m = formatEmail(event({ url }));
      expect(m.html).not.toContain('href=');
      expect(m.text).not.toContain('More:');
    }
  });

  it('keeps the subject on one line (no header injection via newlines)', () => {
    const m = formatEmail(event({ title: 'Line one\r\nBcc: victim@example.com' }));
    expect(m.subject).not.toMatch(/[\r\n]/);
  });

  it('renders an invalid date as "time unknown" instead of throwing', () => {
    const m = formatEmail(event({ occurredAt: new Date('not a date') }));
    expect(m.text).toContain('time unknown');
    expect(m.html).toContain('time unknown');
  });

  it('omits empty optional parts', () => {
    const m = formatEmail(event({ body: null, url: null, severity: null }));
    expect(m.text).not.toMatch(/\n\n\n/);
    expect(m.html).not.toContain('Read more');
  });
});

describe('email channel send', () => {
  it('sends via the transport and returns the preview URL', async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const channel = createEmailChannel({
      getTransport: async () => transport as unknown as MailSender,
      getPreviewUrl: () => 'https://ethereal.email/message/abc',
    });
    const spy = vi.spyOn(transport, 'sendMail');
    const res = await channel.send({ to: 'alice@example.com' }, event());
    expect(res).toEqual({ previewUrl: 'https://ethereal.email/message/abc' });
    const sent = JSON.parse(((await spy.mock.results[0]!.value) as { message: string }).message);
    expect(sent.to).toEqual([{ address: 'alice@example.com', name: '' }]);
    expect(sent.from).toEqual({ address: 'alerts@world-alerts.local', name: 'World Alerts' });
    expect(sent.subject).toBe('[World Alerts] Disasters: M6.1 earthquake');
  });

  it('returns no previewUrl when the transport has none', async () => {
    const channel = createEmailChannel({ getTransport: async () => ({ sendMail: async () => ({}) }), getPreviewUrl: () => false });
    expect(await channel.send({ to: 'a@b.co' }, event())).toEqual({});
  });

  it('propagates transport failures (so the pipeline can record them)', async () => {
    const channel = createEmailChannel({
      getTransport: async () => ({ sendMail: async () => Promise.reject(new Error('SMTP 550 mailbox unavailable')) }),
    });
    await expect(channel.send({ to: 'a@b.co' }, event())).rejects.toThrow('SMTP 550');
  });

  it('SMTP transport fails fast (no multi-minute Nodemailer default timeouts)', () => {
    const opts = smtpTransportOptions({ host: 'h', port: 587, secure: false, user: 'u', pass: 'p' });
    for (const key of ['connectionTimeout', 'greetingTimeout', 'socketTimeout'] as const) {
      expect(opts[key]).toBeGreaterThan(0);
      expect(opts[key]).toBeLessThanOrEqual(15_000);
    }
    expect(opts.auth).toEqual({ user: 'u', pass: 'p' });
  });

  it('defaultConfig uses the user email', () => {
    const channel = createEmailChannel({ getTransport: async () => ({ sendMail: async () => ({}) }) });
    expect(channel.defaultConfig({ email: 'bob@example.com' })).toEqual({ to: 'bob@example.com' });
  });
});

describe('Ethereal credentials', () => {
  let dir: string;
  const account = { user: 'u@ethereal.email', pass: 'p', smtp: { host: 'smtp.ethereal.email', port: 587, secure: false } };
  const setup = async () => {
    dir = await mkdtemp(join(tmpdir(), 'ethereal-test-'));
    return join(dir, 'nested', 'ethereal.json');
  };
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('creates one account for concurrent callers and caches it to disk (0600)', async () => {
    const cachePath = await setup();
    const createAccount = vi.fn(async () => account);
    const get = createEtherealCredentials({ cachePath, env: {}, createAccount, log: () => {} });
    const [a, b, c] = await Promise.all([get(), get(), get()]);
    expect(createAccount).toHaveBeenCalledTimes(1);
    expect(a).toEqual({ user: account.user, pass: 'p', host: 'smtp.ethereal.email', port: 587, secure: false });
    expect(b).toBe(a);
    expect(c).toBe(a);
    expect(JSON.parse(await readFile(cachePath, 'utf8'))).toEqual(a);
    expect((await stat(cachePath)).mode & 0o777).toBe(0o600);
  });

  it('tightens permissions to 0600 when overwriting an existing, more permissive cache file', async () => {
    const cachePath = await setup();
    await createEtherealCredentials({ cachePath, env: {}, createAccount: async () => account, log: () => {} })();
    await writeFile(cachePath, '{corrupt');
    await chmod(cachePath, 0o644);
    await createEtherealCredentials({ cachePath, env: {}, createAccount: async () => account, log: () => {} })();
    expect((await stat(cachePath)).mode & 0o777).toBe(0o600);
  });

  it('reuses the cached account across instances (e.g. server restarts)', async () => {
    const cachePath = await setup();
    await createEtherealCredentials({ cachePath, env: {}, createAccount: async () => account, log: () => {} })();
    const createAccount = vi.fn(async () => account);
    await createEtherealCredentials({ cachePath, env: {}, createAccount, log: () => {} })();
    expect(createAccount).not.toHaveBeenCalled();
  });

  it('recreates the account when the cache is corrupt', async () => {
    const cachePath = await setup();
    await createEtherealCredentials({ cachePath, env: {}, createAccount: async () => account, log: () => {} })();
    await writeFile(cachePath, '{not json');
    const createAccount = vi.fn(async () => account);
    await createEtherealCredentials({ cachePath, env: {}, createAccount, log: () => {} })();
    expect(createAccount).toHaveBeenCalledTimes(1);
  });

  it('env credentials win and never touch the network or disk', async () => {
    const cachePath = await setup();
    const createAccount = vi.fn(async () => account);
    const creds = await createEtherealCredentials({
      cachePath,
      env: { ETHEREAL_USER: 'env@ethereal.email', ETHEREAL_PASS: 'envpass' },
      createAccount,
      log: () => {},
    })();
    expect(creds.user).toBe('env@ethereal.email');
    expect(createAccount).not.toHaveBeenCalled();
    await expect(stat(cachePath)).rejects.toThrow();
  });

  it('does not cache a failure: the next call retries', async () => {
    const cachePath = await setup();
    const createAccount = vi.fn().mockRejectedValueOnce(new Error('api.nodemailer.com down')).mockResolvedValueOnce(account);
    const get = createEtherealCredentials({ cachePath, env: {}, createAccount, log: () => {} });
    await expect(get()).rejects.toThrow('down');
    await expect(get()).resolves.toMatchObject({ user: account.user });
    expect(createAccount).toHaveBeenCalledTimes(2);
  });

  it('does not log the password', async () => {
    const cachePath = await setup();
    const log = vi.fn();
    await createEtherealCredentials({ cachePath, env: {}, createAccount: async () => ({ ...account, pass: 'S3CRET-PASS' }), log })();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]![0]).not.toContain('S3CRET-PASS');
  });
});

import { describe, expect, it, vi } from 'vitest';
import type { NotifiableEvent } from '../types.js';
import { escapeMrkdwn, formatSlack } from './format.js';
import { createSlackChannel, slackConfigSchema } from './index.js';

const HOOK = 'https://hooks.slack.com/services/T000/B000/secretTOKEN123';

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

type Block = { type: string; text?: { type: string; text: string }; elements?: { type: string; text: unknown; url?: string }[] };
const blocksOf = (e: NotifiableEvent) => formatSlack(e).blocks as Block[];
const block = (e: NotifiableEvent, type: string) => blocksOf(e).find((b) => b.type === type);

describe('slack config schema', () => {
  it('accepts and trims an incoming webhook URL', () => {
    expect(slackConfigSchema.parse({ webhookUrl: ` ${HOOK} ` })).toEqual({ webhookUrl: HOOK });
  });

  it.each([
    {},
    { webhookUrl: '' },
    { webhookUrl: 'not a url' },
    { webhookUrl: 'http://hooks.slack.com/services/T/B/x' }, // not https
    { webhookUrl: 'https://hooks.slack.com.evil.example/services/T/B/x' },
    { webhookUrl: 'https://evil.example/?u=https://hooks.slack.com/services/T/B/x' },
    { webhookUrl: 'https://hooks.slack.com/api/chat.postMessage' },
    { webhookUrl: 'https://hooks.slack.com/services/T/B/x?redirect=1' },
    { webhookUrl: 'https://user@hooks.slack.com/services/T/B/x' },
  ])('rejects %j', (cfg) => {
    expect(slackConfigSchema.safeParse(cfg).success).toBe(false);
  });
});

describe('formatSlack', () => {
  it('builds Block Kit: header title, body, context meta and a link button', () => {
    const m = formatSlack(event());
    expect(m.text).toBe('[Disasters] M6.1 earthquake');
    expect(blocksOf(event()).map((b) => b.type)).toEqual(['header', 'section', 'context', 'actions']);
    expect(block(event(), 'header')!.text).toMatchObject({ type: 'plain_text', text: 'M6.1 earthquake' });
    expect(block(event(), 'section')!.text!.text).toBe('Strong shaking reported.');
    expect(block(event(), 'context')!.elements![0]!.text).toBe('Disasters · M6.1 · usgs · 2026-11-30 10:00 UTC');
    expect(block(event(), 'actions')!.elements![0]).toMatchObject({ type: 'button', url: 'https://earthquake.usgs.gov/x' });
  });

  it('escapes mrkdwn control characters from feed text (no injected links or @channel mentions)', () => {
    const e = event({ title: 'Hi <!channel>', body: '<https://evil.example|click> & <@U123>', severity: '<!here>' });
    const m = formatSlack(e);
    const mrkdwnParts = JSON.stringify([m.text, (m.blocks as Block[]).filter((b) => b.type !== 'header')]);
    expect(mrkdwnParts).not.toMatch(/<!channel>|<!here>|<https:|<@U123>/);
    expect(block(e, 'section')!.text!.text).toBe('&lt;https://evil.example|click&gt; &amp; &lt;@U123&gt;');
    expect(formatSlack(e).text).toBe('[Disasters] Hi &lt;!channel&gt;');
    // header is plain_text: Slack renders it literally, so it stays unescaped
    expect(block(e, 'header')!.text!.text).toBe('Hi <!channel>');
  });

  it('omits the body and the button when absent; drops non-http(s) links', () => {
    for (const url of [null, 'javascript:alert(1)', 'data:text/html,x']) {
      expect(blocksOf(event({ body: null, url })).map((b) => b.type)).toEqual(['header', 'context']);
    }
  });

  it('keeps within Block Kit limits and never cuts an entity in half', () => {
    const e = event({ title: 'T'.repeat(400), body: 'a'.repeat(2998) + '&&&&' });
    expect(block(e, 'header')!.text!.text).toHaveLength(150);
    const body = block(e, 'section')!.text!.text;
    expect(body.length).toBeLessThanOrEqual(3000);
    expect(body).toMatch(/a…$/);
  });

  it('renders an invalid date as "time unknown"', () => {
    expect(block(event({ occurredAt: new Date('nope') }), 'context')!.elements![0]!.text).toContain('time unknown');
  });

  it('escapeMrkdwn only touches &, < and >', () => {
    expect(escapeMrkdwn(`a&b<c>d"e'f*g_`)).toBe(`a&amp;b&lt;c&gt;d"e'f*g_`);
  });
});

describe('slack channel send', () => {
  const ok = () => vi.fn(async () => new Response('ok', { status: 200 }));

  it('POSTs the formatted JSON to the webhook URL', async () => {
    const fetch = ok();
    await expect(createSlackChannel({ fetch }).send({ webhookUrl: HOOK }, event())).resolves.toEqual({});
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(HOOK);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'content-type': 'application/json' });
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual(formatSlack(event()));
  });

  it('a non-2xx reply fails with the status and Slack’s error code', async () => {
    const fetch = vi.fn(async () => new Response('invalid_token', { status: 403 }));
    await expect(createSlackChannel({ fetch }).send({ webhookUrl: HOOK }, event())).rejects.toThrow(
      'Slack webhook returned HTTP 403: invalid_token',
    );
  });

  it('clips a long error reply', async () => {
    const fetch = vi.fn(async () => new Response('x'.repeat(5000), { status: 500 }));
    const err = await createSlackChannel({ fetch }).send({ webhookUrl: HOOK }, event()).catch((e: Error) => e);
    expect((err as Error).message.length).toBeLessThan(260);
  });

  it('times out instead of hanging, and the error never contains the webhook URL', async () => {
    // A fetch that only settles when aborted, like a stuck server.
    const fetch = vi.fn(
      (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason))),
    );
    const err = (await createSlackChannel({ fetch, timeoutMs: 20 }).send({ webhookUrl: HOOK }, event()).catch((e) => e)) as Error;
    expect(err.message).toBe('Slack webhook request failed: timed out after 20 ms');
    expect(err.message).not.toContain('secretTOKEN123');
  });

  it('network errors are reported without the URL (fetch errors may carry it)', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('fetch failed', { cause: new Error(`connect ECONNREFUSED ${HOOK}`) });
    });
    const err = (await createSlackChannel({ fetch }).send({ webhookUrl: HOOK }, event()).catch((e) => e)) as Error;
    expect(err.message).toBe('Slack webhook request failed: network error');
    expect(JSON.stringify({ m: err.message, c: String(err.cause) })).not.toContain('secretTOKEN123');
  });
});

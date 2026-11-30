import { z } from 'zod';
import type { Channel } from '../types.js';
import { formatSlack } from './format.js';

/**
 * Incoming-webhook URLs only (D53). Restricting the host blocks typos and stops the server from being pointed at
 * arbitrary URLs (SSRF). The URL is a secret: it never goes into error messages or logs.
 */
export const SLACK_WEBHOOK_PATTERN = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_/-]+$/;

export const slackConfigSchema = z.object({
  webhookUrl: z
    .string()
    .trim()
    .regex(SLACK_WEBHOOK_PATTERN, 'Enter a Slack incoming webhook URL (https://hooks.slack.com/services/…)'),
});
export type SlackConfig = z.infer<typeof slackConfigSchema>;

/** Same budget as SMTP (T6): one stuck request must not stall the synchronous pipeline (D10). */
export const SLACK_TIMEOUT_MS = 10_000;
const MAX_REPLY_LENGTH = 200;

export function createSlackChannel(deps: { fetch?: typeof fetch; timeoutMs?: number } = {}): Channel<SlackConfig> {
  const doFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? SLACK_TIMEOUT_MS;
  return {
    type: 'slack',
    label: 'Slack',
    configSchema: slackConfigSchema,
    configFields: [
      {
        name: 'webhookUrl',
        label: 'Incoming webhook URL',
        input: 'url',
        placeholder: 'https://hooks.slack.com/services/…',
        help: 'Create one at api.slack.com/apps → Incoming Webhooks. Treat it like a password.',
      },
    ],
    defaultConfig: () => ({ webhookUrl: '' }),
    async send(config, event) {
      let res: Response;
      try {
        res = await doFetch(config.webhookUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(formatSlack(event)),
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'error', // a webhook never redirects; don't follow one to another host
        });
      } catch (err) {
        // Our own message: fetch errors can carry the request URL (the secret) in their cause.
        const reason = err instanceof Error && err.name === 'TimeoutError' ? `timed out after ${timeoutMs} ms` : 'network error';
        throw new Error(`Slack webhook request failed: ${reason}`);
      }
      if (!res.ok) {
        // Slack replies with a short plain-text code, e.g. `invalid_token`, `no_service`, `channel_is_archived`.
        const reply = (await res.text().catch(() => '')).trim().slice(0, MAX_REPLY_LENGTH);
        throw new Error(`Slack webhook returned HTTP ${res.status}${reply ? `: ${reply}` : ''}`);
      }
      await res.body?.cancel(); // Slack replies "ok"; release the connection instead of waiting for GC
      return {};
    },
  };
}

export const slackChannel = createSlackChannel();

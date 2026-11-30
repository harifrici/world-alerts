import nodemailer from 'nodemailer';
import { join } from 'node:path';
import { z } from 'zod';
import { DATA_DIR } from '../../../db/client.js';
import type { Channel } from '../types.js';
import { createEtherealCredentials } from './ethereal.js';
import { formatEmail } from './format.js';

export const emailConfigSchema = z.object({
  to: z.string().trim().pipe(z.email('Enter a valid email address')),
});
export type EmailConfig = z.infer<typeof emailConfigSchema>;

/** The slice of a Nodemailer transport we use; lets tests pass a stub or jsonTransport. */
export type MailSender = {
  sendMail(msg: { from: string; to: string; subject: string; text: string; html: string }): Promise<{ response?: string }>;
};

export const DEFAULT_FROM = '"World Alerts" <alerts@world-alerts.local>';

export function createEmailChannel(deps: {
  getTransport: () => Promise<MailSender>;
  getPreviewUrl?: (info: { response?: string }) => string | false;
  from?: string;
}): Channel<EmailConfig> {
  const getPreviewUrl = deps.getPreviewUrl ?? ((info) => nodemailer.getTestMessageUrl(info));
  return {
    type: 'email',
    label: 'Email',
    configSchema: emailConfigSchema,
    configFields: [{ name: 'to', label: 'Send to', input: 'email', placeholder: 'you@example.com' }],
    defaultConfig: (user) => ({ to: user.email }),
    async send(config, event) {
      const transport = await deps.getTransport();
      const info = await transport.sendMail({ from: deps.from ?? DEFAULT_FROM, to: config.to, ...formatEmail(event) });
      const previewUrl = getPreviewUrl(info);
      return previewUrl ? { previewUrl } : {};
    },
  };
}

/**
 * Nodemailer's defaults (2 min connect, 30 s greeting, 10 min socket idle) would let one stuck SMTP server
 * stall the synchronous pipeline (D10) for minutes. Fail fast instead; the pipeline records the error.
 */
export const SMTP_TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 } as const;

export const smtpTransportOptions = (c: { host: string; port: number; secure: boolean; user: string; pass: string }) => ({
  host: c.host,
  port: c.port,
  secure: c.secure,
  auth: { user: c.user, pass: c.pass },
  ...SMTP_TIMEOUTS,
});

// Default instance: Ethereal-backed SMTP (D2). Real SMTP later = another getTransport, same channel.
const etherealCredentials = createEtherealCredentials({ cachePath: join(DATA_DIR, 'ethereal.json') });
let transport: Promise<MailSender> | null = null;

export const emailChannel = createEmailChannel({
  getTransport: () =>
    (transport ??= etherealCredentials()
      .then((c) => nodemailer.createTransport(smtpTransportOptions(c)))
      .catch((err) => {
        transport = null;
        throw err;
      })),
});

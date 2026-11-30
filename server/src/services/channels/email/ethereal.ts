import nodemailer from 'nodemailer';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';

const credsSchema = z.object({
  user: z.string().min(1),
  pass: z.string().min(1),
  host: z.string().min(1),
  port: z.number().int().positive(),
  secure: z.boolean(),
});
export type SmtpCreds = z.infer<typeof credsSchema>;

type Options = {
  cachePath: string;
  env?: { ETHEREAL_USER?: string; ETHEREAL_PASS?: string };
  createAccount?: () => Promise<{ user: string; pass: string; smtp: { host: string; port: number; secure: boolean } }>;
  log?: (msg: string) => void;
};

/**
 * Returns a function that resolves Ethereal SMTP credentials (D2): env override → cached file → new test account.
 * Memoized, so concurrent first sends create only one account; a failed attempt is not cached, so the next send retries.
 */
export function createEtherealCredentials({
  cachePath,
  env = process.env,
  createAccount = () => nodemailer.createTestAccount(),
  log = (m) => console.info(m),
}: Options): () => Promise<SmtpCreds> {
  let pending: Promise<SmtpCreds> | null = null;

  async function resolve(): Promise<SmtpCreds> {
    if (env.ETHEREAL_USER && env.ETHEREAL_PASS) {
      return { user: env.ETHEREAL_USER, pass: env.ETHEREAL_PASS, host: 'smtp.ethereal.email', port: 587, secure: false };
    }
    try {
      return credsSchema.parse(JSON.parse(await readFile(cachePath, 'utf8')));
    } catch {
      // Missing or corrupt cache: fall through and create a fresh account.
    }
    const account = await createAccount();
    const creds: SmtpCreds = { user: account.user, pass: account.pass, ...account.smtp };
    await mkdir(dirname(cachePath), { recursive: true });
    await writeFile(cachePath, JSON.stringify(creds, null, 2), { mode: 0o600 });
    await chmod(cachePath, 0o600); // `mode` only applies on create; an overwritten file keeps its old permissions
    log(`Created Ethereal test inbox ${creds.user} (password in ${cachePath}). Log in at https://ethereal.email/login to see all mail.`);
    return creds;
  }

  return () =>
    (pending ??= resolve().catch((err) => {
      pending = null;
      throw err;
    }));
}

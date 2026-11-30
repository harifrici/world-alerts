import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { CATEGORIES } from '../../db/schema.js';
import type { NormalizedEvent } from './types.js';

/** The manual source is not polled: the admin form (T10) builds an event and ingests it with alwaysNotify. */
export const MANUAL_SOURCE = 'manual';

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((s) => (s ? s : undefined));

export const manualEventInput = z.object({
  category: z.enum(CATEGORIES),
  title: z.string().trim().min(1, 'Title is required').max(200),
  body: optionalText(2000),
  url: z
    .string()
    .trim()
    .optional()
    .transform((s) => (s ? s : undefined))
    .pipe(z.url({ protocol: /^https?$/, message: 'Enter an http(s) URL' }).optional()),
  severity: optionalText(50),
});
export type ManualEventInput = z.input<typeof manualEventInput>;

export function buildManualEvent(input: ManualEventInput, now = new Date()): NormalizedEvent {
  const e = manualEventInput.parse(input);
  return { externalId: randomUUID(), occurredAt: now, ...e };
}

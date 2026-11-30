import type { ZodType } from 'zod';
import type { Category, ChannelType } from '../../db/schema.js';

/** What a channel needs to render a notification. Mirrors the `events` row, minus storage fields. */
export type NotifiableEvent = {
  source: string;
  category: Category;
  title: string;
  body?: string | null;
  url?: string | null;
  severity?: string | null;
  occurredAt: Date;
};

/** Describes one config input so the Services UI can render any channel's form from the registry (T7). */
export type ConfigField = {
  name: string;
  label: string;
  input: 'email' | 'url' | 'text';
  placeholder?: string;
  help?: string;
};

export type SendResult = { previewUrl?: string };

/**
 * A notification channel. Adding one = implement this + add it to the registry (services/channels/index.ts).
 * `send` throws on failure; the pipeline records the error on the notification row.
 */
export interface Channel<C = unknown> {
  type: ChannelType;
  label: string;
  configSchema: ZodType<C>;
  configFields: ConfigField[];
  defaultConfig(user: { email: string }): C;
  send(config: C, event: NotifiableEvent): Promise<SendResult>;
}

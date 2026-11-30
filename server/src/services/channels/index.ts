import type { ChannelType } from '../../db/schema.js';
import { emailChannel } from './email/index.js';
import { slackChannel } from './slack/index.js';
import type { Channel, NotifiableEvent, SendResult } from './types.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous registry; config is validated in sendVia
export type AnyChannel = Channel<any>;

export type ChannelRegistry = {
  getChannel(type: ChannelType): AnyChannel | undefined;
  listChannels(): AnyChannel[];
  /** Validates stored config against the channel's schema, then sends. Throws on unknown channel, bad config or send failure. */
  sendVia(type: ChannelType, rawConfig: unknown, event: NotifiableEvent): Promise<SendResult>;
};

/** Builds a registry. Injected into buildApp (and later the pipeline) so tests can use fake channels. */
export function createChannelRegistry(channels: AnyChannel[]): ChannelRegistry {
  const byType = new Map<ChannelType, AnyChannel>();
  for (const ch of channels) {
    if (byType.has(ch.type)) throw new Error(`Duplicate channel type "${ch.type}"`);
    byType.set(ch.type, ch);
  }
  return {
    getChannel: (type) => byType.get(type),
    listChannels: () => [...byType.values()],
    async sendVia(type, rawConfig, event) {
      const channel = byType.get(type);
      if (!channel) throw new Error(`Channel "${type}" is not available`);
      return channel.send(channel.configSchema.parse(rawConfig), event);
    },
  };
}

/** The real registry. A new channel = implement `Channel` + add it here; the Services UI picks it up (D35). */
export const defaultChannels = createChannelRegistry([emailChannel, slackChannel]);
export const { getChannel, listChannels, sendVia } = defaultChannels;

import type { ChannelType } from '../../db/schema.js';
import { emailChannel } from './email/index.js';
import type { Channel, NotifiableEvent, SendResult } from './types.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous registry; config is validated in sendVia
type AnyChannel = Channel<any>;

/** Channel registry. Slack joins in T13; until then the DB allows 'slack' but nothing can send it. */
const registry: Partial<Record<ChannelType, AnyChannel>> = {
  email: emailChannel,
};

export const getChannel = (type: ChannelType): AnyChannel | undefined => registry[type];
export const listChannels = (): AnyChannel[] => Object.values(registry);

/** Validates stored config against the channel's schema, then sends. Throws on unknown channel, bad config or send failure. */
export async function sendVia(type: ChannelType, rawConfig: unknown, event: NotifiableEvent): Promise<SendResult> {
  const channel = getChannel(type);
  if (!channel) throw new Error(`Channel "${type}" is not available`);
  return channel.send(channel.configSchema.parse(rawConfig), event);
}

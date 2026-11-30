import { describe, expect, it } from 'vitest';
import { CHANNEL_TYPES } from '../../db/schema.js';
import { createChannelRegistry, getChannel, listChannels, sendVia } from './index.js';

const event = { source: 'manual', category: 'news' as const, title: 't', occurredAt: new Date() };

describe('channel registry', () => {
  it('every registered channel has a type that exists in the DB enum and matches its key', () => {
    for (const ch of listChannels()) {
      expect(CHANNEL_TYPES).toContain(ch.type);
      expect(getChannel(ch.type)).toBe(ch);
      expect(ch.configFields.length).toBeGreaterThan(0);
    }
  });

  it('email and slack are registered', () => {
    expect(listChannels().map((c) => c.type)).toEqual(['email', 'slack']);
  });

  it('sendVia rejects unknown channels and invalid config before sending', async () => {
    await expect(createChannelRegistry([]).sendVia('slack', {}, event)).rejects.toThrow(/not available/);
    await expect(sendVia('email', { to: 'not-an-email' }, event)).rejects.toThrow();
    await expect(sendVia('slack', { webhookUrl: 'https://evil.example/hook' }, event)).rejects.toThrow(/webhook URL/);
  });
});

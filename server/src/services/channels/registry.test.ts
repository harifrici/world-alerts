import { describe, expect, it } from 'vitest';
import { CHANNEL_TYPES } from '../../db/schema.js';
import { getChannel, listChannels, sendVia } from './index.js';

const event = { source: 'manual', category: 'news' as const, title: 't', occurredAt: new Date() };

describe('channel registry', () => {
  it('every registered channel has a type that exists in the DB enum and matches its key', () => {
    for (const ch of listChannels()) {
      expect(CHANNEL_TYPES).toContain(ch.type);
      expect(getChannel(ch.type)).toBe(ch);
      expect(ch.configFields.length).toBeGreaterThan(0);
    }
  });

  it('email is registered; slack is not yet (T13)', () => {
    expect(getChannel('email')?.label).toBe('Email');
    expect(getChannel('slack')).toBeUndefined();
  });

  it('sendVia rejects unknown channels and invalid config before sending', async () => {
    await expect(sendVia('slack', {}, event)).rejects.toThrow(/not available/);
    await expect(sendVia('email', { to: 'not-an-email' }, event)).rejects.toThrow();
  });
});

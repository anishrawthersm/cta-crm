import { describe, expect, it } from 'vitest';

import { CHANNEL_CAPABILITIES } from '../../../contracts/channel-adapter.type.js';
import { signTestChannelPayload } from '../test-channel-signature.js';
import { createTestChannelAdapter } from '../test-channel.adapter.js';

const SECRET = 'test-secret-not-real';
const NOW = new Date('2026-12-06T10:00:00.000Z');
const connection = {
  connectionId: '7d7e6f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6',
  workspaceId: '11111111-1111-4111-8111-111111111111',
  adapterKey: 'test-channel',
};

const payload = (overrides: Record<string, unknown> = {}) =>
  Buffer.from(
    JSON.stringify({
      eventId: 'evt-1',
      type: 'message.received',
      conversationId: 'thread-1',
      from: 'buyer@example.com',
      text: 'Need 500 kg Ashwagandha extract',
      sentAt: '2026-12-06T09:59:00.000Z',
      ...overrides,
    }),
  );

const accept = (rawBody: Buffer, headers: Record<string, string>, secret?: string) =>
  createTestChannelAdapter(() => NOW).acceptWebhook({
    connection,
    webhookSecret: secret,
    headers,
    query: {},
    settings: {},
    rawBody,
    receivedAt: NOW,
  });

describe('test channel adapter', () => {
  it('declares every capability from the known capability list', () => {
    const { manifest } = createTestChannelAdapter();

    for (const declaration of manifest.capabilities) {
      expect(CHANNEL_CAPABILITIES).toContain(declaration.capability);
    }
    expect(manifest.capabilities.find((item) => item.capability === 'receive')?.supported).toBe(
      true,
    );
  });

  it('accepts a correctly signed payload and dedupes by provider event ID', async () => {
    const rawBody = payload();

    await expect(accept(rawBody, signTestChannelPayload(SECRET, rawBody, NOW), SECRET)).resolves.toEqual({
      outcome: 'accepted',
      dedupeKey: 'event:evt-1',
      dedupeBasis: 'provider_event_id',
      providerEventType: 'message.received',
      providerTime: new Date('2026-12-06T09:59:00.000Z'),
    });
  });

  it('falls back to a deterministic semantic key when the provider omits an ID', async () => {
    const rawBody = payload({ eventId: undefined });
    const first = await accept(rawBody, signTestChannelPayload(SECRET, rawBody, NOW), SECRET);
    const second = await accept(rawBody, signTestChannelPayload(SECRET, rawBody, NOW), SECRET);

    expect(first).toMatchObject({ outcome: 'accepted', dedupeBasis: 'semantic' });
    expect(second).toEqual(first);
  });

  it('rejects a forged signature, a modified body and a stale timestamp', async () => {
    const rawBody = payload();

    await expect(
      accept(rawBody, signTestChannelPayload('wrong-secret', rawBody, NOW), SECRET),
    ).resolves.toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    await expect(
      accept(payload({ text: 'tampered' }), signTestChannelPayload(SECRET, rawBody, NOW), SECRET),
    ).resolves.toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    await expect(
      accept(
        rawBody,
        signTestChannelPayload(SECRET, rawBody, new Date(NOW.getTime() - 10 * 60 * 1000)),
        SECRET,
      ),
    ).resolves.toEqual({ outcome: 'rejected', reason: 'stale_timestamp' });
  });

  it('rejects when no secret is configured or the payload is malformed', async () => {
    const rawBody = payload();
    const badBody = Buffer.from('{not json');

    await expect(accept(rawBody, signTestChannelPayload(SECRET, rawBody, NOW))).resolves.toEqual({
      outcome: 'rejected',
      reason: 'missing_credentials',
    });
    await expect(
      accept(badBody, signTestChannelPayload(SECRET, badBody, NOW), SECRET),
    ).resolves.toEqual({ outcome: 'rejected', reason: 'malformed_payload' });
  });

  it('normalizes a receipt into one message event with an opaque subject', async () => {
    const events = [];

    for await (const event of createTestChannelAdapter().normalize({
      receiptId: 'receipt-1',
      connection,
      rawBody: payload(),
      receivedAt: NOW,
      providerTime: undefined,
    })) {
      events.push(event);
    }

    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('comm.message.received');
    expect(events[0]?.subject).toMatch(/^conversation:[0-9a-f]{32}$/);
    expect(events[0]?.subject).not.toContain('buyer@example.com');
  });
});

import { createHash } from 'node:crypto';

import { z } from 'zod';

import type {
  CanonicalEvent,
  ChannelAdapter,
  CapabilityDeclaration,
  ChannelCapability,
} from '../../contracts/channel-adapter.type.js';
import { verifyTestChannelSignature } from './test-channel-signature.js';

export const TEST_CHANNEL_ADAPTER_KEY = 'test-channel';

const testChannelPayloadSchema = z.object({
  eventId: z.string().min(1).max(200).optional(),
  type: z.literal('message.received'),
  conversationId: z.string().min(1).max(200),
  from: z.string().min(1).max(320),
  text: z.string().max(10_000),
  sentAt: z.iso.datetime({ offset: true }),
});

type TestChannelPayload = z.infer<typeof testChannelPayloadSchema>;

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const declare = (
  capability: ChannelCapability,
  supported: boolean,
): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['local'],
  accountTypes: ['synthetic'],
  providerPermissions: [],
  scopes: [],
  entitlements: [],
  ...(supported
    ? {}
    : { setupGuidance: `The synthetic test channel does not implement ${capability}.` }),
});

const parsePayload = (rawBody: Buffer): TestChannelPayload | undefined => {
  try {
    const result = testChannelPayloadSchema.safeParse(JSON.parse(rawBody.toString('utf8')));

    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
};

// Deterministic semantic key for providers that omit event IDs (spec §5.1).
const semanticDedupeKey = (payload: TestChannelPayload): string =>
  `semantic:${sha256([payload.conversationId, payload.from, payload.sentAt, payload.text].join('\u0000'))}`;

// Synthetic channel for contract and reliability tests. It never contacts a network.
export const createTestChannelAdapter = (
  clock: () => Date = () => new Date(),
): ChannelAdapter => ({
  manifest: {
    adapterKey: TEST_CHANNEL_ADAPTER_KEY,
    manifestVersion: '1',
    displayName: 'Synthetic test channel',
    documentationUrls: [],
    capabilities: [
      declare('receive', true),
      declare('send', false),
      declare('reply', false),
      declare('sync_history', false),
      declare('show_receipts', false),
      declare('unsubscribe', false),
    ],
  },

  probe: async () => ({
    state: 'connected',
    checkedAt: clock().toISOString(),
    details: { network: false },
  }),

  acceptWebhook: async ({ webhookSecret, headers, rawBody }) => {
    if (webhookSecret === undefined) {
      return { outcome: 'rejected', reason: 'missing_credentials' };
    }

    const signatureCheck = verifyTestChannelSignature(webhookSecret, headers, rawBody, clock());

    if (!signatureCheck.valid) {
      return { outcome: 'rejected', reason: signatureCheck.reason };
    }

    const payload = parsePayload(rawBody);

    if (payload === undefined) {
      return { outcome: 'rejected', reason: 'malformed_payload' };
    }

    return {
      outcome: 'accepted',
      ...(payload.eventId === undefined
        ? { dedupeKey: semanticDedupeKey(payload), dedupeBasis: 'semantic' as const }
        : { dedupeKey: `event:${payload.eventId}`, dedupeBasis: 'provider_event_id' as const }),
      providerEventType: payload.type,
      providerTime: new Date(payload.sentAt),
    };
  },

  async *normalize(receipt): AsyncIterable<CanonicalEvent> {
    const payload = parsePayload(receipt.rawBody);

    if (payload === undefined) {
      throw new Error('Stored test channel receipt is not a valid payload');
    }

    const sentAt = new Date(payload.sentAt);

    yield {
      type: 'comm.message.received',
      occurredAt: sentAt,
      providerTime: sentAt,
      subject: `conversation:${sha256(`${receipt.connection.connectionId}:${payload.conversationId}`).slice(0, 32)}`,
      data: {
        channel: TEST_CHANNEL_ADAPTER_KEY,
        connectionId: receipt.connection.connectionId,
        receiptId: receipt.receiptId,
        direction: 'inbound',
        conversationKey: payload.conversationId,
        sender: payload.from,
        text: payload.text,
      },
    };
  },

  disconnect: async () => ({ state: 'disconnected', revokedAt: clock().toISOString() }),
});

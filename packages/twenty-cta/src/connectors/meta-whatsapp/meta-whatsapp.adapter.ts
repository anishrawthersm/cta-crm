import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { z } from 'zod';

import type { CanonicalEvent, CapabilityDeclaration, ChannelAdapter, ChannelCapability } from '../../contracts/channel-adapter.type.js';
import { detectConsentKeyword } from '../messaging/consent-keywords.js';

export const META_WHATSAPP_ADAPTER_KEY = 'meta-whatsapp';
// Meta's customer service window for free-form replies (spec §6.5).
export const WHATSAPP_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

const messageSchema = z.object({
  id: z.string(),
  from: z.string(),
  timestamp: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z.unknown().optional(),
  context: z.object({ id: z.string().optional() }).optional(),
});

const statusSchema = z.object({
  id: z.string(),
  status: z.string(),
  timestamp: z.string(),
  recipient_id: z.string().optional(),
  errors: z.array(z.object({ code: z.number().optional(), title: z.string().optional() })).optional(),
});

const payloadSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }).optional(),
            contacts: z.array(z.object({ wa_id: z.string(), profile: z.object({ name: z.string().optional() }).optional() })).optional(),
            messages: z.array(messageSchema).optional(),
            statuses: z.array(statusSchema).optional(),
          }),
        }),
      ),
    }),
  ),
});

type MetaPayload = z.infer<typeof payloadSchema>;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const parsePayload = (rawBody: Buffer): MetaPayload | undefined => {
  try {
    const result = payloadSchema.safeParse(JSON.parse(rawBody.toString('utf8')));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
};

const changesOf = (payload: MetaPayload) => payload.entry.flatMap((entry) => entry.changes.filter((change) => change.field === 'messages'));

const eventKeys = (payload: MetaPayload) =>
  changesOf(payload)
    .flatMap((change) => [
      ...(change.value.messages ?? []).map((message) => `message:${message.id}`),
      ...(change.value.statuses ?? []).map((status) => `status:${status.id}:${status.status}`),
    ])
    .sort();

export const signMetaPayload = (appSecret: string, rawBody: Buffer) =>
  `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;

const declare = (capability: ChannelCapability, supported: boolean, setupGuidance?: string): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['IN', 'global'],
  accountTypes: ['whatsapp-business-platform'],
  providerPermissions: supported ? ['whatsapp_business_messaging (webhooks)'] : [],
  scopes: [],
  entitlements: supported ? ['Meta app with WhatsApp product, webhook subscribed to messages'] : [],
  ...(setupGuidance === undefined ? {} : { setupGuidance }),
});

// Inbound side of the Meta WhatsApp Cloud API. Sending, templates and media wait for a
// sandbox account (release registry), so they are declared unsupported for now.
export const createMetaWhatsappAdapter = (): ChannelAdapter => ({
  manifest: {
    adapterKey: META_WHATSAPP_ADAPTER_KEY,
    manifestVersion: '1',
    displayName: 'WhatsApp (Meta Cloud API)',
    documentationUrls: [
      'https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview',
    ],
    capabilities: [
      declare('receive', true),
      declare('show_receipts', true),
      declare('unsubscribe', true),
      declare('send', false, 'Needs a Meta app, a verified WhatsApp sender and an approved template set (sandbox not provisioned).'),
      declare('send_templates', false, 'Template approval happens in Meta Business Manager once the sender exists.'),
      declare('send_media', false, 'Media download and scanning land with the send path.'),
    ],
  },

  probe: async () => ({ state: 'verification_pending', checkedAt: new Date().toISOString(), details: { live: false } }),

  verifySubscription: async ({ query, verifyToken }) => {
    const provided = Buffer.from(query['hub.verify_token'] ?? '');
    const expected = Buffer.from(verifyToken ?? '');
    const tokenMatches = verifyToken !== undefined && provided.length === expected.length && timingSafeEqual(provided, expected);

    return query['hub.mode'] === 'subscribe' && tokenMatches && query['hub.challenge'] !== undefined
      ? { status: 200, body: query['hub.challenge'] }
      : { status: 403, body: 'forbidden' };
  },

  acceptWebhook: async ({ webhookSecret, headers, rawBody }) => {
    if (webhookSecret === undefined) {
      return { outcome: 'rejected', reason: 'missing_credentials' };
    }

    const provided = Buffer.from(headers['x-hub-signature-256'] ?? '');
    const expected = Buffer.from(signMetaPayload(webhookSecret, rawBody));

    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return { outcome: 'rejected', reason: 'invalid_signature' };
    }

    const payload = parsePayload(rawBody);

    if (payload === undefined) {
      return { outcome: 'rejected', reason: 'malformed_payload' };
    }

    const keys = eventKeys(payload);

    // Meta retries deliver the same messages and statuses, so their IDs are the dedupe key.
    return keys.length === 0
      ? { outcome: 'accepted', dedupeKey: `semantic:${sha256(rawBody.toString('utf8'))}`, dedupeBasis: 'semantic', providerEventType: 'whatsapp.other', providerTime: undefined }
      : { outcome: 'accepted', dedupeKey: `events:${sha256(keys.join('|'))}`, dedupeBasis: 'provider_event_id', providerEventType: 'whatsapp.messages', providerTime: undefined };
  },

  async *normalize(receipt): AsyncIterable<CanonicalEvent> {
    const payload = parsePayload(receipt.rawBody);

    if (payload === undefined) {
      throw new Error('Stored WhatsApp receipt is not a valid payload');
    }

    for (const change of changesOf(payload)) {
      const phoneNumberId = change.value.metadata?.phone_number_id ?? null;
      const names = new Map((change.value.contacts ?? []).map((contact) => [contact.wa_id, contact.profile?.name ?? null]));
      const subjectFor = (waId: string) => `whatsapp:${sha256(`${receipt.connection.connectionId}:${waId}`).slice(0, 32)}`;

      for (const message of change.value.messages ?? []) {
        const sentAt = new Date(Number(message.timestamp) * 1000);
        const text = message.text?.body ?? message.button?.text ?? null;
        const base = { channel: 'whatsapp', connectionId: receipt.connection.connectionId, receiptId: receipt.receiptId, phoneNumberId };

        yield {
          type: 'comm.message.received',
          occurredAt: sentAt,
          providerTime: sentAt,
          subject: subjectFor(message.from),
          data: {
            ...base,
            direction: 'inbound',
            providerMessageId: message.id,
            from: { waId: message.from, name: names.get(message.from) ?? null },
            messageType: message.type,
            text,
            inReplyTo: message.context?.id ?? null,
            serviceWindowExpiresAt: new Date(sentAt.getTime() + WHATSAPP_SERVICE_WINDOW_MS).toISOString(),
          },
        };

        const consent = detectConsentKeyword(text);
        if (consent !== undefined) {
          yield {
            type: 'comm.consent.changed',
            occurredAt: sentAt,
            providerTime: sentAt,
            subject: subjectFor(message.from),
            data: { ...base, contactPoint: { channel: 'whatsapp', waId: message.from }, status: consent, purpose: 'all', evidence: { keyword: text?.trim(), providerMessageId: message.id } },
          };
        }
      }

      for (const status of change.value.statuses ?? []) {
        const at = new Date(Number(status.timestamp) * 1000);

        yield {
          type: 'comm.delivery.changed',
          occurredAt: at,
          providerTime: at,
          subject: subjectFor(status.recipient_id ?? 'unknown'),
          data: {
            channel: 'whatsapp',
            connectionId: receipt.connection.connectionId,
            receiptId: receipt.receiptId,
            providerMessageId: status.id,
            status: status.status,
            providerErrors: status.errors ?? [],
          },
        };
      }
    }
  },

  disconnect: async () => ({ state: 'disconnected', revokedAt: new Date().toISOString() }),
});

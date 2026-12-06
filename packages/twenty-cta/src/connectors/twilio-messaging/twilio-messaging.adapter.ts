import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import type { CanonicalEvent, CapabilityDeclaration, ChannelAdapter, ChannelCapability } from '../../contracts/channel-adapter.type.js';
import { detectConsentKeyword } from '../messaging/consent-keywords.js';

export const TWILIO_MESSAGING_ADAPTER_KEY = 'twilio-messaging';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

// Twilio request validation: HMAC-SHA1 over the exact public URL plus the POST parameters
// sorted by name, each name immediately followed by its value (spec §6.4, Twilio webhook security).
export const signTwilioRequest = (authToken: string, url: string, params: Record<string, string>) =>
  createHmac('sha1', authToken)
    .update(url + Object.keys(params).sort().map((key) => key + params[key]).join(''))
    .digest('base64');

const parseForm = (rawBody: Buffer): Record<string, string> => Object.fromEntries(new URLSearchParams(rawBody.toString('utf8')).entries());

const declare = (capability: ChannelCapability, supported: boolean, setupGuidance?: string): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['US', 'global'],
  accountTypes: ['twilio-messaging-service', 'twilio-number'],
  providerPermissions: supported ? ['Messaging webhook and status callback'] : [],
  scopes: [],
  entitlements: supported ? ['Twilio number or Messaging Service with inbound webhook set to the CTA ingress URL'] : [],
  ...(setupGuidance === undefined ? {} : { setupGuidance }),
});

// Inbound SMS and status callbacks. Sending waits for a Twilio account, sender registration
// (A2P 10DLC or India DLT) and an approved test recipient list.
export const createTwilioMessagingAdapter = (): ChannelAdapter => ({
  manifest: {
    adapterKey: TWILIO_MESSAGING_ADAPTER_KEY,
    manifestVersion: '1',
    displayName: 'SMS (Twilio)',
    documentationUrls: ['https://www.twilio.com/docs/usage/security', 'https://www.twilio.com/docs/messaging/guides/webhook-request'],
    capabilities: [
      declare('receive', true),
      declare('show_receipts', true),
      declare('unsubscribe', true),
      declare('send', false, 'Needs a Twilio account, a registered sender and approved test recipients.'),
      declare('send_media', false, 'MMS lands with the send path and media scanning.'),
    ],
  },

  probe: async () => ({ state: 'verification_pending', checkedAt: new Date().toISOString(), details: { live: false } }),

  acceptWebhook: async ({ webhookSecret, headers, settings, rawBody }) => {
    const publicUrl = typeof settings.publicWebhookUrl === 'string' ? settings.publicWebhookUrl : undefined;

    if (webhookSecret === undefined || publicUrl === undefined) {
      return { outcome: 'rejected', reason: 'missing_credentials' };
    }

    const params = parseForm(rawBody);
    const provided = Buffer.from(headers['x-twilio-signature'] ?? '');
    const expected = Buffer.from(signTwilioRequest(webhookSecret, publicUrl, params));

    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      return { outcome: 'rejected', reason: 'invalid_signature' };
    }
    // A callback signed for a different Twilio account never reaches this connection's tenant.
    if (params.MessageSid === undefined || (typeof settings.accountSid === 'string' && params.AccountSid !== settings.accountSid)) {
      return { outcome: 'rejected', reason: 'malformed_payload' };
    }

    const status = params.MessageStatus;

    return status === undefined
      ? { outcome: 'accepted', dedupeKey: `sms:${params.MessageSid}`, dedupeBasis: 'provider_event_id', providerEventType: 'sms.received', providerTime: undefined }
      : { outcome: 'accepted', dedupeKey: `status:${params.MessageSid}:${status}`, dedupeBasis: 'provider_event_id', providerEventType: 'sms.status', providerTime: undefined };
  },

  async *normalize(receipt): AsyncIterable<CanonicalEvent> {
    const params = parseForm(receipt.rawBody);
    const base = { channel: 'sms', provider: 'twilio', connectionId: receipt.connection.connectionId, receiptId: receipt.receiptId, providerMessageId: params.MessageSid ?? null };

    if (params.MessageStatus !== undefined) {
      yield {
        type: 'comm.delivery.changed',
        occurredAt: receipt.receivedAt,
        providerTime: undefined,
        subject: `sms:${sha256(`${receipt.connection.connectionId}:${params.To ?? ''}`).slice(0, 32)}`,
        data: { ...base, status: params.MessageStatus, providerErrorCode: params.ErrorCode ?? null },
      };
      return;
    }

    const subject = `sms:${sha256(`${receipt.connection.connectionId}:${params.From ?? ''}`).slice(0, 32)}`;
    const text = params.Body ?? '';

    yield {
      type: 'comm.message.received',
      occurredAt: receipt.receivedAt,
      providerTime: undefined,
      subject,
      data: { ...base, direction: 'inbound', from: { phone: params.From ?? null }, to: { phone: params.To ?? null }, text, mediaCount: Number(params.NumMedia ?? 0) },
    };

    const consent = detectConsentKeyword(text);
    if (consent !== undefined) {
      // Twilio's Advanced Opt-Out already answers the keyword; CTA records it and never replies.
      yield {
        type: 'comm.consent.changed',
        occurredAt: receipt.receivedAt,
        providerTime: undefined,
        subject,
        data: { ...base, contactPoint: { channel: 'sms', phone: params.From ?? null }, status: consent, purpose: 'all', evidence: { keyword: text.trim(), providerMessageId: params.MessageSid ?? null } },
      };
    }
  },

  disconnect: async () => ({ state: 'disconnected', revokedAt: new Date().toISOString() }),
});

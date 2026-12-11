import { createHash, timingSafeEqual } from 'node:crypto';

import type { CanonicalEvent, CapabilityDeclaration, ChannelAdapter, ChannelCapability } from '../../contracts/channel-adapter.type.js';
import { detectConsentKeyword } from '../messaging/consent-keywords.js';

export const EXOTEL_SMS_ADAPTER_KEY = 'exotel-sms';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

// Exotel does not sign callbacks. Each connection's callback URL carries a secret token
// (?token=...) compared in constant time; restrict the route to Exotel's IPs at the proxy too.
const tokenMatches = (provided: string | undefined, expected: string) => {
  const left = Buffer.from(provided ?? '');
  const right = Buffer.from(expected);

  return left.length === right.length && timingSafeEqual(left, right);
};

// Only the POST body is stored with the receipt, so parameters are read from the body alone:
// configure Exotel callbacks as POST. The query carries just the token.
const paramsOf = (rawBody: Buffer): Record<string, string> => Object.fromEntries(new URLSearchParams(rawBody.toString('utf8')).entries());

const declare = (capability: ChannelCapability, supported: boolean, setupGuidance?: string): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['IN'],
  accountTypes: ['exotel'],
  providerPermissions: supported ? ['Incoming SMS app and StatusCallback URL'] : [],
  scopes: [],
  entitlements: supported ? ['Exotel virtual number with SMS, DLT-registered principal entity for outbound'] : [],
  ...(setupGuidance === undefined ? {} : { setupGuidance }),
});

// India SMS through Exotel: inbound messages and status callbacks. Outbound needs DLT
// principal entity, header and template IDs, so it is not built until an Exotel account exists.
export const createExotelSmsAdapter = (): ChannelAdapter => ({
  manifest: {
    adapterKey: EXOTEL_SMS_ADAPTER_KEY,
    manifestVersion: '1',
    displayName: 'SMS India (Exotel)',
    documentationUrls: ['https://developer.exotel.com/docs/sms-api/overview'],
    capabilities: [
      declare('receive', true),
      declare('show_receipts', true),
      declare('unsubscribe', true),
      declare('send', false, 'Needs an Exotel account and TRAI DLT registration (entity, header, templates).'),
    ],
  },

  probe: async () => ({ state: 'verification_pending', checkedAt: new Date().toISOString(), details: { live: false } }),

  acceptWebhook: async ({ webhookSecret, query, rawBody }) => {
    if (webhookSecret === undefined) {
      return { outcome: 'rejected', reason: 'missing_credentials' };
    }
    if (!tokenMatches(query.token, webhookSecret)) {
      return { outcome: 'rejected', reason: 'invalid_signature' };
    }

    const params = paramsOf(rawBody);

    if (params.SmsSid === undefined) {
      return { outcome: 'rejected', reason: 'malformed_payload' };
    }

    return params.Status === undefined
      ? { outcome: 'accepted', dedupeKey: `sms:${params.SmsSid}`, dedupeBasis: 'provider_event_id', providerEventType: 'sms.received', providerTime: undefined }
      : { outcome: 'accepted', dedupeKey: `status:${params.SmsSid}:${params.Status}`, dedupeBasis: 'provider_event_id', providerEventType: 'sms.status', providerTime: undefined };
  },

  async *normalize(receipt): AsyncIterable<CanonicalEvent> {
    const params = paramsOf(receipt.rawBody);
    const base = { channel: 'sms', provider: 'exotel', connectionId: receipt.connection.connectionId, receiptId: receipt.receiptId, providerMessageId: params.SmsSid ?? null };
    const subjectFor = (phone: string | undefined) => `sms:${sha256(`${receipt.connection.connectionId}:${phone ?? ''}`).slice(0, 32)}`;

    if (params.Status !== undefined) {
      yield {
        type: 'comm.delivery.changed',
        occurredAt: receipt.receivedAt,
        providerTime: undefined,
        subject: subjectFor(params.To),
        data: { ...base, status: params.Status, providerErrorCode: params.DetailedStatusCode ?? null, providerDetail: params.DetailedStatus ?? null },
      };
      // failed-dnd: the number is on India's NCPR (DND) register, which blocks promotional SMS.
      if (params.Status === 'failed-dnd') {
        yield {
          type: 'comm.consent.changed',
          occurredAt: receipt.receivedAt,
          providerTime: undefined,
          subject: subjectFor(params.To),
          data: { ...base, contactPoint: { channel: 'sms', phone: params.To ?? null }, status: 'opted_out', purpose: 'marketing', evidence: { source: 'exotel failed-dnd (NCPR)', providerMessageId: params.SmsSid ?? null } },
        };
      }
      return;
    }

    const text = params.Body ?? '';

    yield {
      type: 'comm.message.received',
      occurredAt: receipt.receivedAt,
      providerTime: undefined,
      subject: subjectFor(params.From),
      data: { ...base, direction: 'inbound', from: { phone: params.From ?? null }, to: { phone: params.To ?? null }, text },
    };

    const consent = detectConsentKeyword(text);
    if (consent !== undefined) {
      yield {
        type: 'comm.consent.changed',
        occurredAt: receipt.receivedAt,
        providerTime: undefined,
        subject: subjectFor(params.From),
        data: { ...base, contactPoint: { channel: 'sms', phone: params.From ?? null }, status: consent, purpose: 'all', evidence: { keyword: text.trim(), providerMessageId: params.SmsSid ?? null } },
      };
    }
  },

  disconnect: async () => ({ state: 'disconnected', revokedAt: new Date().toISOString() }),
});

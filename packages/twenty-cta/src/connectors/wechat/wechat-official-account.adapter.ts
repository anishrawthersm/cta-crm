import { createHash } from 'node:crypto';

import type { CanonicalEvent, CapabilityDeclaration, ChannelAdapter, ChannelCapability } from '../../contracts/channel-adapter.type.js';
import { resolveCredentialReference } from '../../platform/credentials/credential-reference.js';
import { decryptWechatMessage, parseFlatXml, signatureMatches, wechatSignature } from './wechat-crypto.js';

export const WECHAT_OFFICIAL_ACCOUNT_ADAPTER_KEY = 'wechat-official-account';
// Customer service messages may be sent for 48 hours after the user's last interaction.
export const WECHAT_SERVICE_WINDOW_MS = 48 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_SECONDS = 300;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const declare = (capability: ChannelCapability, supported: boolean, setupGuidance?: string): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['CN'],
  accountTypes: ['wechat-service-account-verified'],
  providerPermissions: supported ? ['Server URL with token and EncodingAESKey in safe mode'] : [],
  scopes: [],
  entitlements: supported ? ['Verified Service Account; PIPL review before live use'] : [],
  ...(setupGuidance === undefined ? {} : { setupGuidance }),
});

type Opened = { fields: Record<string, string> } | { error: 'invalid_signature' | 'malformed_payload' | 'missing_credentials' | 'stale_timestamp' };

// Safe mode only: plaintext mode signs the query but not the body, so a forged body would pass.
const openMessage = (rawBody: Buffer, query: Record<string, string>, token: string | undefined, settings: Record<string, unknown>, environment: Record<string, string | undefined>, now: Date): Opened => {
  const appId = typeof settings.appId === 'string' ? settings.appId : undefined;
  const keyRef = typeof settings.encodingAesKeyRef === 'string' ? settings.encodingAesKeyRef : undefined;
  if (token === undefined || appId === undefined || keyRef === undefined) return { error: 'missing_credentials' };
  if (query.encrypt_type !== 'aes') return { error: 'invalid_signature' };
  if (Math.abs(now.getTime() / 1000 - Number(query.timestamp)) > MAX_CLOCK_SKEW_SECONDS) return { error: 'stale_timestamp' };

  const outer = parseFlatXml(rawBody.toString('utf8'));
  if (outer?.Encrypt === undefined) return { error: 'malformed_payload' };
  if (!signatureMatches(query.msg_signature, wechatSignature(token, query.timestamp ?? '', query.nonce ?? '', outer.Encrypt))) return { error: 'invalid_signature' };

  try {
    const { message, receiverId } = decryptWechatMessage(resolveCredentialReference(keyRef, environment), outer.Encrypt);
    // A message sealed for another account never reaches this connection's tenant.
    if (receiverId !== appId) return { error: 'invalid_signature' };
    const fields = parseFlatXml(message);
    return fields === undefined ? { error: 'malformed_payload' } : { fields };
  } catch {
    return { error: 'invalid_signature' };
  }
};

// Weixin Official Account callbacks (spec §6.8): challenge, safe-mode signature and decryption,
// account binding, dedupe by MsgId or event composite key. OpenIDs are scoped to the account.
export const createWechatOfficialAccountAdapter = ({ environment = process.env }: { environment?: Record<string, string | undefined> } = {}): ChannelAdapter => ({
  manifest: {
    adapterKey: WECHAT_OFFICIAL_ACCOUNT_ADAPTER_KEY,
    manifestVersion: '1',
    displayName: 'WeChat Official Account',
    documentationUrls: ['https://developers.weixin.qq.com/doc/offiaccount/en/Basic_Information/Access_Overview.html', 'https://developers.weixin.qq.com/doc/offiaccount/en/Message_Management/Message_encryption_and_decryption_instructions.html'],
    capabilities: [
      declare('receive', true),
      declare('unsubscribe', true),
      declare('send', false, 'Customer service replies need a verified account, an access token and a check of current quotas in the account.'),
    ],
  },
  acknowledgement: { contentType: 'text/plain', body: 'success' },

  probe: async () => ({ state: 'verification_pending', checkedAt: new Date().toISOString(), details: { live: false } }),

  verifySubscription: async ({ query, verifyToken }) =>
    verifyToken !== undefined && signatureMatches(query.signature, wechatSignature(verifyToken, query.timestamp ?? '', query.nonce ?? ''))
      ? { status: 200, body: query.echostr ?? '' }
      : { status: 403, body: 'forbidden' },

  acceptWebhook: async ({ webhookSecret, query, settings, rawBody, receivedAt }) => {
    const opened = openMessage(rawBody, query, webhookSecret, settings, environment, receivedAt);
    if ('error' in opened) return { outcome: 'rejected', reason: opened.error };

    const { MsgId, FromUserName, CreateTime, Event, MsgType } = opened.fields;
    return {
      outcome: 'accepted',
      dedupeKey: MsgId ? `msg:${MsgId}` : `event:${FromUserName}:${CreateTime}:${Event ?? MsgType}`,
      dedupeBasis: MsgId ? 'provider_event_id' : 'semantic',
      providerEventType: `wechat.${MsgType}${Event ? `.${Event}` : ''}`,
      providerTime: CreateTime ? new Date(Number(CreateTime) * 1000) : undefined,
    };
  },

  async *normalize(receipt): AsyncIterable<CanonicalEvent> {
    // The receipt holds the sealed body; the query lived only on the request, so re-open without it.
    const outer = parseFlatXml(receipt.rawBody.toString('utf8'));
    const keyRef = receipt.settings?.encodingAesKeyRef;
    const appId = String(receipt.settings?.appId ?? '');
    if (outer?.Encrypt === undefined || typeof keyRef !== 'string') throw new Error('WeChat receipt cannot be opened');

    const fields = parseFlatXml(decryptWechatMessage(resolveCredentialReference(keyRef, environment), outer.Encrypt).message) ?? {};
    const openId = fields.FromUserName ?? '';
    const sentAt = new Date(Number(fields.CreateTime ?? 0) * 1000);
    const subject = `wechat:${sha256(`${receipt.connection.connectionId}:${openId}`).slice(0, 32)}`;
    const base = { channel: 'wechat', provider: 'wechat-official-account', connectionId: receipt.connection.connectionId, receiptId: receipt.receiptId, aiAllowed: false };

    if (fields.MsgType === 'event') {
      if (fields.Event === 'subscribe' || fields.Event === 'unsubscribe') {
        yield {
          type: 'comm.consent.changed',
          occurredAt: receipt.receivedAt,
          providerTime: sentAt,
          subject,
          data: { ...base, contactPoint: { channel: 'wechat', appId, openId }, status: fields.Event === 'subscribe' ? 'opted_in' : 'opted_out', purpose: 'all', evidence: { event: fields.Event } },
        };
      }
      return;
    }

    yield {
      type: 'comm.message.received',
      occurredAt: receipt.receivedAt,
      providerTime: sentAt,
      subject,
      data: {
        ...base,
        direction: 'inbound',
        messageId: fields.MsgId ?? null,
        kind: fields.MsgType ?? 'unknown',
        text: fields.MsgType === 'text' ? (fields.Content ?? '') : '',
        mediaId: fields.MediaId ?? null,
        from: { openId, appId },
        serviceWindowExpiresAt: new Date(sentAt.getTime() + WECHAT_SERVICE_WINDOW_MS).toISOString(),
      },
    };
  },

  disconnect: async () => ({ state: 'disconnected', revokedAt: new Date().toISOString() }),
});

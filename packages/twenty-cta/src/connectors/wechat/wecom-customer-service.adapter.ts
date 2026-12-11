import type { CanonicalEvent, CapabilityDeclaration, ChannelAdapter, ChannelCapability } from '../../contracts/channel-adapter.type.js';
import { resolveCredentialReference } from '../../platform/credentials/credential-reference.js';
import { decryptWechatMessage, parseFlatXml, signatureMatches, wechatSignature } from './wechat-crypto.js';

export const WECOM_CUSTOMER_SERVICE_ADAPTER_KEY = 'wecom-customer-service';

const declare = (capability: ChannelCapability, supported: boolean, setupGuidance?: string): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['CN'],
  accountTypes: ['wecom-enterprise'],
  providerPermissions: supported ? ['WeChat Customer Service app callback with token and EncodingAESKey'] : [],
  scopes: [],
  entitlements: supported ? ['Verified WeCom enterprise with Customer Service accounts; PIPL review before live use'] : [],
  ...(setupGuidance === undefined ? {} : { setupGuidance }),
});

const keyFrom = (settings: Record<string, unknown> | undefined, environment: Record<string, string | undefined>) =>
  typeof settings?.encodingAesKeyRef === 'string' ? resolveCredentialReference(settings.encodingAesKeyRef, environment) : undefined;

// WeChat Customer Service via WeCom (spec §6.8). The callback carries no message, only a signal:
// it becomes integration.sync.requested and a sync job calls kf/sync_msg (wecom-kf-sync.ts).
export const createWecomCustomerServiceAdapter = ({ environment = process.env }: { environment?: Record<string, string | undefined> } = {}): ChannelAdapter => ({
  manifest: {
    adapterKey: WECOM_CUSTOMER_SERVICE_ADAPTER_KEY,
    manifestVersion: '1',
    displayName: 'WeChat Customer Service (WeCom)',
    documentationUrls: ['https://developer.work.weixin.qq.com/document/path/94670', 'https://developer.work.weixin.qq.com/document/path/94677'],
    capabilities: [
      declare('receive', true, 'Callback verified; message pull via kf/sync_msg runs once a corp secret and access token exist.'),
      declare('sync_history', true),
      declare('send', false, 'kf/send_msg needs the enterprise, a Customer Service account and current service-window rules.'),
    ],
  },
  acknowledgement: { contentType: 'text/plain', body: 'success' },

  probe: async () => ({ state: 'verification_pending', checkedAt: new Date().toISOString(), details: { live: false } }),

  // WeCom's URL check sends an encrypted echostr signed with msg_signature; the reply is its plaintext.
  verifySubscription: async ({ query, verifyToken, settings }) => {
    try {
      const key = keyFrom(settings, environment);
      if (verifyToken === undefined || key === undefined) return { status: 403, body: 'forbidden' };
      if (!signatureMatches(query.msg_signature, wechatSignature(verifyToken, query.timestamp ?? '', query.nonce ?? '', query.echostr ?? ''))) return { status: 403, body: 'forbidden' };
      const { message, receiverId } = decryptWechatMessage(key, query.echostr ?? '');
      return receiverId === settings?.corpId ? { status: 200, body: message } : { status: 403, body: 'forbidden' };
    } catch {
      return { status: 403, body: 'forbidden' };
    }
  },

  acceptWebhook: async ({ webhookSecret, query, settings, rawBody }) => {
    let key: string | undefined;
    try {
      key = keyFrom(settings, environment);
    } catch {
      key = undefined;
    }
    if (webhookSecret === undefined || key === undefined || typeof settings.corpId !== 'string') return { outcome: 'rejected', reason: 'missing_credentials' };

    const outer = parseFlatXml(rawBody.toString('utf8'));
    if (outer?.Encrypt === undefined) return { outcome: 'rejected', reason: 'malformed_payload' };
    if (!signatureMatches(query.msg_signature, wechatSignature(webhookSecret, query.timestamp ?? '', query.nonce ?? '', outer.Encrypt))) return { outcome: 'rejected', reason: 'invalid_signature' };

    try {
      const { message, receiverId } = decryptWechatMessage(key, outer.Encrypt);
      const inner = parseFlatXml(message);
      if (receiverId !== settings.corpId || inner === undefined) return { outcome: 'rejected', reason: 'invalid_signature' };
      return { outcome: 'accepted', dedupeKey: `kf:${inner.OpenKfId ?? ''}:${inner.Token ?? inner.CreateTime ?? ''}`, dedupeBasis: 'semantic', providerEventType: `wecom.${inner.Event ?? 'unknown'}`, providerTime: undefined };
    } catch {
      return { outcome: 'rejected', reason: 'invalid_signature' };
    }
  },

  async *normalize(receipt): AsyncIterable<CanonicalEvent> {
    const key = keyFrom(receipt.settings, environment);
    const outer = parseFlatXml(receipt.rawBody.toString('utf8'));
    if (key === undefined || outer?.Encrypt === undefined) throw new Error('WeCom receipt cannot be opened');

    const inner = parseFlatXml(decryptWechatMessage(key, outer.Encrypt).message) ?? {};
    if (inner.Event !== 'kf_msg_or_event') return;

    yield {
      type: 'integration.sync.requested',
      occurredAt: receipt.receivedAt,
      providerTime: undefined,
      subject: `wecom-kf:${receipt.connection.connectionId}`,
      data: { channel: 'wechat', provider: 'wecom-customer-service', connectionId: receipt.connection.connectionId, openKfId: inner.OpenKfId ?? null, syncToken: inner.Token ?? null },
    };
  },

  disconnect: async () => ({ state: 'disconnected', revokedAt: new Date().toISOString() }),
});

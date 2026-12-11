import { createHash, createVerify } from 'node:crypto';

import type { CanonicalEvent, CapabilityDeclaration, ChannelAdapter, ChannelCapability } from '../../contracts/channel-adapter.type.js';
import { SES_EVENTS_ADAPTER_KEY } from '../../outbound/email/ses.provider.js';

type SnsMessage = {
  Type: string;
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
};

export type SesEventsAdapterOptions = {
  fetchCertificate?: (url: string) => Promise<string>;
  confirmSubscription?: (url: string) => Promise<void>;
};

const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;

export const isTrustedSnsUrl = (value: string | undefined, pathSuffix?: string): boolean => {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && SNS_HOST.test(url.hostname) && (pathSuffix === undefined || url.pathname.endsWith(pathSuffix));
  } catch {
    return false;
  }
};

// Amazon SNS message signature, versions 1 (SHA1) and 2 (SHA256), over the documented field list.
export const snsStringToSign = (message: SnsMessage): string => {
  const fields = message.Type === 'Notification'
    ? ['Message', 'MessageId', ...(message.Subject === undefined ? [] : ['Subject']), 'Timestamp', 'TopicArn', 'Type']
    : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];

  return fields.map((field) => `${field}\n${String(message[field as keyof SnsMessage] ?? '')}\n`).join('');
};

const parseSns = (rawBody: Buffer): SnsMessage | undefined => {
  try {
    const parsed = JSON.parse(rawBody.toString('utf8')) as Partial<SnsMessage>;
    return typeof parsed.Type === 'string' && typeof parsed.MessageId === 'string' && typeof parsed.TopicArn === 'string' && typeof parsed.Signature === 'string'
      ? (parsed as SnsMessage)
      : undefined;
  } catch {
    return undefined;
  }
};

const declare = (capability: ChannelCapability, supported: boolean): CapabilityDeclaration => ({
  capability,
  supported,
  regions: ['ap-south-1', 'global'],
  accountTypes: ['aws-ses'],
  providerPermissions: supported ? ['SES configuration set event destination to an SNS topic with an HTTPS subscription'] : [],
  scopes: [],
  entitlements: supported ? ['SES production access in the sending region'] : [],
});

type SesEvent = {
  eventType?: string;
  notificationType?: string;
  mail?: { messageId?: string };
  bounce?: { bounceType?: string; bounceSubType?: string; bouncedRecipients?: { emailAddress?: string; diagnosticCode?: string }[] };
  complaint?: { complainedRecipients?: { emailAddress?: string }[]; complaintFeedbackType?: string };
};

const STATUS_BY_TYPE: Record<string, string> = {
  Send: 'sent', Delivery: 'delivered', Bounce: 'bounced', Complaint: 'complained', Reject: 'rejected', DeliveryDelay: 'delayed', RenderingFailure: 'failed',
};

// SES delivery feedback (spec §6.3): bounce, complaint and delivery events published by a
// configuration set to SNS, posted to the CTA ingress. Only the subscribed topic is accepted.
export const createSesEventsAdapter = ({
  fetchCertificate = async (url) => (await fetch(url, { signal: AbortSignal.timeout(10_000) })).text(),
  confirmSubscription = async (url) => void (await fetch(url, { signal: AbortSignal.timeout(10_000) })),
}: SesEventsAdapterOptions = {}): ChannelAdapter => {
  const certificates = new Map<string, Promise<string>>();

  return {
    manifest: {
      adapterKey: SES_EVENTS_ADAPTER_KEY,
      manifestVersion: '1',
      displayName: 'Email feedback (Amazon SES via SNS)',
      documentationUrls: ['https://docs.aws.amazon.com/ses/latest/dg/event-publishing-retrieving-sns-contents.html', 'https://docs.aws.amazon.com/sns/latest/dg/sns-verify-signature-of-message.html'],
      capabilities: [declare('show_receipts', true), declare('receive', false)],
    },

    probe: async () => ({ state: 'verification_pending', checkedAt: new Date().toISOString(), details: { live: false } }),

    acceptWebhook: async ({ settings, rawBody }) => {
      const message = parseSns(rawBody);
      const topicArn = typeof settings.topicArn === 'string' ? settings.topicArn : undefined;

      if (topicArn === undefined) return { outcome: 'rejected', reason: 'missing_credentials' };
      if (message === undefined || message.TopicArn !== topicArn) return { outcome: 'rejected', reason: 'malformed_payload' };
      if (!isTrustedSnsUrl(message.SigningCertURL, '.pem') || !['1', '2'].includes(message.SignatureVersion)) return { outcome: 'rejected', reason: 'invalid_signature' };

      let certificate: string;
      try {
        const pending = certificates.get(message.SigningCertURL) ?? fetchCertificate(message.SigningCertURL);
        certificates.set(message.SigningCertURL, pending);
        certificate = await pending;
      } catch {
        certificates.delete(message.SigningCertURL);
        return { outcome: 'rejected', reason: 'invalid_signature' };
      }

      const verifier = createVerify(message.SignatureVersion === '1' ? 'RSA-SHA1' : 'RSA-SHA256').update(snsStringToSign(message));
      if (!verifier.verify(certificate, message.Signature, 'base64')) return { outcome: 'rejected', reason: 'invalid_signature' };

      const timestamp = new Date(message.Timestamp);
      return { outcome: 'accepted', dedupeKey: `sns:${message.MessageId}`, dedupeBasis: 'provider_event_id', providerEventType: `sns.${message.Type}`, providerTime: Number.isNaN(timestamp.getTime()) ? undefined : timestamp };
    },

    async *normalize(receipt): AsyncIterable<CanonicalEvent> {
      const message = parseSns(receipt.rawBody) as SnsMessage;

      if (message.Type === 'SubscriptionConfirmation') {
        if (isTrustedSnsUrl(message.SubscribeURL)) await confirmSubscription(message.SubscribeURL as string);
        return;
      }
      if (message.Type !== 'Notification') return;

      const event = JSON.parse(message.Message) as SesEvent;
      const type = event.eventType ?? event.notificationType ?? 'Unknown';
      const providerMessageId = event.mail?.messageId ?? null;
      const permanent = type === 'Bounce' && event.bounce?.bounceType === 'Permanent';
      // Transient bounces are retried by SES; only permanent bounces and complaints suppress.
      const suppress = [
        ...(permanent ? (event.bounce?.bouncedRecipients ?? []).map((recipient) => ({ email: recipient.emailAddress, reason: 'hard_bounce' })) : []),
        ...(type === 'Complaint' ? (event.complaint?.complainedRecipients ?? []).map((recipient) => ({ email: recipient.emailAddress, reason: 'complaint' })) : []),
      ].filter((entry): entry is { email: string; reason: string } => typeof entry.email === 'string');

      yield {
        type: 'comm.delivery.changed',
        occurredAt: receipt.receivedAt,
        providerTime: receipt.providerTime,
        subject: `email:${createHash('sha256').update(`${receipt.connection.connectionId}:${providerMessageId ?? message.MessageId}`).digest('hex').slice(0, 32)}`,
        data: {
          channel: 'email',
          provider: 'ses',
          direction: 'outbound',
          connectionId: receipt.connection.connectionId,
          receiptId: receipt.receiptId,
          providerMessageId,
          status: STATUS_BY_TYPE[type] ?? 'unknown',
          providerEventType: type,
          bounceType: event.bounce?.bounceType ?? null,
          bounceSubType: event.bounce?.bounceSubType ?? null,
          suppress,
        },
      };
    },

    disconnect: async () => ({ state: 'disconnected', revokedAt: new Date().toISOString() }),
  };
};

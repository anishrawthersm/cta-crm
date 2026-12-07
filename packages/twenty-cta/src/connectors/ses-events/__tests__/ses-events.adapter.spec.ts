import { createSign, generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import type { CanonicalEvent, ChannelAdapter } from '../../../contracts/channel-adapter.type.js';
import { createSesEventsAdapter, snsStringToSign } from '../ses-events.adapter.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const CERT_URL = 'https://sns.ap-south-1.amazonaws.com/SimpleNotificationService-test.pem';
const TOPIC = 'arn:aws:sns:ap-south-1:123456789012:cta-ses-events';
const connection = { connectionId: 'aaaaaaaa-0000-4000-8000-0000000000f1', workspaceId: '11111111-1111-4111-8111-111111111111', adapterKey: 'ses-events' };

const signed = (fields: Record<string, string>, version = '2') => {
  const message = { SignatureVersion: version, SigningCertURL: CERT_URL, Timestamp: '2026-12-07T06:00:00.000Z', TopicArn: TOPIC, ...fields } as never;
  const signature = createSign(version === '1' ? 'RSA-SHA1' : 'RSA-SHA256').update(snsStringToSign(message)).sign(privateKey, 'base64');
  return Buffer.from(JSON.stringify({ ...(message as object), Signature: signature }));
};

const notification = (sesEvent: object, id = 'sns-1') => signed({ Type: 'Notification', MessageId: id, Message: JSON.stringify(sesEvent) });

const adapter = (confirmed: string[] = []) =>
  createSesEventsAdapter({ fetchCertificate: async () => publicKey.export({ type: 'spki', format: 'pem' }).toString(), confirmSubscription: async (url) => void confirmed.push(url) });

const accept = (instance: ChannelAdapter, rawBody: Buffer, topicArn = TOPIC) =>
  instance.acceptWebhook({ connection, webhookSecret: undefined, headers: {}, query: {}, settings: { topicArn }, rawBody, receivedAt: new Date() });

const normalize = async (instance: ChannelAdapter, rawBody: Buffer) => {
  const events: CanonicalEvent[] = [];
  for await (const event of instance.normalize({ receiptId: 'r1', connection, rawBody, receivedAt: new Date(), providerTime: undefined })) events.push(event);
  return events;
};

describe('SES events adapter (SNS)', () => {
  it('accepts a correctly signed notification for the subscribed topic, deduped by SNS message ID', async () => {
    expect(await accept(adapter(), notification({ eventType: 'Delivery', mail: { messageId: 'ses-1' } }))).toMatchObject({ outcome: 'accepted', dedupeKey: 'sns:sns-1' });
    expect(await accept(adapter(), signed({ Type: 'Notification', MessageId: 'v1', Message: '{}' }, '1'))).toMatchObject({ outcome: 'accepted' });
  });

  it('rejects tampering, another topic and an untrusted certificate host', async () => {
    const body = JSON.parse(notification({ eventType: 'Delivery' }).toString());

    expect(await accept(adapter(), Buffer.from(JSON.stringify({ ...body, Message: '{"eventType":"Bounce"}' })))).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(await accept(adapter(), notification({}), 'arn:aws:sns:ap-south-1:999:other')).toEqual({ outcome: 'rejected', reason: 'malformed_payload' });
    expect(await accept(adapter(), Buffer.from(JSON.stringify({ ...body, SigningCertURL: 'https://sns.evil.example.com/x.pem' })))).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
  });

  it('turns a permanent bounce and a complaint into suppressions, but not a transient bounce', async () => {
    const [bounce] = await normalize(adapter(), notification({ eventType: 'Bounce', mail: { messageId: 'ses-1' }, bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'gone@example.com' }] } }));
    const [complaint] = await normalize(adapter(), notification({ eventType: 'Complaint', mail: { messageId: 'ses-2' }, complaint: { complainedRecipients: [{ emailAddress: 'angry@example.com' }] } }));
    const [transient] = await normalize(adapter(), notification({ eventType: 'Bounce', mail: { messageId: 'ses-3' }, bounce: { bounceType: 'Transient', bouncedRecipients: [{ emailAddress: 'full@example.com' }] } }));

    expect(bounce).toMatchObject({ type: 'comm.delivery.changed', data: { status: 'bounced', providerMessageId: 'ses-1', suppress: [{ email: 'gone@example.com', reason: 'hard_bounce' }] } });
    expect(bounce?.subject).not.toContain('@');
    expect(complaint?.data.suppress).toEqual([{ email: 'angry@example.com', reason: 'complaint' }]);
    expect(transient?.data.suppress).toEqual([]);
  });

  it('confirms an SNS subscription only through an AWS SubscribeURL', async () => {
    const confirmed: string[] = [];
    const confirmation = signed({ Type: 'SubscriptionConfirmation', MessageId: 'c1', Message: 'confirm', Token: 'tok', SubscribeURL: 'https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription&Token=tok' });

    expect(await accept(adapter(confirmed), confirmation)).toMatchObject({ outcome: 'accepted' });
    expect(await normalize(adapter(confirmed), confirmation)).toEqual([]);
    expect(confirmed).toEqual(['https://sns.ap-south-1.amazonaws.com/?Action=ConfirmSubscription&Token=tok']);
  });
});

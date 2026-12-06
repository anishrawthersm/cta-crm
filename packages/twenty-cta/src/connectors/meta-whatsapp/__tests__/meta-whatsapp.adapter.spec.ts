import { describe, expect, it } from 'vitest';

import type { CanonicalEvent } from '../../../contracts/channel-adapter.type.js';
import { detectConsentKeyword } from '../../messaging/consent-keywords.js';
import { createMetaWhatsappAdapter, signMetaPayload } from '../meta-whatsapp.adapter.js';
import { whatsappPayload } from './whatsapp-fixtures.js';

const SECRET = 'synthetic-app-secret';
const connection = { connectionId: '7d7e6f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6', workspaceId: '11111111-1111-4111-8111-111111111111', adapterKey: 'meta-whatsapp' };
const adapter = createMetaWhatsappAdapter();

const accept = (rawBody: Buffer, signature: string, secret: string | undefined = SECRET) =>
  adapter.acceptWebhook({ connection, webhookSecret: secret, headers: { 'x-hub-signature-256': signature }, query: {}, settings: {}, rawBody, receivedAt: new Date() });

const normalize = async (rawBody: Buffer) => {
  const events: CanonicalEvent[] = [];
  for await (const event of adapter.normalize({ receiptId: 'r-1', connection, rawBody, receivedAt: new Date(), providerTime: undefined })) {
    events.push(event);
  }
  return events;
};

describe('consent keywords', () => {
  it('treats only a bare keyword as opt-out or opt-in', () => {
    expect(detectConsentKeyword(' STOP ')).toBe('opted_out');
    expect(detectConsentKeyword('Unsubscribe.')).toBe('opted_out');
    expect(detectConsentKeyword('start')).toBe('opted_in');
    expect(detectConsentKeyword('yes, please quote')).toBeUndefined();
    expect(detectConsentKeyword('please stop sending prices')).toBeUndefined();
  });
});

describe('Meta WhatsApp adapter', () => {
  it('answers the subscription challenge only with the right verify token', async () => {
    const query = { 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '1158201444' };

    expect(await adapter.verifySubscription?.({ connection, query, verifyToken: 'verify-me' })).toEqual({ status: 200, body: '1158201444' });
    expect(await adapter.verifySubscription?.({ connection, query, verifyToken: 'other' })).toEqual({ status: 403, body: 'forbidden' });
    expect(await adapter.verifySubscription?.({ connection, query, verifyToken: undefined })).toEqual({ status: 403, body: 'forbidden' });
  });

  it('verifies the signature over raw bytes and dedupes on message and status IDs', async () => {
    const rawBody = whatsappPayload();
    const accepted = await accept(rawBody, signMetaPayload(SECRET, rawBody));
    const reordered = whatsappPayload();

    expect(accepted).toMatchObject({ outcome: 'accepted', dedupeBasis: 'provider_event_id' });
    expect(await accept(reordered, signMetaPayload(SECRET, reordered))).toEqual(accepted);
    expect(await accept(rawBody, signMetaPayload('attacker', rawBody))).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(
      await adapter.acceptWebhook({ connection, webhookSecret: undefined, headers: { 'x-hub-signature-256': signMetaPayload(SECRET, rawBody) }, query: {}, settings: {}, rawBody, receivedAt: new Date() }),
    ).toEqual({ outcome: 'rejected', reason: 'missing_credentials' });
    const junk = Buffer.from('{"object":"page"}');
    expect(await accept(junk, signMetaPayload(SECRET, junk))).toEqual({ outcome: 'rejected', reason: 'malformed_payload' });
  });

  it('normalizes a message with its 24-hour service window and an opaque subject', async () => {
    const [event] = await normalize(whatsappPayload());

    expect(event).toMatchObject({
      type: 'comm.message.received',
      data: {
        channel: 'whatsapp',
        providerMessageId: 'wamid.1',
        from: { waId: '4915100000000', name: 'Lena' },
        text: 'Need 500 kg Bacopa extract CIF Hamburg',
        serviceWindowExpiresAt: '2026-12-07T07:00:00.000Z',
      },
    });
    expect(event?.subject).toMatch(/^whatsapp:[0-9a-f]{32}$/);
    expect(event?.subject).not.toContain('4915100000000');
  });

  it('emits a consent change for STOP and delivery events for statuses', async () => {
    const events = await normalize(
      whatsappPayload({
        messages: [{ id: 'wamid.2', from: '4915100000000', timestamp: '1796540400', type: 'text', text: { body: 'STOP' } }],
        statuses: [{ id: 'wamid.out-1', status: 'failed', timestamp: '1796540500', recipient_id: '4915100000000', errors: [{ code: 131047, title: 'Re-engagement message' }] }],
      }),
    );

    expect(events.map((event) => event.type)).toEqual(['comm.message.received', 'comm.consent.changed', 'comm.delivery.changed']);
    expect(events[1]?.data).toMatchObject({ status: 'opted_out', contactPoint: { channel: 'whatsapp', waId: '4915100000000' } });
    expect(events[2]?.data).toMatchObject({ providerMessageId: 'wamid.out-1', status: 'failed', providerErrors: [{ code: 131047 }] });
  });
});

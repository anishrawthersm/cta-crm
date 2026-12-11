import { describe, expect, it } from 'vitest';

import type { FetchLike } from '../../email/email-provider.type.js';
import { createExotelSmsSender } from '../exotel-sms.sender.js';
import { nextPromotionalWindow } from '../message-dispatch.service.js';
import { createMessagingProviderForConnection } from '../messaging-provider-factory.js';
import { createTwilioSmsSender } from '../twilio-sms.sender.js';
import { createWhatsAppCloudSender } from '../whatsapp-cloud.sender.js';

const recordingFetch = (status: number, body: unknown, headers: Record<string, string> = {}) => {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: init.body });
    return { status, headers: { get: (name: string) => headers[name.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
  };
  return { fetchImpl, calls };
};

describe('WhatsApp and SMS senders', () => {
  it('sends a WhatsApp template with body parameters and reads the message ID', async () => {
    const { fetchImpl, calls } = recordingFetch(200, { messages: [{ id: 'wamid.1' }] });
    const sender = createWhatsAppCloudSender({ phoneNumberId: '1098', accessToken: 'token-1', apiVersion: 'v21.0' }, fetchImpl);

    expect(await sender.send({ logicalSendId: 's1', to: '+919876543210', template: { name: 'quote_ready', language: 'en', parameters: ['Q-17'] } })).toEqual({ outcome: 'provider_accepted', providerMessageId: 'wamid.1' });
    expect(calls[0]?.url).toBe('https://graph.facebook.com/v21.0/1098/messages');
    expect(calls[0]?.headers.authorization).toBe('Bearer token-1');
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
      messaging_product: 'whatsapp',
      to: '919876543210',
      type: 'template',
      template: { name: 'quote_ready', language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Q-17' }] }] },
    });
  });

  it('maps provider answers: 400 rejected, 429 retry with delay, 500 and garbled answers unknown', async () => {
    const send = (status: number, body: unknown, headers?: Record<string, string>) =>
      createWhatsAppCloudSender({ phoneNumberId: '1', accessToken: 't' }, recordingFetch(status, body, headers).fetchImpl).send({ logicalSendId: 's', to: '+14155550100', text: 'Hi' });

    expect(await send(400, {})).toEqual({ outcome: 'definitively_rejected', providerCode: 'whatsapp_400' });
    expect(await send(429, {}, { 'retry-after': '30' })).toEqual({ outcome: 'retryable', providerCode: 'whatsapp_429', retryAfterSeconds: 30 });
    expect(await send(500, {})).toEqual({ outcome: 'acceptance_unknown', providerCode: 'whatsapp_500' });
    expect(await send(200, 'not json')).toEqual({ outcome: 'acceptance_unknown', providerCode: 'whatsapp_unreadable_response' });
  });

  it('sends Twilio SMS as a form with basic auth and an idempotency key', async () => {
    const { fetchImpl, calls } = recordingFetch(201, { sid: 'SM1' });
    const sender = createTwilioSmsSender({ accountSid: 'AC1', authToken: 'secret', messagingServiceSid: 'MG1' }, fetchImpl);

    expect(await sender.send({ logicalSendId: 'quote:1', to: '+14155550100', text: 'Your quote is ready' })).toEqual({ outcome: 'provider_accepted', providerMessageId: 'SM1' });
    expect(calls[0]?.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
    expect(calls[0]?.headers.authorization).toBe(`Basic ${Buffer.from('AC1:secret').toString('base64')}`);
    expect(calls[0]?.headers['idempotency-key']).toBe('quote:1');
    expect(Object.fromEntries(new URLSearchParams(calls[0]?.body))).toEqual({ To: '+14155550100', Body: 'Your quote is ready', MessagingServiceSid: 'MG1' });
  });

  it('sends Exotel SMS with the DLT entity and template IDs', async () => {
    const { fetchImpl, calls } = recordingFetch(200, { SMSMessage: { Sid: 'ex-1' } });
    const sender = createExotelSmsSender({ subdomain: 'api.exotel.com', accountSid: 'cta1', apiKey: 'key', apiToken: 'tok', senderId: 'CTAIND', dltEntityId: '1101000000000000001' }, fetchImpl);

    expect(await sender.send({ logicalSendId: 's', to: '+919876543210', text: 'Dispatch today', dltTemplateId: '1107000000000000002' })).toEqual({ outcome: 'provider_accepted', providerMessageId: 'ex-1' });
    expect(calls[0]?.url).toBe('https://api.exotel.com/v1/Accounts/cta1/Sms/send.json');
    expect(Object.fromEntries(new URLSearchParams(calls[0]?.body))).toMatchObject({ From: 'CTAIND', To: '+919876543210', DltEntityId: '1101000000000000001', DltTemplateId: '1107000000000000002' });
  });

  it('builds senders from connection settings and a credential reference only', () => {
    const environment = { CTA_TEST_SECRET: 'resolved' };
    expect(createMessagingProviderForConnection({ adapterKey: 'whatsapp-cloud-send', credentialRef: 'env:CTA_TEST_SECRET', settings: { phoneNumberId: '1' } }, environment).channel).toBe('whatsapp');
    expect(() => createMessagingProviderForConnection({ adapterKey: 'sms-twilio-send', credentialRef: 'env:CTA_TEST_SECRET', settings: { accountSid: 'AC1' } }, environment)).toThrow('from or messagingServiceSid');
    expect(() => createMessagingProviderForConnection({ adapterKey: 'sms-exotel-send', credentialRef: null, settings: {} }, environment)).toThrow('credential reference');
  });

  it('knows the promotional hours for Indian numbers (10:00 to 21:00 IST)', () => {
    expect(nextPromotionalWindow(new Date('2026-12-11T06:00:00Z'))).toBeUndefined();
    expect(nextPromotionalWindow(new Date('2026-12-11T16:00:00Z'))?.toISOString()).toBe('2026-12-12T04:30:00.000Z');
    expect(nextPromotionalWindow(new Date('2026-12-11T02:00:00Z'))?.toISOString()).toBe('2026-12-11T04:30:00.000Z');
  });
});

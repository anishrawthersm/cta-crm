import { describe, expect, it } from 'vitest';

import type { CanonicalEvent } from '../../../contracts/channel-adapter.type.js';
import { createTwilioMessagingAdapter, signTwilioRequest } from '../twilio-messaging.adapter.js';

const AUTH_TOKEN = 'synthetic-auth-token';
const URL = 'https://ingress.example.com/ingress/v1/connections/7d7e6f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6/webhook';
const SETTINGS = { publicWebhookUrl: URL, accountSid: 'AC-test' };
const connection = { connectionId: '7d7e6f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6', workspaceId: '11111111-1111-4111-8111-111111111111', adapterKey: 'twilio-messaging' };
const adapter = createTwilioMessagingAdapter();

const form = (params: Record<string, string>) => Buffer.from(new URLSearchParams(params).toString());
const inbound = { MessageSid: 'SM1', AccountSid: 'AC-test', From: '+15550100', To: '+15550199', Body: 'Need 200 kg moringa', NumMedia: '0' };

const accept = (params: Record<string, string>, signature = signTwilioRequest(AUTH_TOKEN, URL, params), settings: Record<string, unknown> = SETTINGS) =>
  adapter.acceptWebhook({ connection, webhookSecret: AUTH_TOKEN, headers: { 'x-twilio-signature': signature }, query: {}, settings, rawBody: form(params), receivedAt: new Date() });

const normalize = async (params: Record<string, string>) => {
  const events: CanonicalEvent[] = [];
  for await (const event of adapter.normalize({ receiptId: 'r', connection, rawBody: form(params), receivedAt: new Date('2026-12-06T10:00:00Z'), providerTime: undefined })) {
    events.push(event);
  }
  return events;
};

describe('Twilio messaging adapter', () => {
  it('matches Twilio\'s documented signature algorithm', () => {
    // Example from Twilio's request validation documentation.
    expect(
      signTwilioRequest('12345', 'https://mycompany.com/myapp.php?foo=1&bar=2', { CallSid: 'CA1234567890ABCDE', Caller: '+12349013030', Digits: '1234', From: '+12349013030', To: '+18005551212' }),
    ).toBe('0/KCTR6DLpKmkAf8muzZqo1nDgQ=');
  });

  it('accepts signed inbound messages and status callbacks with distinct dedupe keys', async () => {
    expect(await accept(inbound)).toMatchObject({ outcome: 'accepted', dedupeKey: 'sms:SM1', providerEventType: 'sms.received' });
    expect(await accept({ MessageSid: 'SM9', AccountSid: 'AC-test', MessageStatus: 'delivered', To: '+15550100' })).toMatchObject({ dedupeKey: 'status:SM9:delivered' });
  });

  it('rejects forged requests, other accounts and connections without a public URL', async () => {
    expect(await accept(inbound, 'forged')).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(await accept({ ...inbound, AccountSid: 'AC-other' })).toEqual({ outcome: 'rejected', reason: 'malformed_payload' });
    expect(await accept(inbound, undefined, {})).toEqual({ outcome: 'rejected', reason: 'missing_credentials' });
  });

  it('normalizes messages, STOP replies and delivery statuses', async () => {
    expect((await normalize(inbound))[0]).toMatchObject({ type: 'comm.message.received', data: { channel: 'sms', text: 'Need 200 kg moringa', from: { phone: '+15550100' } } });
    expect((await normalize({ ...inbound, Body: 'STOP' })).map((event) => [event.type, event.data.status])).toEqual([
      ['comm.message.received', undefined],
      ['comm.consent.changed', 'opted_out'],
    ]);
    expect((await normalize({ MessageSid: 'SM9', MessageStatus: 'undelivered', ErrorCode: '30003', To: '+15550100' }))[0]).toMatchObject({
      type: 'comm.delivery.changed',
      data: { status: 'undelivered', providerErrorCode: '30003' },
    });
  });
});

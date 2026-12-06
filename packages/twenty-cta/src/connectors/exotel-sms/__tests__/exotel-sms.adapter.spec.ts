import { describe, expect, it } from 'vitest';

import type { CanonicalEvent } from '../../../contracts/channel-adapter.type.js';
import { createExotelSmsAdapter } from '../exotel-sms.adapter.js';

const TOKEN = 'synthetic-callback-token';
const connection = { connectionId: '7d7e6f0a-1b2c-4d3e-8f90-a1b2c3d4e5f6', workspaceId: '11111111-1111-4111-8111-111111111111', adapterKey: 'exotel-sms' };
const adapter = createExotelSmsAdapter();
const form = (params: Record<string, string>) => Buffer.from(new URLSearchParams(params).toString());

const accept = (params: Record<string, string>, token: string | null = TOKEN) =>
  adapter.acceptWebhook({ connection, webhookSecret: TOKEN, headers: {}, query: token === null ? {} : { token }, settings: {}, rawBody: form(params), receivedAt: new Date() });

const normalize = async (params: Record<string, string>) => {
  const events: CanonicalEvent[] = [];
  for await (const event of adapter.normalize({ receiptId: 'r', connection, rawBody: form(params), receivedAt: new Date('2026-12-06T10:00:00Z'), providerTime: undefined })) {
    events.push(event);
  }
  return events;
};

describe('Exotel SMS adapter', () => {
  it('accepts callbacks only with the connection token', async () => {
    expect(await accept({ SmsSid: 'S1', From: '09800000000', To: '08000000000', Body: 'Need rate for 100 kg senna' })).toMatchObject({ outcome: 'accepted', dedupeKey: 'sms:S1' });
    expect(await accept({ SmsSid: 'S1' }, 'wrong')).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(await accept({ SmsSid: 'S1' }, null)).toEqual({ outcome: 'rejected', reason: 'invalid_signature' });
    expect(await accept({ From: 'x' })).toEqual({ outcome: 'rejected', reason: 'malformed_payload' });
    expect(await accept({ SmsSid: 'S2', Status: 'delivered', To: '09800000000' })).toMatchObject({ dedupeKey: 'status:S2:delivered' });
  });

  it('normalizes inbound SMS and STOP replies', async () => {
    const events = await normalize({ SmsSid: 'S3', From: '09800000000', To: '08000000000', Body: 'stop' });

    expect(events.map((event) => [event.type, event.data.status])).toEqual([
      ['comm.message.received', undefined],
      ['comm.consent.changed', 'opted_out'],
    ]);
    expect(events[0]?.data).toMatchObject({ channel: 'sms', provider: 'exotel', from: { phone: '09800000000' } });
  });

  it('records a DND (NCPR) failure as a marketing opt-out alongside the delivery status', async () => {
    const events = await normalize({ SmsSid: 'S4', Status: 'failed-dnd', DetailedStatus: 'DND', DetailedStatusCode: '20023', To: '09800000000' });

    expect(events.map((event) => event.type)).toEqual(['comm.delivery.changed', 'comm.consent.changed']);
    expect(events[1]?.data).toMatchObject({ status: 'opted_out', purpose: 'marketing', contactPoint: { phone: '09800000000' } });
  });
});

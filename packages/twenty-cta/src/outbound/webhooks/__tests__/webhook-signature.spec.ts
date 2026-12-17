import { describe, expect, it } from 'vitest';

import { createEventEnvelope } from '../../../contracts/event-envelope.js';
import { checkWebhookUrl, eventTypeMatches, webhookPayload } from '../webhook.service.js';
import { signWebhook, verifyWebhook, webhookHeaders } from '../webhook-signature.js';

const NOW = new Date('2026-12-11T10:00:00Z');
const TIMESTAMP = Math.floor(NOW.getTime() / 1000);

describe('webhook signatures and payloads', () => {
  it('signs in the Standard Webhooks format and verifies with the reference receiver', () => {
    const headers = webhookHeaders(['secret-a'], 'evt-1', TIMESTAMP, '{"a":1}', '1');

    expect(headers['webhook-signature']).toBe(signWebhook('secret-a', 'evt-1', TIMESTAMP, '{"a":1}'));
    expect(headers['webhook-signature']?.startsWith('v1,')).toBe(true);
    expect(verifyWebhook('secret-a', headers, '{"a":1}', NOW)).toBe(true);
    expect(verifyWebhook('secret-a', headers, '{"a":2}', NOW)).toBe(false);
    expect(verifyWebhook('secret-b', headers, '{"a":1}', NOW)).toBe(false);
    expect(verifyWebhook('secret-a', headers, '{"a":1}', new Date(NOW.getTime() + 301_000))).toBe(false);
  });

  it('carries both signatures during a rotation so either secret verifies', () => {
    const headers = webhookHeaders(['new-secret', 'old-secret'], 'evt-2', TIMESTAMP, '{}', '1');

    expect(verifyWebhook('new-secret', headers, '{}', NOW)).toBe(true);
    expect(verifyWebhook('old-secret', headers, '{}', NOW)).toBe(true);
  });

  it('matches exact types, prefixes and the wildcard', () => {
    expect(eventTypeMatches(['comm.delivery.*'], 'comm.delivery.changed')).toBe(true);
    expect(eventTypeMatches(['comm.delivery.*'], 'comm.message.received')).toBe(false);
    expect(eventTypeMatches(['comm.consent.changed'], 'comm.consent.changed')).toBe(true);
    expect(eventTypeMatches(['*'], 'comm.message.received')).toBe(true);
  });

  it('leaves message content and addresses out unless the subscription may see them', () => {
    const envelope = createEventEnvelope({
      id: '0b6e4f62-1a8c-4f3e-9e0f-5d8b2a7c9e11', source: '/test', type: 'comm.message.received', time: NOW.toISOString(),
      tenantid: '11111111-1111-4111-8111-111111111111', correlationid: 'c',
      data: { channel: 'email', messageId: '<m1>', subject: 'RFQ', text: 'Need 500 kg', from: { address: 'buyer@example.com' }, nested: [{ body: 'x', ok: 1 }] },
    });

    expect(webhookPayload(envelope, false).data).toEqual({ channel: 'email', messageId: '<m1>', nested: [{ ok: 1 }] });
    expect(webhookPayload(envelope, true).data).toMatchObject({ text: 'Need 500 kg' });
  });

  it('leaves the contact and enquiry of a captured website lead out as well', () => {
    const envelope = createEventEnvelope({
      id: '0b6e4f62-1a8c-4f3e-9e0f-5d8b2a7c9e12', source: '/test', type: 'crm.lead.captured', time: NOW.toISOString(),
      tenantid: '11111111-1111-4111-8111-111111111111', correlationid: 'c',
      data: { channel: 'website', submissionId: 's1', contact: { email: 'buyer@example.com' }, enquiry: { message: 'Need 500 kg' } },
    });

    expect(webhookPayload(envelope, false).data).toEqual({ channel: 'website', submissionId: 's1' });
  });

  it('allows only HTTPS without credentials, and honours the host allowlist', () => {
    expect(checkWebhookUrl('https://agents.example/cta', {})).toBeUndefined();
    expect(checkWebhookUrl('http://agents.example/cta', {})).toBe('URL must use HTTPS');
    expect(checkWebhookUrl('https://user:pass@agents.example/cta', {})).toBe('URL must not carry credentials');
    expect(checkWebhookUrl('http://localhost:9000/hook', { CTA_WEBHOOK_ALLOW_INSECURE_LOCAL: 'true' })).toBeUndefined();
    expect(checkWebhookUrl('https://other.example/hook', { CTA_WEBHOOK_ALLOWED_HOSTS: 'agents.example' })).toBe('Host other.example is not in CTA_WEBHOOK_ALLOWED_HOSTS');
  });
});

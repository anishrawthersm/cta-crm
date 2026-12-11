import { describe, expect, it } from 'vitest';

import { buildDailyDigest } from '../daily-digest';
import { digestAsPlainText, parseDigestRecipients, planDigestEmails } from '../digest-email';
import { createCtaEmailQueue } from '../../logic-functions/queue-email-via-cta';

const NOW = new Date('2026-12-11T02:45:00Z');
const digest = buildDailyDigest({ now: NOW, newEnquiries: [], sentQuotations: [], draftQuotations: [{ id: 'q1', name: 'Bacopa 500 kg Hamburg' }] });

describe('daily digest by email', () => {
  it('accepts only CTA mailboxes and drops duplicates', () => {
    expect(parseDigestRecipients(' Anish@CentralTradeAgency.co.in, anish@centraltradeagency.co.in, buyer@example.com, not-an-address, info@centraltradeagency.com ')).toEqual({
      accepted: ['anish@centraltradeagency.co.in', 'info@centraltradeagency.com'],
      refused: ['buyer@example.com', 'not-an-address'],
    });
    expect(parseDigestRecipients(undefined)).toEqual({ accepted: [], refused: [] });
  });

  it('plans one transactional email per recipient per day with a stable send key', () => {
    const plan = planDigestEmails(digest, 'anish@centraltradeagency.co.in', NOW);

    expect(plan.emails).toEqual([
      expect.objectContaining({ logicalSendId: 'digest:2026-12-11:anish@centraltradeagency.co.in', subject: 'CTA daily digest 2026-12-11', purpose: 'transactional' }),
    ]);
    expect(planDigestEmails(digest, 'anish@centraltradeagency.co.in', new Date('2026-12-11T20:00:00Z')).emails[0]?.logicalSendId).toBe(plan.emails[0]?.logicalSendId);
  });

  it('sends plain text without markdown marks', () => {
    const text = digestAsPlainText(digest.markdown);

    expect(text.startsWith('CTA daily digest 2026-12-11')).toBe(true);
    expect(text).toContain('Draft quotations waiting for review (1)');
    expect(text).not.toMatch(/^#/m);
    expect(text).not.toMatch(/^_/m);
  });

  it('queues through the digest sender connection, and reports when the gateway is not configured', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      return new Response(JSON.stringify({ operationId: 'op-1' }), { status: 202 });
    }) as typeof fetch;
    const environment = {
      CTA_INTERNAL_API_URL: 'http://cta-ingress:3010/',
      CTA_INTERNAL_API_TOKEN: 'x'.repeat(40),
      CTA_INTERNAL_WORKSPACE_ID: '11111111-1111-4111-8111-111111111111',
      CTA_SEQUENCE_SENDER_CONNECTION_ID: 'sequence-sender',
      CTA_DIGEST_SENDER_CONNECTION_ID: 'digest-sender',
    };
    const [email] = planDigestEmails(digest, 'anish@centraltradeagency.co.in', NOW).emails;

    expect(await createCtaEmailQueue(environment, fetchImpl, 'CTA_DIGEST_SENDER_CONNECTION_ID')(email as never)).toEqual({ status: 'queued', operationId: 'op-1' });
    expect(calls[0]).toMatchObject({ url: 'http://cta-ingress:3010/internal/v1/messages', body: { connectionId: 'digest-sender', purpose: 'transactional', to: 'anish@centraltradeagency.co.in' } });
    expect(calls[0]?.body).not.toHaveProperty('listId');
    expect(await createCtaEmailQueue({ ...environment, CTA_DIGEST_SENDER_CONNECTION_ID: '' }, fetchImpl, 'CTA_DIGEST_SENDER_CONNECTION_ID')(email as never)).toEqual({
      status: 'unavailable',
      reason: 'send_gateway_not_configured',
    });
  });
});

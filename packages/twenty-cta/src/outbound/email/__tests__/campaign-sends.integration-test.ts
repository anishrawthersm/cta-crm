import { randomBytes, randomUUID } from 'node:crypto';

import { ImapFlow } from 'imapflow';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createEventEnvelope } from '../../../contracts/event-envelope.js';
import { recordConsentEvent } from '../../../domain/consent/consent-ledger.js';
import { nextIstMidnight } from '../../../domain/policy/cta-send-rules.js';
import { recordEmailVerifications } from '../../../domain/policy/email-verification-store.js';
import { addSuppression, listSuppressions } from '../../../domain/suppression/suppression-store.js';
import { createChannelConnection } from '../../../platform/connections/connection-store.js';
import { createPayloadCipher, parseKeyring } from '../../../platform/crypto/payload-cipher.js';
import { withTenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { startTestIngress } from '../../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../../testing/test-database.js';
import { getCampaignReport } from '../campaign-report.js';
import { createDeliveryFeedbackPublisher } from '../delivery-feedback.publisher.js';
import { dispatchDueEmails, enqueueEmail, getDeliveryAttempt } from '../email-dispatch.service.js';
import type { EmailProvider, OutboundEmail } from '../email-provider.type.js';
import { createSmtpEmailProvider } from '../smtp.provider.js';

const pool = createTestPool();
const logger = createSilentLogger();
const cipher = createPayloadCipher(parseKeyring(`t1:${randomBytes(32).toString('base64')}`));
// Made-up CTA-like setup on example domains: info@example.com is the capped sender here.
const RULES = { CTA_OUTBOUND_EMAIL_ENABLED: 'true', CTA_EMAIL_CAPPED_SENDERS: 'info@example.com', CTA_EMAIL_DAILY_EXTERNAL_CAP: '3', CTA_EMAIL_BLOCKED_SENDERS: 'mail@example.com', CTA_EMAIL_INTERNAL_DOMAINS: 'cta.example' };
const NOW = new Date(Date.now() + 60_000);
const NEXT_DAY = new Date(nextIstMidnight(NOW).getTime() + 60_000);

const fakeEsp = () => {
  const sent: OutboundEmail[] = [];
  const provider: EmailProvider = { key: 'fake', kind: 'esp', feedbackAdapterKey: undefined, send: async (message) => (sent.push(message), { outcome: 'provider_accepted', providerMessageId: `msg-${sent.length}` }) };
  return { provider, sent };
};

const createSender = async (fromAddress: string) => {
  const connection = await createChannelConnection(pool, { workspaceId: WORKSPACE_A, adapterKey: 'email-ses', displayName: fromAddress, state: 'connected', credentialRef: 'env:X', settings: { fromAddress } });
  await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query('UPDATE cta.channel_connection SET live_send_enabled = true WHERE id = $1', [connection.id]));
  return connection.id;
};

const send = (connectionId: string, to: string, overrides: Partial<Parameters<typeof enqueueEmail>[2]> = {}) =>
  enqueueEmail(pool, WORKSPACE_A, { logicalSendId: `campaign:c1:${to}:${randomUUID()}`, connectionId, purpose: 'marketing', listId: 'price-list', campaignId: 'c1', to, subject: 'December price list', text: 'Dear buyer, our prices.', ...overrides });

const dispatch = (provider: EmailProvider, now = NOW, environment: Record<string, string> = RULES, publicBaseUrl = 'https://cta.example') =>
  dispatchDueEmails({ pool, workspaceId: WORKSPACE_A, providerFor: () => provider, logger, environment, cipher, publicBaseUrl, now: () => now, batchSize: 50 });

const attempt = (attemptId: string) => getDeliveryAttempt(pool, WORKSPACE_A, attemptId);

const verified = (...emails: string[]) => recordEmailVerifications(pool, WORKSPACE_A, emails.map((email) => ({ email, status: 'valid' as const })));

describe('CTA send rules and campaign sends', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('sends nothing while the send switch is off, even for an approved campaign', async () => {
    const { provider, sent } = fakeEsp();
    const sender = await createSender('info@example.com');
    await verified('b1@example.com');
    const queued = await send(sender, 'b1@example.com');

    await dispatch(provider, NOW, { ...RULES, CTA_OUTBOUND_EMAIL_ENABLED: 'false' });

    expect(sent).toHaveLength(0);
    expect(await attempt(queued.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'outbound_disabled' });
  });

  it('refuses unverified, risky and guessed external addresses with a reason, and never sends from mail@', async () => {
    const { provider, sent } = fakeEsp();
    const info = await createSender('info@example.com');
    const mailbox = await createSender('mail@example.com');
    await recordEmailVerifications(pool, WORKSPACE_A, [
      { email: 'risky@example.com', status: 'risky' },
      { email: 'guess@example.com', status: 'valid', guessed: true },
      { email: 'ok@example.com', status: 'valid' },
    ]);
    const unknown = await send(info, 'nobody@example.com');
    const risky = await send(info, 'risky@example.com');
    const guessed = await send(info, 'guess@example.com');
    const fromMail = await send(mailbox, 'ok@example.com');
    const internal = await send(info, 'anish@cta.example', { purpose: 'service', listId: undefined });

    await dispatch(provider);

    expect(sent.map((message) => message.to)).toEqual(['anish@cta.example']);
    expect(await attempt(unknown.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'recipient_not_verified' });
    expect(await attempt(risky.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'recipient_verification_risky' });
    expect(await attempt(guessed.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'recipient_guessed' });
    expect(await attempt(fromMail.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'sender_not_allowed' });
    expect(await attempt(internal.attemptId)).toMatchObject({ state: 'provider_accepted' });
  });

  it('caps external mail from info@ across every sender connection, and the rest waits for the next India day', async () => {
    const { provider, sent } = fakeEsp();
    const viaEsp = await createSender('info@example.com');
    const viaOther = await createSender('INFO@example.com');
    const sales = await createSender('sales@example.com');
    const recipients = ['b1@example.com', 'b2@example.com', 'b3@example.com', 'b4@example.com', 'b5@example.com'];
    await verified(...recipients);
    const queued = [];
    for (const [index, to] of recipients.entries()) queued.push(await send(index % 2 === 0 ? viaEsp : viaOther, to));
    const fromSales = await send(sales, 'b1@example.com', { logicalSendId: 'sales:1' });
    const internal = await send(viaEsp, 'team@cta.example', { purpose: 'service', listId: undefined });

    await dispatch(provider);

    expect(sent).toHaveLength(5);
    expect(sent.filter((message) => message.from.address.toLowerCase() === 'info@example.com' && message.to.endsWith('@example.com'))).toHaveLength(3);
    expect(await attempt(fromSales.attemptId)).toMatchObject({ state: 'provider_accepted' });
    expect(await attempt(internal.attemptId)).toMatchObject({ state: 'provider_accepted' });
    const waiting = await attempt(queued[3]?.attemptId as string);
    expect(waiting).toMatchObject({ state: 'scheduled', eligibility: { decision: 'deny', reason: 'cta_daily_cap_reached' } });
    const { rows } = await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query("SELECT count(*) AS n FROM cta.delivery_attempt WHERE next_attempt_at = $1 AND state = 'scheduled'", [nextIstMidnight(NOW)]));
    expect(Number(rows[0].n)).toBe(2);
    expect((await getCampaignReport(pool, WORKSPACE_A, 'c1')).waiting).toEqual({ cta_daily_cap_reached: 2 });

    await dispatch(provider);
    expect(sent).toHaveLength(5);

    await dispatch(provider, NEXT_DAY);
    expect(sent).toHaveLength(7);
    expect(await attempt(queued[4]?.attemptId as string)).toMatchObject({ state: 'provider_accepted' });
  });

  it('rechecks suppression and consent when the send goes out, not when it was queued', async () => {
    const { provider, sent } = fakeEsp();
    const sender = await createSender('info@example.com');
    await verified('b1@example.com', 'b2@example.com', 'b3@example.com', 'b4@example.com', 'later@example.com');
    for (const to of ['b1@example.com', 'b2@example.com', 'b3@example.com']) await send(sender, to);
    const heldOver = await send(sender, 'later@example.com');
    const unsubscribed = await send(sender, 'b4@example.com', { scheduledAt: new Date(NOW.getTime() + 30_000).toISOString() });

    await dispatch(provider);
    expect(await attempt(heldOver.attemptId)).toMatchObject({ state: 'scheduled' });

    // Overnight the held-over buyer opts out of marketing and another unsubscribes from the list.
    await recordConsentEvent(pool, createEventEnvelope({
      id: randomUUID(), source: '/test', type: 'comm.consent.changed', time: NOW.toISOString(), tenantid: WORKSPACE_A, correlationid: 'c',
      data: { contactPoint: { channel: 'email', email: 'later@example.com' }, status: 'opted_out', purpose: 'marketing' },
    }));
    await addSuppression(pool, WORKSPACE_A, { email: 'b4@example.com', scope: 'list:price-list', reason: 'unsubscribe', source: 'test' });
    await dispatch(provider, NEXT_DAY);

    expect(sent).toHaveLength(3);
    expect(await attempt(heldOver.attemptId)).toMatchObject({ state: 'suppressed', providerCode: 'consent_denied' });
    expect(await attempt(unsubscribed.attemptId)).toMatchObject({ state: 'suppressed', providerCode: 'suppressed_unsubscribe' });
  });

  it('puts a working unsubscribe link and header in every campaign message, and reports without opens', async () => {
    const { provider, sent } = fakeEsp();
    const sender = await createSender('info@example.com');
    const ingress = await startTestIngress(pool, {}, undefined, cipher);
    const publisher = createDeliveryFeedbackPublisher({ publish: async () => undefined }, pool, logger);
    const feedback = (providerMessageId: string, status: string) => publisher.publish(createEventEnvelope({
      id: randomUUID(), source: '/test', type: 'comm.delivery.changed', time: new Date().toISOString(), tenantid: WORKSPACE_A, correlationid: 'c',
      data: { channel: 'email', direction: 'outbound', provider: 'ses', providerMessageId, status, suppress: status === 'complained' ? [{ email: 'b3@example.com', reason: 'complaint' }] : [] },
    }));

    try {
      await verified('b1@example.com', 'b2@example.com', 'b3@example.com');
      for (const to of ['b1@example.com', 'b2@example.com', 'b3@example.com']) await send(sender, to);
      await dispatch(provider, NOW, RULES, ingress.baseUrl);

      expect(sent).toHaveLength(3);
      for (const message of sent) {
        expect(message.headers['List-Unsubscribe']).toMatch(/^<http:\/\/127\.0\.0\.1:\d+\/u\/v1\/unsubscribe\?t=/);
        expect(message.text).toMatch(/To stop these emails or choose what you get: http:\/\/127\.0\.0\.1:\d+\/u\/v1\/preferences\?t=/);
        expect(message.text).not.toContain('<img');
      }

      const link = /(http:\/\/\S+\/u\/v1\/preferences\?t=\S+)/.exec(sent[0]?.text ?? '')?.[1] as string;
      expect(await (await fetch(link)).text()).toContain('You are subscribed');
      const click = await fetch(link, { method: 'POST', body: 'action=unsubscribe_list', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      expect(await click.text()).toContain('You are unsubscribed from this list');
      expect(await listSuppressions(pool, WORKSPACE_A, sent[0]?.to as string)).toEqual([{ scope: 'list:price-list', reason: 'unsubscribe' }]);

      await feedback('msg-2', 'delivered');
      await feedback('msg-3', 'delivered');
      await feedback('msg-3', 'complained');

      const report = await getCampaignReport(pool, WORKSPACE_A, 'c1');
      expect(report).toMatchObject({ recipients: 3, accepted: 3, delivered: 2, bounced: 0, complained: 1, unsubscribed: 1, opensMeasured: false });
      expect(report.note).toContain('Opens are not measured');

      const next = await send(sender, sent[0]?.to as string, { campaignId: 'c2' });
      await dispatch(provider, NOW, RULES, ingress.baseUrl);
      expect(await attempt(next.attemptId)).toMatchObject({ state: 'suppressed', providerCode: 'suppressed_unsubscribe' });
    } finally {
      await ingress.close();
    }
  });

  it('delivers through a real SMTP server (GreenMail) with the unsubscribe header intact', async () => {
    const host = process.env.CTA_TEST_SMTP_HOST ?? '127.0.0.1';
    const recipient = `buyer-${Date.now()}@greenmail.example`;
    const smtp = createSmtpEmailProvider({ host, port: Number(process.env.CTA_TEST_SMTP_PORT ?? 3025), secure: false, username: 'synthetic-sender', password: 'synthetic-password', allowInsecure: true });
    // Test-only: lets the local SMTP server stand in for an ESP so marketing mail can be inspected.
    const provider: EmailProvider = { ...smtp, kind: 'esp' };
    const sender = await createSender('info@example.com');
    await verified(recipient);
    const queued = await send(sender, recipient);

    await dispatch(provider, NOW, RULES, 'https://cta.example');
    expect(await attempt(queued.attemptId)).toMatchObject({ state: 'provider_accepted' });

    const imap = new ImapFlow({ host, port: Number(process.env.CTA_TEST_IMAP_PORT ?? 3143), secure: false, auth: { user: recipient, pass: recipient }, logger: false });
    await imap.connect();
    try {
      const lock = await imap.getMailboxLock('INBOX');
      try {
        const message = await imap.fetchOne('*', { source: true });
        // Long header values arrive folded onto a second line.
        const source = message === false ? '' : (message.source?.toString('utf8') ?? '').replace(/\r\n[ \t]+/g, ' ');
        expect(source).toMatch(/List-Unsubscribe: <https:\/\/cta\.example\/u\/v1\/unsubscribe\?t=/);
        expect(source).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
        expect(source).toContain('To stop these emails');
      } finally {
        lock.release();
      }
    } finally {
      await imap.logout().catch(() => imap.close());
    }
  });
});

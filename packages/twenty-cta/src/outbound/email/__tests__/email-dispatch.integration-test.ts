import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { ProviderSubmission } from '../../../contracts/channel-adapter.type.js';
import { createEventEnvelope } from '../../../contracts/event-envelope.js';
import { recordConsentEvent } from '../../../domain/consent/consent-ledger.js';
import { addSuppression } from '../../../domain/suppression/suppression-store.js';
import { createChannelConnection } from '../../../platform/connections/connection-store.js';
import { createPayloadCipher, parseKeyring } from '../../../platform/crypto/payload-cipher.js';
import { withTenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { startTestIngress } from '../../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../../testing/test-database.js';
import { dispatchDueEmails, enqueueEmail, getDeliveryAttempt, nextIstMidnight } from '../email-dispatch.service.js';
import type { EmailProvider, OutboundEmail } from '../email-provider.type.js';

const pool = createTestPool();
const logger = createSilentLogger();
const cipher = createPayloadCipher(parseKeyring(`t1:${randomBytes(32).toString('base64')}`));
const ENABLED = { CTA_OUTBOUND_EMAIL_ENABLED: 'true' };
// Ahead of the database clock: due checks take the later of the two, so a past date makes retries due again.
const NOW = new Date(Date.now() + 60_000);

const fakeProvider = (kind: 'mailbox' | 'esp', outcomes: ProviderSubmission[] = []) => {
  const sent: OutboundEmail[] = [];
  const provider: EmailProvider = {
    key: 'fake',
    kind,
    feedbackAdapterKey: undefined,
    send: async (message) => {
      sent.push(message);
      return outcomes.shift() ?? { outcome: 'provider_accepted', providerMessageId: `msg-${sent.length}` };
    },
  };
  return { provider, sent };
};

const createSender = async (adapterKey: 'email-smtp' | 'email-ses', { live = true, dailyCap }: { live?: boolean; dailyCap?: number } = {}) => {
  const connection = await createChannelConnection(pool, {
    workspaceId: WORKSPACE_A,
    adapterKey,
    displayName: adapterKey,
    state: 'connected',
    credentialRef: 'env:CTA_TEST_SENDER_SECRET',
    settings: { fromAddress: 'info@example.com', fromName: 'CTA', ...(dailyCap === undefined ? {} : { dailyCap }) },
  });
  if (live) {
    await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query('UPDATE cta.channel_connection SET live_send_enabled = true WHERE id = $1', [connection.id]));
  }
  return connection.id;
};

const dispatch = (provider: EmailProvider, environment: Record<string, string> = ENABLED, extra: { publicBaseUrl?: string } = {}) =>
  dispatchDueEmails({ pool, workspaceId: WORKSPACE_A, providerFor: () => provider, logger, environment, cipher, now: () => NOW, ...extra });

const queue = (connectionId: string, overrides: Partial<Parameters<typeof enqueueEmail>[2]> = {}) =>
  enqueueEmail(pool, WORKSPACE_A, { logicalSendId: randomUUID(), connectionId, purpose: 'transactional', to: 'buyer@example.com', subject: 'Your quotation', text: 'Hello', recipientVerification: { status: 'valid' }, ...overrides });

const stateOf = async (attemptId: string) => (await getDeliveryAttempt(pool, WORKSPACE_A, attemptId))?.state;

describe('outbound email dispatch', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('sends nothing while outbound email is off (the default) or the sender switch is off', async () => {
    const { provider, sent } = fakeProvider('mailbox');
    const offSender = await createSender('email-smtp', { live: false });
    const live = await createSender('email-smtp');
    const globalOff = await queue(live);

    await dispatch(provider, {});
    const senderOff = await queue(offSender);
    await dispatch(provider);

    expect(sent).toHaveLength(0);
    expect(await getDeliveryAttempt(pool, WORKSPACE_A, globalOff.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'outbound_disabled' });
    expect(await getDeliveryAttempt(pool, WORKSPACE_A, senderOff.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'sender_disabled' });
  });

  it('sends a logical send once, records the gates and keeps a status history', async () => {
    const { provider, sent } = fakeProvider('mailbox');
    const sender = await createSender('email-smtp');
    const first = await queue(sender, { logicalSendId: 'quote:1:send' });
    const repeat = await queue(sender, { logicalSendId: 'quote:1:send', subject: 'Different' });

    await dispatch(provider);
    await dispatch(provider);

    expect(repeat).toMatchObject({ attemptId: first.attemptId, created: false });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'buyer@example.com', from: { address: 'info@example.com' }, headers: {} });
    const attempt = await getDeliveryAttempt(pool, WORKSPACE_A, first.attemptId);
    expect(attempt).toMatchObject({ state: 'provider_accepted', providerMessageId: 'msg-1', attempts: 1 });
    expect(attempt?.statusHistory.map((entry) => (entry as { state: string }).state)).toEqual(['scheduled', 'dispatching', 'provider_accepted']);
  });

  it('blocks hard-bounced and opted-out recipients, and keeps marketing off the mailboxes', async () => {
    const { provider, sent } = fakeProvider('mailbox');
    const sender = await createSender('email-smtp');
    await addSuppression(pool, WORKSPACE_A, { email: 'Bounced@Example.com', scope: 'global', reason: 'hard_bounce', source: 'test' });
    await recordConsentEvent(pool, createEventEnvelope({
      id: randomUUID(), source: '/test', type: 'comm.consent.changed', time: '2026-12-06T00:00:00Z', tenantid: WORKSPACE_A, correlationid: 'c',
      data: { contactPoint: { channel: 'email', email: 'stop@example.com' }, status: 'opted_out', purpose: 'all' },
    }));
    const bounced = await queue(sender, { to: 'bounced@example.com' });
    const optedOut = await queue(sender, { to: 'stop@example.com' });
    const marketing = await queue(sender, { purpose: 'marketing', listId: 'newsletter' });

    await dispatch(provider);

    expect(sent).toHaveLength(0);
    expect(await getDeliveryAttempt(pool, WORKSPACE_A, bounced.attemptId)).toMatchObject({ state: 'suppressed', providerCode: 'suppressed_hard_bounce' });
    expect(await getDeliveryAttempt(pool, WORKSPACE_A, optedOut.attemptId)).toMatchObject({ state: 'suppressed', providerCode: 'consent_denied' });
    expect(await getDeliveryAttempt(pool, WORKSPACE_A, marketing.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'marketing_requires_esp' });
  });

  it('adds one-click unsubscribe headers to marketing mail, and the POST suppresses the next send', async () => {
    const { provider, sent } = fakeProvider('esp');
    const sender = await createSender('email-ses');
    const ingress = await startTestIngress(pool, {}, undefined, cipher);

    try {
      await queue(sender, { purpose: 'marketing', listId: 'newsletter', logicalSendId: 'campaign:1' });
      await dispatch(provider, ENABLED, { publicBaseUrl: ingress.baseUrl });

      const unsubscribeUrl = /<([^>]+)>/.exec(sent[0]?.headers['List-Unsubscribe'] ?? '')?.[1] as string;
      expect(sent[0]?.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
      expect(unsubscribeUrl).not.toContain('buyer');

      const preferencesUrl = unsubscribeUrl.replace('/unsubscribe', '/preferences');
      const scan = await fetch(preferencesUrl);
      expect(await scan.text()).toContain('You are subscribed');
      expect((await fetch(unsubscribeUrl)).status).toBe(405);

      const click = await fetch(unsubscribeUrl, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      expect(click.status).toBe(200);
      expect((await fetch(unsubscribeUrl, { method: 'POST' })).status).toBe(200);

      const nextCampaign = await queue(sender, { purpose: 'marketing', listId: 'newsletter' });
      const receipt = await queue(sender, { purpose: 'transactional' });
      await dispatch(provider, ENABLED, { publicBaseUrl: ingress.baseUrl });

      expect(await stateOf(nextCampaign.attemptId)).toBe('suppressed');
      expect(await stateOf(receipt.attemptId)).toBe('provider_accepted');
      expect((await fetch(`${ingress.baseUrl}/u/v1/unsubscribe?t=forged`, { method: 'POST' })).status).toBe(404);
    } finally {
      await ingress.close();
    }
  });

  it('defers past the daily cap to the next IST midnight', async () => {
    const { provider, sent } = fakeProvider('mailbox');
    const sender = await createSender('email-smtp', { dailyCap: 2 });
    await queue(sender);
    await queue(sender);
    const third = await queue(sender);

    await dispatch(provider);

    expect(sent).toHaveLength(2);
    expect(await stateOf(third.attemptId)).toBe('scheduled');
    const { rows } = await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query('SELECT next_attempt_at FROM cta.delivery_attempt WHERE id = $1', [third.attemptId]));
    expect(rows[0].next_attempt_at.toISOString()).toBe(nextIstMidnight(NOW).toISOString());
    expect(nextIstMidnight(new Date('2026-12-07T06:00:00Z')).toISOString()).toBe('2026-12-07T18:30:00.000Z');
  });

  it('retries a refusal before acceptance but never an unknown outcome', async () => {
    const { provider, sent } = fakeProvider('mailbox', [{ outcome: 'retryable', providerCode: 'smtp_421' }, { outcome: 'acceptance_unknown', providerCode: 'ETIMEDOUT' }]);
    const sender = await createSender('email-smtp');
    const refused = await queue(sender);
    const unknown = await queue(sender);

    await dispatch(provider);
    await dispatch(provider);

    expect(sent).toHaveLength(2);
    expect(await stateOf(refused.attemptId)).toBe('queued');
    expect(await stateOf(unknown.attemptId)).toBe('needs_reconciliation');
  });

  it('only reaches test recipient domains when that allowlist is set', async () => {
    const { provider, sent } = fakeProvider('mailbox');
    const sender = await createSender('email-smtp');
    const outside = await queue(sender, { to: 'someone@buyer-domain.test' });
    const inside = await queue(sender, { to: 'anish@example.com' });

    await dispatch(provider, { ...ENABLED, CTA_OUTBOUND_TEST_RECIPIENT_DOMAINS: 'example.com' });

    expect(sent.map((message) => message.to)).toEqual(['anish@example.com']);
    expect(await stateOf(outside.attemptId)).toBe('cancelled');
    expect(await stateOf(inside.attemptId)).toBe('provider_accepted');
  });

  it('keeps attempts inside their workspace and validates input', async () => {
    const sender = await createSender('email-smtp');
    const queued = await queue(sender);

    expect(await getDeliveryAttempt(pool, WORKSPACE_B, queued.attemptId)).toBeUndefined();
    await expect(queue(sender, { to: 'not-an-address' })).rejects.toThrow();
    await expect(queue(sender, { subject: 'Line\r\nBcc: x@example.com' })).rejects.toThrow();
  });
});

import { randomUUID } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { ProviderSubmission } from '../../../contracts/channel-adapter.type.js';
import { createEventEnvelope } from '../../../contracts/event-envelope.js';
import { recordConsentEvent } from '../../../domain/consent/consent-ledger.js';
import { createChannelConnection } from '../../../platform/connections/connection-store.js';
import { withTenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../../testing/test-database.js';
import { dispatchDueMessages, enqueueMessage, getMessageAttempt, listWorkspacesWithDueMessages, type EnqueueMessageInput } from '../message-dispatch.service.js';
import type { MessagingProvider, OutboundMessage } from '../messaging-provider.type.js';

const pool = createTestPool();
const logger = createSilentLogger();
const ENABLED = { CTA_OUTBOUND_MESSAGING_ENABLED: 'true' };
// 12:00 IST on a day ahead of the database clock, inside promotional hours.
const NOON_IST = (() => {
  const day = new Date(Date.now() + 2 * 86_400_000);
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 6, 30));
})();

const fakeProvider = (channel: 'whatsapp' | 'sms', outcomes: ProviderSubmission[] = []) => {
  const sent: OutboundMessage[] = [];
  const provider: MessagingProvider = {
    key: 'fake',
    channel,
    send: async (message) => {
      sent.push(message);
      return outcomes.shift() ?? { outcome: 'provider_accepted', providerMessageId: `msg-${sent.length}` };
    },
  };
  return { provider, sent };
};

const createSender = async (adapterKey: 'whatsapp-cloud-send' | 'sms-exotel-send' | 'sms-twilio-send', { live = true, dailyCap }: { live?: boolean; dailyCap?: number } = {}) => {
  const connection = await createChannelConnection(pool, {
    workspaceId: WORKSPACE_A,
    adapterKey,
    displayName: adapterKey,
    state: 'connected',
    credentialRef: 'env:CTA_TEST_SENDER_SECRET',
    settings: dailyCap === undefined ? {} : { dailyCap },
  });
  if (live) await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query('UPDATE cta.channel_connection SET live_send_enabled = true WHERE id = $1', [connection.id]));
  return connection.id;
};

const TEMPLATE = { name: 'quote_ready', language: 'en', parameters: ['Q-17'] };
const queue = (connectionId: string, overrides: Partial<EnqueueMessageInput> = {}) =>
  enqueueMessage(pool, WORKSPACE_A, { logicalSendId: randomUUID(), connectionId, channel: 'whatsapp', purpose: 'transactional', to: '98765 43210', template: TEMPLATE, ...overrides });
const dispatch = (provider: MessagingProvider, environment: Record<string, string> = ENABLED, now = NOON_IST) =>
  dispatchDueMessages({ pool, workspaceId: WORKSPACE_A, providerFor: () => provider, logger, environment, now: () => now });
const attemptOf = (attemptId: string) => getMessageAttempt(pool, WORKSPACE_A, attemptId);

describe('outbound WhatsApp and SMS dispatch', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('sends nothing while messaging is off (the default) or the sender switch is off', async () => {
    const { provider, sent } = fakeProvider('whatsapp');
    const off = await queue(await createSender('whatsapp-cloud-send'));
    await dispatch(provider, {});
    const senderOff = await queue(await createSender('whatsapp-cloud-send', { live: false }));
    await dispatch(provider);

    expect(sent).toHaveLength(0);
    expect(await attemptOf(off.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'outbound_disabled' });
    expect(await attemptOf(senderOff.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'sender_disabled' });
  });

  it('sends a WhatsApp template once, normalising the number to E.164, and records the history', async () => {
    const { provider, sent } = fakeProvider('whatsapp');
    const sender = await createSender('whatsapp-cloud-send');
    const logicalSendId = 'quote:17:whatsapp';
    const first = await queue(sender, { logicalSendId });
    const repeat = await queue(sender, { logicalSendId });

    expect(repeat).toMatchObject({ attemptId: first.attemptId, created: false });
    expect(await listWorkspacesWithDueMessages(pool)).toEqual([WORKSPACE_A]);
    expect(await dispatch(provider)).toMatchObject({ sent: 1 });
    expect(sent).toEqual([{ logicalSendId, to: '+919876543210', template: TEMPLATE }]);
    expect((await attemptOf(first.attemptId))?.statusHistory.map((entry) => (entry as { state: string }).state)).toEqual(['scheduled', 'dispatching', 'provider_accepted']);
  });

  it('keeps free-form WhatsApp inside the 24-hour service window and marketing on templates', async () => {
    const { provider, sent } = fakeProvider('whatsapp');
    const sender = await createSender('whatsapp-cloud-send');
    const open = await queue(sender, { template: undefined, text: 'Thanks, the COA is attached.', purpose: 'service', serviceWindowUntil: new Date(NOON_IST.getTime() + 3_600_000).toISOString() });
    const closed = await queue(sender, { template: undefined, text: 'Following up', purpose: 'service', serviceWindowUntil: new Date(NOON_IST.getTime() - 1).toISOString() });
    const marketing = await queue(sender, { template: undefined, text: 'New Bacopa crop', purpose: 'marketing', serviceWindowUntil: new Date(NOON_IST.getTime() + 3_600_000).toISOString() });

    await dispatch(provider);

    expect(sent.map((message) => message.text)).toEqual(['Thanks, the COA is attached.']);
    expect(await attemptOf(closed.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'outside_service_window' });
    expect(await attemptOf(marketing.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'marketing_requires_template' });
    expect((await attemptOf(open.attemptId))?.state).toBe('provider_accepted');
  });

  it('needs a DLT template for SMS to India and refuses a sender of the wrong channel', async () => {
    const { provider, sent } = fakeProvider('sms');
    const sms = await createSender('sms-exotel-send');
    const withoutDlt = await queue(sms, { channel: 'sms', template: undefined, text: 'Dispatch today' });
    const withDlt = await queue(sms, { channel: 'sms', template: undefined, text: 'Dispatch today', dltTemplateId: '1107000000000000002' });
    const abroad = await queue(sms, { channel: 'sms', template: undefined, text: 'Dispatch today', to: '+14155550100' });
    const wrongSender = await queue(await createSender('whatsapp-cloud-send'), { channel: 'sms', template: undefined, text: 'Hi', dltTemplateId: '1107000000000000002' });

    await dispatch(provider);

    expect(sent.map((message) => message.to)).toEqual(['+919876543210', '+14155550100']);
    expect(sent[0]?.dltTemplateId).toBe('1107000000000000002');
    expect(await attemptOf(withoutDlt.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'dlt_template_required' });
    expect((await attemptOf(withDlt.attemptId))?.state).toBe('provider_accepted');
    expect((await attemptOf(abroad.attemptId))?.state).toBe('provider_accepted');
    expect(await attemptOf(wrongSender.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'not_a_sender_for_this_channel' });
  });

  it('honours STOP per channel, the test-number fence and promotional hours', async () => {
    const { provider, sent } = fakeProvider('whatsapp');
    const sender = await createSender('whatsapp-cloud-send');
    await recordConsentEvent(pool, createEventEnvelope({
      id: randomUUID(), source: '/test', type: 'comm.consent.changed', time: '2026-12-06T00:00:00Z', tenantid: WORKSPACE_A, correlationid: 'c',
      data: { contactPoint: { channel: 'whatsapp', waId: '919811111111' }, status: 'opted_out', purpose: 'all' },
    }));
    const stopped = await queue(sender, { to: '+919811111111' });
    const outsideFence = await queue(sender, { to: '+919822222222' });
    const late = await queue(sender, { purpose: 'marketing' });

    const lateEvening = new Date(NOON_IST.getTime() + 10 * 3_600_000);
    await dispatch(provider, { ...ENABLED, CTA_OUTBOUND_TEST_RECIPIENT_PHONES: '9876543210, +91 98111 11111' }, lateEvening);

    expect(sent).toHaveLength(0);
    expect(await attemptOf(stopped.attemptId)).toMatchObject({ state: 'suppressed', providerCode: 'consent_denied' });
    expect(await attemptOf(outsideFence.attemptId)).toMatchObject({ state: 'cancelled', providerCode: 'not_a_test_recipient' });
    expect((await attemptOf(late.attemptId))?.state).toBe('scheduled');
    const { rows } = await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query<{ next_attempt_at: Date }>('SELECT next_attempt_at FROM cta.message_attempt WHERE id = $1', [late.attemptId]));
    expect(rows[0]?.next_attempt_at.getTime()).toBe(NOON_IST.getTime() + 86_400_000 - 2 * 3_600_000);
  });

  it('applies the daily cap, never retries an unknown outcome, and keeps attempts in their workspace', async () => {
    const { provider, sent } = fakeProvider('whatsapp', [{ outcome: 'provider_accepted', providerMessageId: 'a' }, { outcome: 'acceptance_unknown', providerCode: 'ETIMEDOUT' }]);
    const sender = await createSender('whatsapp-cloud-send', { dailyCap: 2 });
    await queue(sender);
    const unknown = await queue(sender);
    const capped = await queue(sender);

    // The cap counts by the database clock, so this test runs on real time.
    expect(await dispatch(provider, ENABLED, new Date(Date.now() + 60_000))).toMatchObject({ sent: 1, unknown: 1, deferred: 1 });
    expect(sent).toHaveLength(2);
    expect(await attemptOf(unknown.attemptId)).toMatchObject({ state: 'needs_reconciliation' });
    expect((await attemptOf(capped.attemptId))?.state).toBe('scheduled');
    expect(await getMessageAttempt(pool, WORKSPACE_B, capped.attemptId)).toBeUndefined();
    await expect(queue(sender, { to: 'not a number' })).rejects.toThrow();
    await expect(queue(sender, { template: undefined })).rejects.toThrow();
    await expect(queue(sender, { channel: 'sms' })).rejects.toThrow();
  });
});

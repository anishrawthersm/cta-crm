import { randomBytes, randomUUID } from 'node:crypto';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createEventEnvelope } from '../../../contracts/event-envelope.js';
import { createDefaultAdapterRegistry } from '../../../connectors/default-adapter-registry.js';
import { listSuppressions } from '../../../domain/suppression/suppression-store.js';
import { createChannelConnection } from '../../../platform/connections/connection-store.js';
import { createPayloadCipher, parseKeyring } from '../../../platform/crypto/payload-cipher.js';
import { withTenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { processPendingReceipts } from '../../../platform/inbound/receipt-processor.js';
import { persistInboundReceipt } from '../../../platform/inbound/receipt-store.js';
import { createSilentLogger } from '../../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../../testing/test-database.js';
import { createDeliveryFeedbackPublisher } from '../delivery-feedback.publisher.js';
import { dispatchDueEmails, enqueueEmail, getDeliveryAttempt } from '../email-dispatch.service.js';

const pool = createTestPool();
const logger = createSilentLogger();
const cipher = createPayloadCipher(parseKeyring(`t1:${randomBytes(32).toString('base64')}`));
const published: string[] = [];
const publisher = createDeliveryFeedbackPublisher({ publish: async (envelope) => void published.push(envelope.type) }, pool, logger);

const feedback = (status: string, extra: Record<string, unknown> = {}) =>
  createEventEnvelope({
    id: randomUUID(), source: '/cta/connectors/ses-events/x', type: 'comm.delivery.changed', time: new Date().toISOString(), tenantid: WORKSPACE_A, correlationid: 'c',
    data: { channel: 'email', direction: 'outbound', provider: 'ses', providerMessageId: 'ses-1', status, providerEventType: status, suppress: [], ...extra },
  });

describe('delivery feedback and encrypted receipts', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('suppresses a hard bounce and never lets a late delivery regress it', async () => {
    const sender = await createChannelConnection(pool, { workspaceId: WORKSPACE_A, adapterKey: 'email-ses', displayName: 'SES', state: 'connected', credentialRef: 'env:X', settings: { fromAddress: 'info@example.com' } });
    await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query('UPDATE cta.channel_connection SET live_send_enabled = true WHERE id = $1', [sender.id]));
    const queued = await enqueueEmail(pool, WORKSPACE_A, { logicalSendId: 'q1', connectionId: sender.id, purpose: 'transactional', to: 'gone@example.com', subject: 'Hi', text: 'Hi', recipientVerification: { status: 'valid' } });
    await dispatchDueEmails({
      pool, workspaceId: WORKSPACE_A, logger, environment: { CTA_OUTBOUND_EMAIL_ENABLED: 'true' },
      providerFor: () => ({ key: 'fake', kind: 'esp', feedbackAdapterKey: 'ses-events', send: async () => ({ outcome: 'provider_accepted', providerMessageId: 'ses-1' }) }),
    });

    await publisher.publish(feedback('bounced', { suppress: [{ email: 'gone@example.com', reason: 'hard_bounce' }] }));
    await publisher.publish(feedback('delivered'));

    expect(await getDeliveryAttempt(pool, WORKSPACE_A, queued.attemptId)).toMatchObject({ state: 'bounced' });
    expect(await listSuppressions(pool, WORKSPACE_A, 'gone@example.com')).toEqual([{ scope: 'global', reason: 'hard_bounce' }]);
    expect(published).toContain('comm.delivery.changed');
  });

  it('stores receipts encrypted and still normalizes them', async () => {
    const connection = await createChannelConnection(pool, { workspaceId: WORKSPACE_A, adapterKey: 'test-channel', displayName: 'Test', state: 'connected' });
    const rawBody = Buffer.from(JSON.stringify({ eventId: 'e1', type: 'message.received', conversationId: 'c1', sentAt: '2026-12-07T00:00:00Z', from: 'buyer@example.com', text: 'Need 500 kg' }));
    await persistInboundReceipt(pool, { workspaceId: WORKSPACE_A, connectionId: connection.id, dedupeKey: 'e1', dedupeBasis: 'provider_event_id', providerEventType: 'x', providerTime: undefined, receivedAt: new Date(), contentType: 'application/json', rawBody }, cipher);

    const { rows } = await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query('SELECT payload, payload_key_id FROM cta.inbound_receipt'));
    expect(rows[0].payload_key_id).toBe('t1');
    expect((rows[0].payload as Buffer).includes(Buffer.from('buyer@example.com'))).toBe(false);

    const withoutKey = await processPendingReceipts({ pool, workspaceId: WORKSPACE_A, adapterRegistry: createDefaultAdapterRegistry(), logger, cipher: undefined });
    expect(withoutKey.normalized).toBe(0);
    await withTenantTransaction(pool, WORKSPACE_A, (client) => client.query("UPDATE cta.inbound_receipt SET next_attempt_at = now() - interval '1 minute'"));
    const withKey = await processPendingReceipts({ pool, workspaceId: WORKSPACE_A, adapterRegistry: createDefaultAdapterRegistry(), logger, cipher });
    expect(withKey).toMatchObject({ normalized: 1 });
  });
});

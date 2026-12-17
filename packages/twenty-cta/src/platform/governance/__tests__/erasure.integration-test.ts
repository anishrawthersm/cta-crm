import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createEventEnvelope } from '../../../contracts/event-envelope.js';
import { checkContactEligibility, recordConsentEvent } from '../../../domain/consent/consent-ledger.js';
import { enqueueEmail } from '../../../outbound/email/email-dispatch.service.js';
import { enqueueMessage } from '../../../outbound/messaging/message-dispatch.service.js';
import { createWebhookFanOutPublisher, createWebhookSubscription } from '../../../outbound/webhooks/webhook.service.js';
import { createChannelConnection } from '../../connections/connection-store.js';
import { createPayloadCipher, parseKeyring } from '../../crypto/payload-cipher.js';
import { withTenantTransaction } from '../../database/tenant-transaction.js';
import { persistInboundReceipt } from '../../inbound/receipt-store.js';
import { insertOutboxEvents } from '../../outbox/outbox-store.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../../testing/test-database.js';
import { appendErasureLog, encodeErasureLogEntry, eraseSubject, receiptKeyReport, reencryptReceipts, replayErasureLog } from '../erasure.service.js';

const pool = createTestPool();
const oldKey = `old:${randomBytes(32).toString('base64')}`;
const newKey = `new:${randomBytes(32).toString('base64')}`;
const oldCipher = createPayloadCipher(parseKeyring(oldKey));
const rotatedCipher = createPayloadCipher(parseKeyring(`${newKey},${oldKey}`));
const PERSON = { email: 'Lena@Example.com', phone: '98765 43210' };

const seed = async (workspaceId = WORKSPACE_A) => {
  const mailbox = await createChannelConnection(pool, { workspaceId, adapterKey: 'imap-mail', displayName: 'mail@', state: 'connected', credentialRef: 'env:X', settings: {} });
  const smtp = await createChannelConnection(pool, { workspaceId, adapterKey: 'email-smtp', displayName: 'info@', state: 'connected', credentialRef: 'env:X', settings: {} });
  const whatsapp = await createChannelConnection(pool, { workspaceId, adapterKey: 'whatsapp-cloud-send', displayName: 'WhatsApp', state: 'connected', credentialRef: 'env:X', settings: {} });
  const receipt = (key: string, body: string) =>
    persistInboundReceipt(pool, { workspaceId, connectionId: mailbox.id, dedupeKey: key, dedupeBasis: 'provider_event_id', providerEventType: 'message.received', providerTime: undefined, receivedAt: new Date(), contentType: 'message/rfc822', rawBody: Buffer.from(body) }, oldCipher);

  await receipt('lena', 'From: lena@example.com\r\n\r\nPlease quote 500 kg, call me on 9876543210');
  await receipt('other', 'From: someone@example.com\r\n\r\nPlease quote 100 kg');
  await withTenantTransaction(pool, workspaceId, (client) =>
    insertOutboxEvents(client, [createEventEnvelope({ id: randomUUID(), source: '/test', type: 'comm.message.received', time: new Date().toISOString(), tenantid: workspaceId, correlationid: 'c', data: { from: { address: 'lena@example.com' }, text: 'Hi' } })]),
  );
  await createWebhookSubscription(pool, workspaceId, { name: 'all', url: 'https://agents.example/hook', eventTypes: ['*'], secretRef: 'env:X', includeContent: true }, {});
  await createWebhookFanOutPublisher(pool).publish(createEventEnvelope({ id: randomUUID(), source: '/test', type: 'comm.message.received', time: new Date().toISOString(), tenantid: workspaceId, correlationid: 'c', data: { text: 'Call +919876543210' } }));
  await enqueueEmail(pool, workspaceId, { logicalSendId: 'q1', connectionId: smtp.id, purpose: 'transactional', to: 'lena@example.com', subject: 'Your quotation', text: 'Dear Lena', recipientVerification: { status: 'valid' } });
  await enqueueEmail(pool, workspaceId, { logicalSendId: 'q2', connectionId: smtp.id, purpose: 'transactional', to: 'boss@example.com', subject: 'About a buyer', text: 'Lena (lena@example.com) asked for 500 kg' });
  await enqueueMessage(pool, workspaceId, { logicalSendId: 'w1', connectionId: whatsapp.id, channel: 'whatsapp', purpose: 'transactional', to: '+919876543210', template: { name: 'quote_ready', language: 'en', parameters: ['Q-17'] } });
  await recordConsentEvent(pool, createEventEnvelope({
    id: randomUUID(), source: '/test', type: 'comm.consent.changed', time: '2026-12-06T00:00:00Z', tenantid: workspaceId, correlationid: 'c',
    data: { contactPoint: { channel: 'whatsapp', waId: '919876543210' }, status: 'opted_out', purpose: 'all', evidence: { text: 'STOP from 9876543210' } },
  }));
};

const dump = (workspaceId = WORKSPACE_A) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const tables = ['inbound_receipt', 'outbox_event', 'webhook_delivery', 'delivery_attempt', 'message_attempt', 'consent_event'];
    const rows = await Promise.all(tables.map(async (table) => (await client.query(`SELECT * FROM cta.${table}`)).rows));
    // The consent key stays on purpose: it is what keeps an opted-out person from being contacted.
    return JSON.stringify(rows.map((tableRows) => tableRows.map(({ contact_point_key: _key, ...row }: Record<string, unknown>) => ({ ...row, payload: Buffer.isBuffer(row.payload) ? row.payload.toString('utf8') : row.payload }))));
  });

describe('erasure and receipt key rotation', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('erases an email address and phone number everywhere the engine keeps them, in one workspace only', async () => {
    await seed(WORKSPACE_A);
    await seed(WORKSPACE_B);

    const counts = await eraseSubject(pool, WORKSPACE_A, PERSON, oldCipher);

    expect(counts).toEqual({ receipts: 1, outboxEvents: 1, webhookDeliveries: 1, emailAttempts: 2, messageAttempts: 1, consentEvidence: 1, suppressionEvidence: 0, emailVerifications: 1 });
    const after = await dump(WORKSPACE_A);
    expect(after).not.toMatch(/lena@example\.com|9876543210/i);
    const [receipts, , , emails, messages] = JSON.parse(after) as Record<string, unknown>[][];
    expect(receipts?.map((row) => [row.dedupe_key, row.erased_at === null])).toEqual([['lena', false], ['other', true]]);
    expect(emails?.map((row) => [row.state, row.provider_code])).toEqual([['cancelled', 'erased'], ['cancelled', 'erased']]);
    expect(messages?.map((row) => row.state)).toEqual(['cancelled']);
    expect(await dump(WORKSPACE_B)).toContain('lena@example.com');
    expect(await eraseSubject(pool, WORKSPACE_A, PERSON, oldCipher)).toEqual({ receipts: 0, outboxEvents: 0, webhookDeliveries: 0, emailAttempts: 0, messageAttempts: 0, consentEvidence: 0, suppressionEvidence: 0, emailVerifications: 0 });
  });

  it('keeps honouring an opt-out after erasure', async () => {
    await seed();
    await eraseSubject(pool, WORKSPACE_A, PERSON, oldCipher);

    expect((await checkContactEligibility(pool, WORKSPACE_A, { contactPoint: { channel: 'whatsapp', waId: '919876543210' }, purpose: 'marketing' })).decision).toBe('deny');
  });

  it('replays logged erasures after a restore, from a log kept outside the database', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'cta-erasure-'));
    const log = join(directory, 'erasures.jsonl');
    try {
      await seed();
      await appendErasureLog(log, encodeErasureLogEntry(WORKSPACE_A, PERSON, oldCipher));
      expect(await readFile(log, 'utf8')).not.toMatch(/lena|9876543210/i);

      // A restore brings the data back; replaying the log erases it again.
      const results = await replayErasureLog(pool, log, oldCipher);

      expect(results[0]?.counts.receipts).toBe(1);
      expect(await dump()).not.toMatch(/lena@example\.com|9876543210/i);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('re-encrypts receipts on the new key so the old key can be removed', async () => {
    await seed();
    expect(await receiptKeyReport(pool, WORKSPACE_A)).toEqual({ old: 2 });

    expect(await reencryptReceipts(pool, WORKSPACE_A, rotatedCipher)).toBe(2);
    expect(await reencryptReceipts(pool, WORKSPACE_A, rotatedCipher)).toBe(0);
    expect(await receiptKeyReport(pool, WORKSPACE_A)).toEqual({ new: 2 });

    const newOnly = createPayloadCipher(parseKeyring(newKey));
    expect((await eraseSubject(pool, WORKSPACE_A, { email: 'someone@example.com' }, newOnly)).receipts).toBe(1);
  });
});

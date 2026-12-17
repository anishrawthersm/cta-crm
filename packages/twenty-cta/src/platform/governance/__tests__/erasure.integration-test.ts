import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createEventEnvelope } from '../../../contracts/event-envelope.js';
import { checkContactEligibility, recordConsentEvent } from '../../../domain/consent/consent-ledger.js';
import { submitLead } from '../../../domain/lead-capture/lead-submission.service.js';
import type { LeadSubmission } from '../../../domain/lead-capture/web-enquiry.js';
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

    expect(counts).toEqual({ receipts: 1, outboxEvents: 1, webhookDeliveries: 1, emailAttempts: 2, messageAttempts: 1, consentEvidence: 1, suppressionEvidence: 0, emailVerifications: 1, leadSubmissions: 0 });
    const after = await dump(WORKSPACE_A);
    expect(after).not.toMatch(/lena@example\.com|9876543210/i);
    const [receipts, , , emails, messages] = JSON.parse(after) as Record<string, unknown>[][];
    expect(receipts?.map((row) => [row.dedupe_key, row.erased_at === null])).toEqual([['lena', false], ['other', true]]);
    expect(emails?.map((row) => [row.state, row.provider_code])).toEqual([['cancelled', 'erased'], ['cancelled', 'erased']]);
    expect(messages?.map((row) => row.state)).toEqual(['cancelled']);
    expect(await dump(WORKSPACE_B)).toContain('lena@example.com');
    expect(await eraseSubject(pool, WORKSPACE_A, PERSON, oldCipher)).toEqual({ receipts: 0, outboxEvents: 0, webhookDeliveries: 0, emailAttempts: 0, messageAttempts: 0, consentEvidence: 0, suppressionEvidence: 0, emailVerifications: 0, leadSubmissions: 0 });
  });

  it('erases web-form and API enquiries: the hashed email, address and fingerprint go, the decision stays', async () => {
    const lead = (overrides: Partial<LeadSubmission> = {}): LeadSubmission => ({
      channel: 'website', name: 'Lena Test', company: 'Example Foods', email: 'lena@example.com', phone: '+91 98765 43210', country: 'IN',
      product: 'Ashwagandha extract', quantity: '500 kg', message: 'Please quote', externalId: null, consent: { given: false, textVersion: null },
      attribution: { utmSource: null, utmMedium: null, utmCampaign: null, pageUrl: null, referrerUrl: null }, ...overrides,
    });
    const limits = { perIpPerHour: 50, perEmailPerDay: 50 };
    const leadRows = (workspaceId = WORKSPACE_A) =>
      withTenantTransaction(pool, workspaceId, async (client) =>
        (await client.query<{ outcome: string; email_key: string | null; client_key: string | null; fingerprint: string | null }>('SELECT outcome, email_key, client_key, fingerprint FROM cta.lead_submission ORDER BY created_at')).rows);
    const leadEvents = () =>
      withTenantTransaction(pool, WORKSPACE_A, async (client) => (await client.query<{ envelope: { data: unknown } }>("SELECT envelope FROM cta.outbox_event WHERE envelope ->> 'type' = 'crm.lead.captured'")).rows);

    for (const workspaceId of [WORKSPACE_A, WORKSPACE_B]) {
      await submitLead(pool, workspaceId, { submission: lead(), clientAddress: '203.0.113.7', limits });
      await submitLead(pool, workspaceId, { submission: lead(), clientAddress: '203.0.113.7', limits });
    }
    await submitLead(pool, WORKSPACE_A, { submission: lead({ name: 'Ravi Test', email: 'ravi@example.com', phone: '022 5555 0100' }), clientAddress: '203.0.113.9', limits });
    expect((await leadRows()).map((row) => row.outcome)).toEqual(['accepted', 'duplicate', 'accepted']);

    const counts = await eraseSubject(pool, WORKSPACE_A, { email: 'LENA@example.com ' }, undefined);

    expect(counts.leadSubmissions).toBe(2);
    expect(counts.outboxEvents).toBe(1);
    const [first, repeat, other] = await leadRows();
    expect([first, repeat].map((row) => [row?.outcome, row?.email_key, row?.client_key, row?.fingerprint])).toEqual([['accepted', null, null, null], ['duplicate', null, null, null]]);
    expect(other?.email_key).not.toBeNull();
    expect((await leadRows(WORKSPACE_B)).every((row) => row.email_key !== null && row.fingerprint !== null)).toBe(true);

    // A phone typed with spaces is still found when the erasure gives only the phone.
    expect((await eraseSubject(pool, WORKSPACE_A, { phone: '+912255550100' }, undefined)).outboxEvents).toBe(1);
    expect(JSON.stringify(await leadEvents())).not.toMatch(/lena|ravi|5555 0100|98765 43210/i);
    expect((await eraseSubject(pool, WORKSPACE_A, { email: 'lena@example.com' }, undefined)).leadSubmissions).toBe(0);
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

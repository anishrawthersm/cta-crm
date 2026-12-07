import { beforeEach, describe, expect, it } from 'vitest';

import { ingestEmailEnquiry, type IngestEmailInput } from '../ingest-email-enquiry.command';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const input = (overrides: Partial<IngestEmailInput> = {}): IngestEmailInput => ({
  messageId: '<enquiry-1@example.com>',
  receiptId: 'receipt-1',
  fromAddress: 'Lena@Example.com',
  fromName: 'Lena Kraus',
  subject: 'Bacopa enquiry',
  text: 'Please quote 500 kg Bacopa extract 20% bacosides CIF Hamburg',
  sentAt: '2026-12-06T04:00:00.000Z',
  ...overrides,
});

describe('ingestEmailEnquiry', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
    gateway.seed('product', { id: 'p-bacopa', name: 'Bacopa extract 20% bacosides', botanical: 'Bacopa monnieri' });
  });

  it('records an enquiry once per email and links a known contact and their company', async () => {
    gateway.seed('person', { id: 'person-1', emails: { primaryEmail: 'lena@example.com' }, companyId: 'company-1' });

    const first = await ingestEmailEnquiry(gateway, input());
    const replay = await ingestEmailEnquiry(gateway, input());

    expect(first).toMatchObject({ ok: true, outcome: 'created', classification: 'ENQUIRY', status: 'NEW' });
    expect(replay).toMatchObject({ ok: true, outcome: 'already_ingested' });
    expect(gateway.all('enquiry')).toHaveLength(1);
    expect(gateway.all('enquiry')[0]).toMatchObject({
      sourceMessageId: '<enquiry-1@example.com>',
      senderEmail: 'lena@example.com',
      productId: 'p-bacopa',
      quantityKg: 500,
      destination: 'Hamburg',
      contactId: 'person-1',
      buyerId: 'company-1',
      source: 'EMAIL',
      dedupeKey: 'lena@example.com|p-bacopa|500',
    });
  });

  it('marks a resend with a new Message-ID as a duplicate inside the window', async () => {
    await ingestEmailEnquiry(gateway, input());
    const resend = await ingestEmailEnquiry(gateway, input({ messageId: '<enquiry-1-resend@example.com>', receiptId: 'receipt-2' }));

    expect(resend).toMatchObject({ outcome: 'created', status: 'DUPLICATE' });
    expect(gateway.all('enquiry')[1]?.classificationReason).toContain('same buyer, product and quantity');
  });

  it('treats an old match outside the window as a new enquiry', async () => {
    gateway.seed('enquiry', { dedupeKey: 'lena@example.com|p-bacopa|500', status: 'NEW', createdAt: '2026-10-01T00:00:00.000Z' });

    expect(await ingestEmailEnquiry(gateway, input(), new Date('2026-12-06T05:00:00Z'))).toMatchObject({ status: 'NEW' });
  });

  it('ignores noise without storing it', async () => {
    const result = await ingestEmailEnquiry(gateway, input({ fromAddress: 'mailer-daemon@example.com', subject: 'Undeliverable', text: 'x' }));

    expect(result).toMatchObject({ outcome: 'ignored', classification: 'NOISE', enquiryId: null });
    expect(gateway.all('enquiry')).toEqual([]);
  });

  it('stores only an escalation marker for the excluded party', async () => {
    const result = await ingestEmailEnquiry(gateway, input({ text: 'Statement from SA Rawther Spices P Ltd attached' }));
    const stored = gateway.all('enquiry')[0];

    expect(result).toMatchObject({ outcome: 'escalated', classification: 'ESCALATE' });
    expect(stored).toMatchObject({ classification: 'ESCALATE', sourceMessageId: '<enquiry-1@example.com>' });
    expect(stored?.senderEmail).toBeUndefined();
    expect(stored?.bodyExcerpt).toBeUndefined();
    expect(JSON.stringify(stored)).not.toMatch(/rawther/i);
  });

  it('keys mail without a Message-ID on its receipt', async () => {
    await ingestEmailEnquiry(gateway, input({ messageId: null }));

    expect(gateway.all('enquiry')[0]?.sourceMessageId).toBe('receipt:receipt-1');
  });
});

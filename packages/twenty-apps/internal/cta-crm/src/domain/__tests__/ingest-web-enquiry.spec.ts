import { beforeEach, describe, expect, it } from 'vitest';

import { capturedLeadToIngest, ingestWebEnquiry, readCapturedLead, type CapturedLead } from '../ingest-web-enquiry.command';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const lead = (overrides: Partial<CapturedLead> = {}): CapturedLead => ({
  channel: 'website',
  submissionId: 'sub-1',
  receivedAt: '2026-12-17T06:00:00.000Z',
  contact: { name: 'Mira Example', company: 'Example Foods GmbH', email: 'buyer@example.test', phone: '+49 30 000000', country: 'Germany' },
  enquiry: { product: 'Bacopa extract 20%', quantity: '500 kg', message: 'We need a quotation for regular supply.' },
  externalId: null,
  attribution: { utmSource: 'expo', utmMedium: 'qr', utmCampaign: 'fair-2027', pageUrl: 'https://www.example.test/extracts/bacopa', referrerUrl: null },
  consent: { given: true, textVersion: 'form-text-v1' },
  ...overrides,
});

describe('capturedLeadToIngest', () => {
  it('writes the form as text the mail classifier reads and maps attribution and consent onto the enquiry', () => {
    const { input, overrides } = capturedLeadToIngest(lead());

    expect(input).toMatchObject({ fromAddress: 'buyer@example.test', subject: 'Website enquiry: Bacopa extract 20%', sentAt: '2026-12-17T06:00:00.000Z' });
    expect(input.text).toContain('Website enquiry from Mira Example (Example Foods GmbH), Germany');
    expect(input.text).toContain('Quantity: 500 kg');
    expect(overrides).toEqual({
      source: 'WEBSITE',
      sourceMessageId: 'website:sub-1',
      fallbackDestination: 'Germany',
      fields: { utmSource: 'expo', utmMedium: 'qr', utmCampaign: 'fair-2027', pageUrl: 'https://www.example.test/extracts/bacopa', referrerUrl: null, consentRecord: 'Marketing consent given (text form-text-v1)' },
    });
  });

  it('marks partner posts as API and records an unticked box as no consent', () => {
    const { input, overrides } = capturedLeadToIngest(lead({ channel: 'api', externalId: 'AGENT-77', consent: { given: false, textVersion: null } }));

    expect(overrides).toMatchObject({ source: 'API', sourceMessageId: 'api:sub-1', fields: { consentRecord: 'No marketing consent' } });
    expect(input.text).toContain('Partner reference: AGENT-77');
  });

  it('rejects event data without the fields it needs', () => {
    expect(readCapturedLead({ channel: 'fax', submissionId: 'x', contact: { name: 'A', email: 'a@example.test' } })).toBeUndefined();
    expect(readCapturedLead({ channel: 'api', submissionId: 'x', contact: { name: 'A' } })).toBeUndefined();
  });
});

describe('ingestWebEnquiry', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
    gateway.seed('product', { id: 'p-bacopa', name: 'Bacopa extract 20% bacosides', botanical: 'Bacopa monnieri' });
  });

  it('creates one website enquiry with product, quantity and destination, linked to a known contact', async () => {
    gateway.seed('person', { id: 'person-1', emails: { primaryEmail: 'buyer@example.test' }, companyId: 'company-1' });

    expect(await ingestWebEnquiry(gateway, lead())).toMatchObject({ ok: true, outcome: 'created', classification: 'ENQUIRY', status: 'NEW' });
    expect(gateway.all('enquiry')[0]).toMatchObject({
      source: 'WEBSITE',
      sourceMessageId: 'website:sub-1',
      productId: 'p-bacopa',
      quantityKg: 500,
      destination: 'Germany',
      contactId: 'person-1',
      buyerId: 'company-1',
      utmCampaign: 'fair-2027',
      consentRecord: 'Marketing consent given (text form-text-v1)',
      dedupeKey: 'buyer@example.test|p-bacopa|500',
    });
  });

  it('does not create a second enquiry when the same event is delivered again', async () => {
    await ingestWebEnquiry(gateway, lead());

    expect(await ingestWebEnquiry(gateway, lead())).toMatchObject({ ok: true, outcome: 'already_ingested' });
    expect(gateway.all('enquiry')).toHaveLength(1);
  });

  it('marks the same buyer, product and quantity from mail and then the form as a duplicate', async () => {
    await ingestWebEnquiry(gateway, lead());
    const second = await ingestWebEnquiry(gateway, lead({ submissionId: 'sub-2', channel: 'api' }));

    expect(second).toMatchObject({ outcome: 'created', status: 'DUPLICATE' });
    expect(gateway.all('enquiry')[1]).toMatchObject({ source: 'API' });
  });

  it('applies the same seller-pitch rule as mail', async () => {
    const pitch = lead({ enquiry: { product: null, quantity: null, message: 'We are a leading manufacturer of herbal extracts and introduce our product range.' } });

    expect(await ingestWebEnquiry(gateway, pitch)).toMatchObject({ ok: true, outcome: 'ignored', classification: 'NOISE' });
    expect(gateway.all('enquiry')).toHaveLength(0);
  });

  it('refuses malformed event data', async () => {
    expect(await ingestWebEnquiry(gateway, { channel: 'website' })).toMatchObject({ ok: false, code: 'VALIDATION_FAILED' });
  });
});

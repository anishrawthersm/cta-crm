import { beforeEach, describe, expect, it } from 'vitest';

import { draftQuotation } from '../draft-quotation.command';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const NOW = new Date('2026-12-06T09:00:00Z');
const inr = (rupees: number) => ({ amountMicros: rupees * 1_000_000, currencyCode: 'INR' });

describe('draftQuotation', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
    gateway.seed('product', { id: 'p-1', name: 'Bacopa extract 20%', standardMoqKg: 25 });
    gateway.seed('company', { id: 'buyer-1', name: 'Hamburg Botanicals GmbH' });
    gateway.seed('enquiry', { id: 'enquiry-1', name: 'Bacopa 500 kg', productId: 'p-1', buyerId: 'buyer-1', quantityKg: 500, destination: 'Hamburg' });
    for (const [price, quotedOn] of [[2000, '2026-11-20'], [2200, '2026-10-15'], [2600, '2026-09-01'], [1000, '2025-01-01']] as const) {
      gateway.seed('supplierQuote', { productId: 'p-1', pricePerKg: inr(price), quotedOn });
    }
  });

  it('drafts from the median of recent INR supplier quotes plus margin, as DRAFT only', async () => {
    const result = await draftQuotation(gateway, { enquiryId: 'enquiry-1', actor: 'workspaceMember:anish', incoterm: 'CIF' }, NOW);

    expect(result).toMatchObject({ ok: true, pricePerKg: { amountMicros: 2_530_000_000, currencyCode: 'INR' } });
    expect(gateway.all('quotation')[0]).toMatchObject({
      status: 'DRAFT',
      enquiryId: 'enquiry-1',
      quantityKg: 500,
      moqKg: 25,
      incoterm: 'CIF',
      incotermPlace: 'Hamburg',
      validUntil: '2026-12-21',
      draftBasis: 'median of 3 supplier quote(s) ₹2200.00/kg; margin 15%; drafted by workspaceMember:anish on 2026-12-06; check before sending',
    });
  });

  it('converts to the quoting currency with the given FX rate', async () => {
    const result = await draftQuotation(gateway, { enquiryId: 'enquiry-1', actor: 'a', currency: 'USD', fxRatesToInr: { USD: 84 }, marginPercent: 20 }, NOW);

    expect(result).toMatchObject({ ok: true, pricePerKg: { amountMicros: 31_430_000, currencyCode: 'USD' } });
  });

  it('falls back to the latest quotes when none are recent, and says so', async () => {
    const result = await draftQuotation(gateway, { enquiryId: 'enquiry-1', actor: 'a' }, new Date('2027-12-01T00:00:00Z'));

    expect(result.ok && result.basis).toContain('all older than 120 days');
  });

  it('refuses without a product, supplier quotes or FX rate, and for escalations', async () => {
    gateway.seed('enquiry', { id: 'no-product', name: 'x' });
    gateway.seed('product', { id: 'p-2', name: 'Moringa' });
    gateway.seed('enquiry', { id: 'no-quotes', name: 'y', productId: 'p-2' });
    gateway.seed('company', { id: 'excluded', name: 'SA Rawther Spices P Ltd' });
    gateway.seed('enquiry', { id: 'excluded-enquiry', name: 'z', productId: 'p-1', buyerId: 'excluded' });

    expect(await draftQuotation(gateway, { enquiryId: 'no-product', actor: 'a' }, NOW)).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await draftQuotation(gateway, { enquiryId: 'no-quotes', actor: 'a' }, NOW)).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await draftQuotation(gateway, { enquiryId: 'enquiry-1', actor: 'a', currency: 'EUR' }, NOW)).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await draftQuotation(gateway, { enquiryId: 'excluded-enquiry', actor: 'a' }, NOW)).toMatchObject({ code: 'ESCALATION_REQUIRED' });
    expect(gateway.all('quotation')).toEqual([]);
  });
});

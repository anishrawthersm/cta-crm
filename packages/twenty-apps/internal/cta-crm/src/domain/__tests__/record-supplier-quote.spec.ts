import { beforeEach, describe, expect, it } from 'vitest';

import { recordSupplierQuote, type RecordSupplierQuoteInput } from '../record-supplier-quote.command';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const input = (overrides: Partial<RecordSupplierQuoteInput> = {}): RecordSupplierQuoteInput => ({
  sourceReference: 'extract-purchase-agent:2026-12-06:row-14',
  supplierName: 'Sri Herbal Extracts Pvt. Ltd.',
  supplierGstin: '29abcde1234f1z5',
  productName: 'Ashwagandha extract 5% withanolides',
  price: 1450,
  currency: 'INR',
  quantity: 1,
  quantityUnit: 'MT',
  location: 'Bengaluru',
  quotedOn: '2026-12-05',
  agent: 'extract-purchase-agent',
  ...overrides,
});

describe('recordSupplierQuote', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
  });

  it('creates the quote with a new supplier and product, then treats a retry as already recorded', async () => {
    const first = await recordSupplierQuote(gateway, input());
    const retry = await recordSupplierQuote(gateway, input());

    expect(first).toMatchObject({ ok: true, outcome: 'created' });
    expect(retry).toMatchObject({ ok: true, outcome: 'already_recorded' });
    expect(gateway.all('supplierQuote')).toEqual([
      expect.objectContaining({ pricePerKg: { amountMicros: 1_450_000_000, currencyCode: 'INR' }, quantityKg: 1000, quotedOn: '2026-12-05', location: 'Bengaluru' }),
    ]);
    expect(gateway.all('company')[0]).toMatchObject({ name: 'Sri Herbal Extracts Pvt. Ltd.', partyType: 'SUPPLIER', gstin: '29ABCDE1234F1Z5' });
  });

  it('reuses an existing supplier and product and converts per-MT prices to per-kg', async () => {
    gateway.seed('company', { id: 'c1', name: 'Sri Herbal Extracts Pvt. Ltd.' });
    gateway.seed('product', { id: 'p1', name: 'Ashwagandha extract 5% withanolides' });

    const result = await recordSupplierQuote(gateway, input({ sourceReference: 'ref-2', price: 1_400_000, priceUnit: 'MT' }));

    expect(result).toMatchObject({ supplierId: 'c1', productId: 'p1' });
    expect(gateway.all('supplierQuote')[0]?.pricePerKg).toEqual({ amountMicros: 1_400_000_000, currencyCode: 'INR' });
    expect(gateway.all('company')).toHaveLength(1);
  });

  it('validates input and escalates the excluded party without writing', async () => {
    expect(await recordSupplierQuote(gateway, input({ sourceReference: ' ' }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await recordSupplierQuote(gateway, input({ price: 0 }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await recordSupplierQuote(gateway, input({ priceUnit: 'litre' }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await recordSupplierQuote(gateway, input({ currency: 'rupees' }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await recordSupplierQuote(gateway, input({ quotedOn: '05/12/2026' }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await recordSupplierQuote(gateway, input({ supplierName: 'SA Rawther Spices P Ltd' }))).toMatchObject({ code: 'ESCALATION_REQUIRED' });
    expect(gateway.all('supplierQuote')).toEqual([]);
    expect(gateway.all('company')).toEqual([]);
  });
});

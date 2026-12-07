import { beforeEach, describe, expect, it } from 'vitest';

import { requestOrder } from '../request-order.command';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';

const TERMS = { revision: 2, pricePerKg: { amountMicros: '42500000', currencyCode: 'USD' }, quantityKg: 500, incoterm: 'CIF', incotermPlace: 'Hamburg', paymentTerms: 'LC at sight', leadTimeDays: 21 };

describe('requestOrder', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
    gateway.seed('company', { id: 'buyer-1', name: 'Hamburg Botanicals GmbH', gstin: null });
    gateway.seed('enquiry', { id: 'enquiry-1', buyerId: 'buyer-1', productId: 'p-1' });
  });

  it('creates one order request from the frozen terms, however often it is called', async () => {
    gateway.seed('quotation', { id: 'q-1', name: 'Q-1', status: 'WON', enquiryId: 'enquiry-1', acceptedTerms: TERMS, acceptedTermsHash: 'hash-1', pricePerKg: { amountMicros: 1, currencyCode: 'USD' } });

    const first = await requestOrder(gateway, { quotationId: 'q-1', actor: 'anish' }, new Date('2026-12-07T09:00:00Z'));
    const retry = await requestOrder(gateway, { quotationId: 'q-1', actor: 'anish' });

    expect(first).toMatchObject({ ok: true, outcome: 'created', requestKey: 'quotation:q-1:rev:2' });
    expect(retry).toMatchObject({ ok: true, outcome: 'already_requested', orderRequestId: first.ok ? first.orderRequestId : '' });
    expect(gateway.all('orderRequest')).toHaveLength(1);
    expect(gateway.all('orderRequest')[0]).toMatchObject({
      status: 'PENDING',
      quotationId: 'q-1',
      acceptedTermsHash: 'hash-1',
      requestedAt: '2026-12-07T09:00:00.000Z',
      payload: {
        schemaVersion: 'order-request-v1',
        buyer: { id: 'buyer-1', name: 'Hamburg Botanicals GmbH' },
        lines: [{ lineId: 'q-1:1', productId: 'p-1', quantityKg: 500, pricePerKg: { amountMicros: '42500000', currencyCode: 'USD' } }],
        terms: { incoterm: 'CIF', incotermPlace: 'Hamburg', paymentTerms: 'LC at sight', leadTimeDays: 21 },
      },
    });
  });

  it('refuses quotations that are not won with frozen terms, and escalates the excluded party', async () => {
    gateway.seed('quotation', { id: 'sent', status: 'SENT' });
    gateway.seed('company', { id: 'excluded', name: 'SA Rawther Spices P Ltd' });
    gateway.seed('enquiry', { id: 'enquiry-x', buyerId: 'excluded' });
    gateway.seed('quotation', { id: 'q-x', status: 'WON', enquiryId: 'enquiry-x', acceptedTerms: TERMS, acceptedTermsHash: 'h' });

    expect(await requestOrder(gateway, { quotationId: 'missing', actor: 'a' })).toMatchObject({ code: 'NOT_FOUND' });
    expect(await requestOrder(gateway, { quotationId: 'sent', actor: 'a' })).toMatchObject({ code: 'TRANSITION_NOT_ALLOWED' });
    expect(await requestOrder(gateway, { quotationId: 'q-x', actor: 'a' })).toMatchObject({ code: 'ESCALATION_REQUIRED' });
    expect(gateway.all('orderRequest')).toEqual([]);
  });
});

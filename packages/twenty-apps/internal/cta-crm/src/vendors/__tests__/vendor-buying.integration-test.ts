import { beforeAll, describe, expect, it } from 'vitest';

import { graphql, uniqueSuffix } from 'src/__tests__/twenty-test-client';

import { act, APPROVER, approveLiveVendor, BUYER, configureVendorTeam, daysFromNow, must, QUALITY } from './live-vendor-kit';

describe('buying on a live Twenty', () => {
  beforeAll(configureVendorTeam);

  it('goes from two quotes to released goods', async () => {
    const suffix = uniqueSuffix();
    const first = await approveLiveVendor(`First ${suffix}`);
    const second = await approveLiveVendor(`Second ${suffix}`, first.productId);

    const request = (await must(BUYER, 'start-price-request', { productId: first.productId, category: 'RAW_BOTANICAL', quantityKg: 100, deliverySite: 'Plant 1' })).recordId;
    await must(BUYER, 'ask-vendor', { vendorId: first.vendorId }, request);
    await must(BUYER, 'ask-vendor', { vendorId: second.vendorId }, request);
    await must(BUYER, 'open-price-request', { closesOn: daysFromNow(3) }, request);
    await must(BUYER, 'record-bid', { vendorId: first.vendorId, pricePerKg: 110, currency: 'INR', priceBasis: 'DELIVERED', leadTimeDays: 7, paymentDays: 30 }, request);
    await must(BUYER, 'record-bid', { vendorId: first.vendorId, pricePerKg: 100, currency: 'INR', priceBasis: 'DELIVERED', leadTimeDays: 7, paymentDays: 30 }, request);
    await must(BUYER, 'record-bid', { vendorId: second.vendorId, pricePerKg: 1.5, currency: 'USD', priceBasis: 'EX_WORKS', freightTotal: 20, leadTimeDays: 10, paymentDays: 15 }, request);
    for (const vendorId of [first.vendorId, second.vendorId]) await must(QUALITY, 'score-vendor-quality', { vendorId, score: 80, reason: 'Good samples' }, request);
    const closed = await must(BUYER, 'close-price-request', {}, request);
    expect(closed.message).toContain(`First ${suffix} has the best total`);

    const { supplierQuotes } = await graphql<{ supplierQuotes: { edges: { node: { id: string; bidStatus: string; vendorId: string; landedPerKgInr: number } }[] } }>(
      'query ($id: UUID!) { supplierQuotes(filter: { priceRequestId: { eq: $id } }) { edges { node { id bidStatus vendorId landedPerKgInr } } } }',
      { id: request },
    );
    const quotes = supplierQuotes.edges.map((edge) => edge.node);
    expect(quotes.map((quote) => quote.bidStatus).sort()).toEqual(['CURRENT', 'CURRENT', 'SUPERSEDED']);
    expect(quotes.find((quote) => quote.vendorId === second.vendorId)?.landedPerKgInr).toBeCloseTo(142.8, 5);
    const quoteOf = (vendorId: string) => quotes.find((quote) => quote.vendorId === vendorId && quote.bidStatus === 'CURRENT')!.id;

    const awards = await Promise.all([
      must(BUYER, 'propose-award', { priceRequestId: request, supplierQuoteId: quoteOf(first.vendorId), quantityKg: 70, justification: 'Best total' }),
      must(BUYER, 'propose-award', { priceRequestId: request, supplierQuoteId: quoteOf(second.vendorId), quantityKg: 70, justification: 'Second source' }),
    ]);
    const decided = await Promise.all(awards.map((award) => act(APPROVER, 'approve-award', {}, award.recordId)));
    expect(decided.filter((answer) => answer.ok)).toHaveLength(1);
    const award = awards[decided.findIndex((answer) => answer.ok)]!;

    const order = (await must(BUYER, 'raise-order', { vendorAwardId: award.recordId, deliverBy: daysFromNow(14), paymentDays: 30 })).recordId;
    expect(await act(BUYER, 'approve-order', {}, order)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    await must(APPROVER, 'approve-order', {}, order);
    await must(BUYER, 'record-order-sent', { sentVia: 'email' }, order);

    const spec = (await must(BUYER, 'draft-spec', { productId: first.productId })).recordId;
    await must(BUYER, 'set-limit', { label: 'Lead', maximum: 3, unit: 'ppm' }, spec);
    await must(QUALITY, 'approve-spec', {}, spec);
    const lot = (await must(BUYER, 'receive-goods', { purchaseOrderId: order, supplierLot: `L-${suffix}`, receivedKg: 70, receivedOn: daysFromNow(0) })).recordId;
    await must(QUALITY, 'record-test', { test: 'Lead', value: '<0.5', lab: 'Test lab' }, lot);
    await must(QUALITY, 'release-lot', { acceptedKg: 68 }, lot);
    await must(BUYER, 'use-lot', { batch: `B-${suffix}`, quantityKg: 20, customer: 'Sample Buyer' }, lot);

    const { purchaseOrder } = await graphql<{ purchaseOrder: { status: string; receivedKg: number; acceptedKg: number } }>('query ($id: UUID!) { purchaseOrder(filter: { id: { eq: $id } }) { status receivedKg acceptedKg } }', { id: order });
    expect(purchaseOrder).toEqual({ status: 'PART_RECEIVED', receivedKg: 70, acceptedKg: 68 });
    expect((await must(QUALITY, 'recall-lot', { reason: 'Test recall' }, lot)).message).toContain(`B-${suffix}`);
  });
});

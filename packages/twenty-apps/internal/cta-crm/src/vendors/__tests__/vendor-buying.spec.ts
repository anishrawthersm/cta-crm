import { describe, expect, it } from 'vitest';

import { weightedTotal } from 'src/vendors/domain/compare-bids';
import { landedCost } from 'src/vendors/domain/landed-cost';
import { judgeTests, traceLots, type SpecLimit, type TestResult } from 'src/vendors/domain/lot-quality';

import { addProduct, approvedVendor, APPROVER, BUYER, createKit, QUALITY, type VendorTestKit } from './vendor-test-kit';

const usd = (amount: number) => ({ amountMicros: amount * 1_000_000, currencyCode: 'USD' });
const DAY = 86_400_000;

const twoVendorRequest = async (kit: VendorTestKit, quantityKg = 100) => {
  const productId = addProduct(kit, 'Bacopa herb');
  const first = await approvedVendor(kit, 'Green Farm', productId);
  const second = await approvedVendor(kit, 'Hill Growers', productId);
  const request = (await kit.must(BUYER, 'start-price-request', { productId, category: 'RAW_BOTANICAL', quantityKg, deliverySite: 'Plant 1' })).recordId;
  await kit.must(BUYER, 'ask-vendor', { vendorId: first.vendorId }, request);
  await kit.must(BUYER, 'ask-vendor', { vendorId: second.vendorId }, request);
  await kit.must(BUYER, 'open-price-request', { closesOn: '2027-01-15' }, request);
  return { productId, first, second, request };
};

const bid = (kit: VendorTestKit, request: string, vendorId: string, pricePerKg: number, extra: Record<string, unknown> = {}) =>
  kit.must(BUYER, 'record-bid', { vendorId, pricePerKg, currency: 'INR', priceBasis: 'DELIVERED', leadTimeDays: 10, paymentDays: 30, ...extra }, request);

const comparedRequest = async (kit: VendorTestKit, quantityKg = 100) => {
  const setup = await twoVendorRequest(kit, quantityKg);
  await bid(kit, setup.request, setup.first.vendorId, 100);
  await bid(kit, setup.request, setup.second.vendorId, 125);
  for (const vendorId of [setup.first.vendorId, setup.second.vendorId]) await kit.must(QUALITY, 'score-vendor-quality', { vendorId, score: 80, reason: 'Two good samples' }, setup.request);
  await kit.must(BUYER, 'close-price-request', {}, setup.request);
  const quotes = kit.gateway.all('supplierQuote').filter((quote) => quote.priceRequestId === setup.request);
  return { ...setup, firstQuote: quotes.find((quote) => quote.vendorId === setup.first.vendorId)!.id, secondQuote: quotes.find((quote) => quote.vendorId === setup.second.vendorId)!.id };
};

const issuedOrder = async (kit: VendorTestKit, quantityKg = 100) => {
  const vendor = await approvedVendor(kit);
  const order = (await kit.must(BUYER, 'raise-order', { vendorApprovalId: vendor.approvalId, quantityKg, pricePerKg: 100, reason: 'Repeat of the last order', deliverBy: '2027-02-01', paymentDays: 30 })).recordId;
  await kit.must(APPROVER, 'approve-order', {}, order);
  await kit.must(BUYER, 'record-order-sent', { sentVia: 'email' }, order);
  return { ...vendor, order };
};

const approvedSpec = async (kit: VendorTestKit, productId: string) => {
  const spec = (await kit.must(BUYER, 'draft-spec', { productId })).recordId;
  await kit.must(BUYER, 'set-limit', { label: 'Lead', maximum: 3, unit: 'ppm' }, spec);
  await kit.must(BUYER, 'set-limit', { label: 'Salmonella', expected: 'Absent in 25 g' }, spec);
  await kit.must(BUYER, 'set-limit', { label: 'Colour', expected: 'Green', isOptional: true }, spec);
  await kit.must(QUALITY, 'approve-spec', {}, spec);
  return spec;
};

const receive = (kit: VendorTestKit, order: string, supplierLot: string, receivedKg: number) => kit.act(BUYER, 'receive-goods', { purchaseOrderId: order, supplierLot, receivedKg, receivedOn: '2027-01-10' });
const passTests = async (kit: VendorTestKit, lot: string) => {
  await kit.must(QUALITY, 'record-test', { test: 'Lead', value: '<0.5', lab: 'Test lab' }, lot);
  await kit.must(QUALITY, 'record-test', { test: 'Salmonella', value: 'absent in 25 g', lab: 'Test lab' }, lot);
};

describe('comparing quotes', () => {
  it('SRC-05: adds freight and other charges to the goods, and needs a dated exchange rate', () => {
    const quote = { pricePerKg: usd(40), freightTotal: usd(300), otherCharges: usd(100) };
    expect(landedCost(quote, 100, { fxRatesToInr: { USD: 1 }, fxRatesAsOf: '2027-01-09' })).toMatchObject({ ok: true, cost: { totalInr: 4400, perKgInr: 44 } });
    expect(landedCost(quote, 100, { fxRatesToInr: { USD: 80 } })).toMatchObject({ ok: false, problem: expect.stringContaining('no date') });
    expect(landedCost(quote, 100, { fxRatesToInr: {}, fxRatesAsOf: '2027-01-09' })).toMatchObject({ ok: false, problem: expect.stringContaining('no exchange rate') });
  });

  it('SRC-06: weights scores and shows no total when one is missing', () => {
    const weights = { cost: 50, quality: 30, delivery: 20, payment: 0 };
    expect(weightedTotal(weights, { cost: 80, quality: 90, delivery: 70 })).toBe(81);
    expect(weightedTotal(weights, { cost: 80, quality: null, delivery: 70 })).toBeUndefined();
    expect(weightedTotal({ ...weights, cost: 60 }, { cost: 80, quality: 90, delivery: 70 })).toBeUndefined();
  });

  it('SRC-01: refuses weights that do not add up to 100', async () => {
    const kit = createKit();
    const productId = addProduct(kit, 'Bacopa herb');
    expect(await kit.act(BUYER, 'start-price-request', { productId, category: 'RAW_BOTANICAL', quantityKg: 10, deliverySite: 'Plant 1', costWeight: 50, qualityWeight: 30 })).toMatchObject({ ok: false, message: expect.stringContaining('100') });
  });

  it('SRC-03: keeps vendor names out of answers that everyone reads', async () => {
    const kit = createKit();
    const { request } = await twoVendorRequest(kit);
    expect(await kit.act(BUYER, 'answer-question', { question: 'Green Farm asks about moisture', answer: '10% at most' }, request)).toMatchObject({ ok: false });
    await kit.must(BUYER, 'answer-question', { question: 'What moisture is allowed?', answer: '10% at most' }, request);
  });

  it('SRC-04: keeps every revision, uses the latest and sets late quotes aside', async () => {
    const kit = createKit();
    const { request, first, second } = await twoVendorRequest(kit);
    await bid(kit, request, first.vendorId, 110);
    await bid(kit, request, first.vendorId, 100);
    kit.settings.now = new Date(kit.settings.now.getTime() + 6 * DAY);
    expect(await bid(kit, request, second.vendorId, 1)).toMatchObject({ message: expect.stringContaining('late') });
    const quotes = kit.gateway.all('supplierQuote').filter((quote) => quote.priceRequestId === request);
    expect(quotes.map((quote) => [quote.revision, quote.bidStatus])).toEqual([[1, 'SUPERSEDED'], [2, 'CURRENT'], [1, 'LATE']]);
    const closed = await kit.must(BUYER, 'close-price-request', {}, request);
    expect(closed.data).toMatchObject({ comparison: { bids: [{ vendorName: 'Green Farm', price: 'INR 100' }] } });
  });

  it('SRC-04: needs a reason to close early while a vendor may still quote', async () => {
    const kit = createKit();
    const { request, first } = await twoVendorRequest(kit);
    await bid(kit, request, first.vendorId, 100);
    expect(await kit.act(BUYER, 'close-price-request', {}, request)).toMatchObject({ ok: false, message: expect.stringContaining('Hill Growers') });
    await kit.must(BUYER, 'close-price-request', { earlyReason: 'Material needed now' }, request);
  });

  it('SRC-06: recommends nobody while a quote is not fully scored', async () => {
    const kit = createKit();
    const { request, first, second } = await twoVendorRequest(kit);
    await bid(kit, request, first.vendorId, 100);
    await bid(kit, request, second.vendorId, 125);
    await kit.must(QUALITY, 'score-vendor-quality', { vendorId: first.vendorId, score: 80, reason: 'Good sample' }, request);
    expect((await kit.must(BUYER, 'close-price-request', {}, request)).data).toMatchObject({ comparison: { recommendation: expect.stringContaining('No recommendation yet: Hill Growers') } });
    expect((await kit.must(QUALITY, 'score-vendor-quality', { vendorId: second.vendorId, score: 70, reason: 'Fair sample' }, request)).message).toContain('70');
    expect((await kit.must(BUYER, 'compare-again', {}, request)).message).toContain('Green Farm has the best total');
  });
});

describe('awards', () => {
  it('SRC-07: splits a request and never awards more than was asked for', async () => {
    const kit = createKit();
    const { request, firstQuote, secondQuote } = await comparedRequest(kit);
    const award = async (supplierQuoteId: string, quantityKg: number) => (await kit.must(BUYER, 'propose-award', { priceRequestId: request, supplierQuoteId, quantityKg, justification: 'Second source' })).recordId;
    const large = await award(firstQuote, 70);
    const small = await award(secondQuote, 30);
    const extra = await award(secondQuote, 40);
    await kit.must(APPROVER, 'approve-award', {}, large);
    expect(await kit.act(APPROVER, 'approve-award', {}, extra)).toMatchObject({ ok: false, message: expect.stringContaining('Only 30 kg') });
    await kit.must(APPROVER, 'approve-award', {}, small);
    expect(await kit.gateway.findRecord('priceRequest', request)).toMatchObject({ status: 'AWARDED', allocations: { [large]: 70, [small]: 30 } });
  });

  it('SRC-08: needs a second person, and a fresh proposal when the price changes', async () => {
    const kit = createKit();
    const { request, firstQuote } = await comparedRequest(kit);
    const own = (await kit.must(APPROVER, 'propose-award', { priceRequestId: request, supplierQuoteId: firstQuote, quantityKg: 10, justification: 'Best total' })).recordId;
    expect(await kit.act(APPROVER, 'approve-award', {}, own)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    const other = (await kit.must(BUYER, 'propose-award', { priceRequestId: request, supplierQuoteId: firstQuote, quantityKg: 10, justification: 'Best total' })).recordId;
    await kit.gateway.updateRecord('supplierQuote', firstQuote, { pricePerKg: { amountMicros: 1, currencyCode: 'INR' } });
    expect(await kit.act(APPROVER, 'approve-award', {}, other)).toMatchObject({ ok: false, message: expect.stringContaining('quote changed') });
  });

  it('SRC-07: refuses a vendor whose approval no longer holds', async () => {
    const kit = createKit();
    const { request, firstQuote, first } = await comparedRequest(kit);
    await kit.must(APPROVER, 'suspend-approval', { reason: 'Failed audit' }, first.approvalId);
    expect(await kit.act(BUYER, 'propose-award', { priceRequestId: request, supplierQuoteId: firstQuote, quantityKg: 10, justification: 'Best total' })).toMatchObject({ ok: false, message: expect.stringContaining('suspended') });
  });
});

describe('purchase orders', () => {
  it('BUY-01: refuses an order outside the approval, whoever raises it', async () => {
    const kit = createKit();
    const { approvalId, vendorId } = await approvedVendor(kit);
    const terms = { vendorApprovalId: approvalId, pricePerKg: 100, reason: 'Urgent', deliverBy: '2027-02-01', paymentDays: 30 };
    expect(await kit.act(APPROVER, 'raise-order', { ...terms, quantityKg: 6000 })).toMatchObject({ ok: false, message: expect.stringContaining('above the approved limit') });
    await kit.must(BUYER, 'hold-vendor', { reason: 'Payment dispute' }, vendorId);
    expect(await kit.act(BUYER, 'raise-order', { ...terms, quantityKg: 10 })).toMatchObject({ ok: false, message: expect.stringContaining('hold') });
  });

  it('BUY-01: makes one order per award, even when the button is pressed twice', async () => {
    const kit = createKit();
    const { request, firstQuote } = await comparedRequest(kit);
    const award = (await kit.must(BUYER, 'propose-award', { priceRequestId: request, supplierQuoteId: firstQuote, quantityKg: 50, justification: 'Best total' })).recordId;
    await kit.must(APPROVER, 'approve-award', {}, award);
    const raise = () => kit.act(BUYER, 'raise-order', { vendorAwardId: award, deliverBy: '2027-02-01', paymentDays: 30 });
    expect([await raise(), await raise()]).toMatchObject([{ ok: true, isRepeat: false }, { ok: true, isRepeat: true }]);
    expect(kit.gateway.all('purchaseOrder')).toHaveLength(1);
  });

  it('BUY-03: a changed order needs approval again and keeps the earlier terms', async () => {
    const kit = createKit();
    const { order } = await issuedOrder(kit);
    await kit.must(BUYER, 'change-order', { quantityKg: 200, reason: 'Bigger batch' }, order);
    expect(await receive(kit, order, 'L-1', 50)).toMatchObject({ ok: false });
    expect(await kit.gateway.findRecord('purchaseOrder', order)).toMatchObject({ status: 'DRAFT', revision: 2, approvedHash: null, revisions: [{ revision: 1, quantityKg: 100 }] });
    await kit.must(APPROVER, 'approve-order', {}, order);
    await kit.gateway.updateRecord('purchaseOrder', order, { quantityKg: 900 });
    expect(await kit.act(BUYER, 'record-order-sent', { sentVia: 'email' }, order)).toMatchObject({ ok: false, message: expect.stringContaining('edited after approval') });
  });

  it('CTR-04: orders draw on an agreement up to its ceiling and give it back when cancelled', async () => {
    const kit = createKit();
    const { approvalId, vendorId } = await approvedVendor(kit);
    const agreement = kit.gateway.seed('vendorAgreement', { name: 'Yearly supply', vendorId, status: 'EXECUTED', startsOn: '2027-01-01', endsOn: '2027-12-31', ceilingInr: 15_000, drawnInr: 0, draws: {}, stateVersion: 1 }).id;
    const raise = async () => (await kit.must(BUYER, 'raise-order', { vendorApprovalId: approvalId, quantityKg: 100, pricePerKg: 100, reason: 'Under the agreement', deliverBy: '2027-02-01', paymentDays: 30, vendorAgreementId: agreement })).recordId;
    const first = await raise();
    kit.settings.now = new Date(kit.settings.now.getTime() + 1000);
    const second = await raise();
    await kit.must(APPROVER, 'approve-order', {}, first);
    expect(await kit.act(APPROVER, 'approve-order', {}, second)).toMatchObject({ ok: false, message: expect.stringContaining('Only ₹5000') });
    await kit.must(BUYER, 'cancel-order', { reason: 'Not needed' }, first);
    await kit.must(APPROVER, 'approve-order', {}, second);
    expect(await kit.gateway.findRecord('vendorAgreement', agreement)).toMatchObject({ drawnInr: 10_000, draws: { [second]: 10_000 } });
  });
});

describe('goods and quality', () => {
  const limits: SpecLimit[] = [
    { code: 'LEAD', label: 'Lead', unit: 'ppm', minimum: null, maximum: 3, expected: null, method: null, isRequired: true },
    { code: 'BACOSIDES', label: 'Bacosides', unit: '%', minimum: 20, maximum: null, expected: null, method: null, isRequired: true },
  ];
  const result = (code: string, value: string): TestResult => ({ code, value, lab: 'L', method: null, reference: null, replacesReason: null, by: 'x', at: 'x' });

  it('QLT-02: reads "not detected" and "<" as laboratories mean them', () => {
    expect(judgeTests(limits, [result('LEAD', 'ND'), result('BACOSIDES', '24')]).verdict).toBe('PASS');
    expect(judgeTests(limits, [result('LEAD', '<0.1'), result('BACOSIDES', '<24')]).verdict).toBe('FAIL');
    expect(judgeTests(limits, [result('LEAD', 'pending'), result('BACOSIDES', '24')]).verdict).toBe('FAIL');
    expect(judgeTests(limits, [result('LEAD', '1')]).verdict).toBe('INCOMPLETE');
    expect(judgeTests([], []).verdict).toBe('NOT_TESTED');
  });

  it('BUY-05: keeps lots apart, refuses too much, and counts only released goods as accepted', async () => {
    const kit = createKit();
    const { order, productId } = await issuedOrder(kit);
    await approvedSpec(kit, productId);
    const first = await receive(kit, order, 'L-1', 60);
    expect(await receive(kit, order, 'L-3', 50)).toMatchObject({ ok: false, message: expect.stringContaining('At most 45 kg') });
    const second = await receive(kit, order, 'L-2', 40);
    if (!first.ok || !second.ok) throw new Error('not received');
    expect(await kit.gateway.findRecord('purchaseOrder', order)).toMatchObject({ status: 'RECEIVED', receivedKg: 100, acceptedKg: 0 });
    await passTests(kit, first.recordId);
    await kit.must(QUALITY, 'release-lot', { acceptedKg: 55 }, first.recordId);
    await kit.must(QUALITY, 'reject-lot', { reason: 'Mould' }, second.recordId);
    expect(await kit.gateway.findRecord('purchaseOrder', order)).toMatchObject({ status: 'PART_RECEIVED', receivedKg: 100, acceptedKg: 55 });
    expect(await receive(kit, order, 'L-4', 45)).toMatchObject({ ok: true });
    expect(await kit.act(BUYER, 'return-goods', { quantityKg: 41, proof: 'RN-1' }, second.recordId)).toMatchObject({ ok: false });
    await kit.must(BUYER, 'return-goods', { quantityKg: 40, proof: 'RN-1' }, second.recordId);
  });

  it('QLT-03: releases only on a full pass, by quality, and never by the person who received it', async () => {
    const kit = createKit();
    const { order, productId } = await issuedOrder(kit);
    const lot = await receive(kit, order, 'L-1', 100);
    if (!lot.ok) throw new Error(lot.message);
    expect(await kit.act(QUALITY, 'record-test', { test: 'Lead', value: '1', lab: 'Test lab' }, lot.recordId)).toMatchObject({ ok: false, message: expect.stringContaining('no approved quality specification') });
    await approvedSpec(kit, productId);
    await kit.must(QUALITY, 'record-test', { test: 'Lead', value: '4', lab: 'Test lab' }, lot.recordId);
    expect(await kit.act(QUALITY, 'release-lot', {}, lot.recordId)).toMatchObject({ ok: false, message: expect.stringContaining('Lead is 4') });
    expect(await kit.act(QUALITY, 'record-test', { test: 'Lead', value: '1', lab: 'Test lab' }, lot.recordId)).toMatchObject({ ok: false, message: expect.stringContaining('tested again') });
    await kit.must(QUALITY, 'record-test', { test: 'Lead', value: '1', lab: 'Test lab', replacesReason: 'Sample was mixed up' }, lot.recordId);
    expect(await kit.act(QUALITY, 'release-lot', {}, lot.recordId)).toMatchObject({ ok: false, message: expect.stringContaining('Still to test: Salmonella') });
    await kit.must(QUALITY, 'record-test', { test: 'Salmonella', value: 'Absent in 25 g', lab: 'Test lab' }, lot.recordId);
    expect(await kit.act(BUYER, 'release-lot', {}, lot.recordId)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    await kit.must(QUALITY, 'release-lot', {}, lot.recordId);
    expect((await kit.gateway.findRecord('materialLot', lot.recordId))?.testResults).toHaveLength(3);
  });

  it('QLT-02: a specification edited after approval stops counting', async () => {
    const kit = createKit();
    const { order, productId } = await issuedOrder(kit);
    const spec = await approvedSpec(kit, productId);
    const lot = await receive(kit, order, 'L-1', 100);
    if (!lot.ok) throw new Error(lot.message);
    await passTests(kit, lot.recordId);
    await kit.gateway.updateRecord('qualitySpec', spec, { limits: [] });
    expect(await kit.act(QUALITY, 'release-lot', {}, lot.recordId)).toMatchObject({ ok: false, message: expect.stringContaining('no approved quality specification') });
  });

  it('QLT-05: traces a lot to batches and customers, and a batch back to its lots', async () => {
    const kit = createKit();
    const { order, productId } = await issuedOrder(kit);
    await approvedSpec(kit, productId);
    const lots: string[] = [];
    for (const [supplierLot, kilos] of [['L-1', 60], ['L-2', 40]] as const) {
      const lot = await receive(kit, order, supplierLot, kilos);
      if (!lot.ok) throw new Error(lot.message);
      await passTests(kit, lot.recordId);
      await kit.must(QUALITY, 'release-lot', {}, lot.recordId);
      lots.push(lot.recordId);
    }
    await kit.must(BUYER, 'use-lot', { batch: 'B-1', quantityKg: 50, customer: 'Sample Buyer', dispatch: 'INV-1' }, lots[0]);
    await kit.must(BUYER, 'use-lot', { batch: 'B-1', quantityKg: 10 }, lots[1]);
    expect(await kit.act(BUYER, 'use-lot', { batch: 'B-2', quantityKg: 11 }, lots[0])).toMatchObject({ ok: false, message: expect.stringContaining('10 kg') });
    const all = kit.gateway.all('materialLot').filter((lot) => lot.kind === 'SUPPLY');
    expect(traceLots(all, 'l-1').uses).toEqual([expect.objectContaining({ batch: 'B-1', customer: 'Sample Buyer' })]);
    expect(traceLots(all, 'b-1').lots.map((lot) => lot.supplierLot)).toEqual(['L-1', 'L-2']);
    expect((await kit.must(QUALITY, 'recall-lot', { reason: 'Customer complaint' }, lots[0])).message).toContain('B-1');
    expect(await kit.act(BUYER, 'use-lot', { batch: 'B-2', quantityKg: 1 }, lots[0])).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
  });

  it('QLT-04: a major issue blocks orders until a second person confirms that the fix worked', async () => {
    const kit = createKit();
    const { vendorId, approvalId } = await approvedVendor(kit);
    const issue = (await kit.must(BUYER, 'open-issue', { vendorId, severity: 'MAJOR', category: 'QUALITY', description: 'Mould in the last lot', ownerName: 'Test Buyer', dueOn: '2027-01-20' })).recordId;
    const order = () => kit.act(BUYER, 'raise-order', { vendorApprovalId: approvalId, quantityKg: 10, pricePerKg: 100, reason: 'Trial', deliverBy: '2027-02-01', paymentDays: 30 });
    expect(await order()).toMatchObject({ ok: false });
    expect(await kit.act(QUALITY, 'close-minor-issue', { reason: 'Fine' }, issue)).toMatchObject({ ok: false });
    await kit.must(BUYER, 'contain-issue', { containment: 'Lot set aside' }, issue);
    await kit.must(BUYER, 'plan-fix', { rootCause: 'Wet storage', correctiveAction: 'Dry store', ownerName: 'Vendor', dueOn: '2027-01-25' }, issue);
    await kit.must(QUALITY, 'confirm-fix', { proof: 'Photos of the store' }, issue);
    expect(await kit.act(QUALITY, 'check-effect', { outcome: 'WORKED', grounds: 'Two clean lots' }, issue)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    expect(await order()).toMatchObject({ ok: false });
  });
});

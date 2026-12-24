import { describe, expect, it } from 'vitest';

import { agreementAlert, noticeDeadline } from 'src/vendors/domain/agreement';
import { financialYear, matchBill, normalizeInvoiceNumber, payByDate } from 'src/vendors/domain/bill-match';
import { isSameContact, maskedReferenceProblem } from 'src/vendors/domain/payee';
import { addDays } from 'src/vendors/domain/record-values';
import { scoreMetrics, type Metric } from 'src/vendors/domain/scorecard';

import { approvedSpec, approvedVendor, APPROVER, BUYER, createKit, FINANCE, issuedOrder, QUALITY, receive, releasedLot, SECOND_FINANCE, verifiedPayee, type VendorTestKit } from './vendor-test-kit';

const inr = (amount: number) => ({ amountMicros: amount * 1_000_000, currencyCode: 'INR' });

const acceptedOrder = async (kit: VendorTestKit, acceptedKg = 75) => {
  const setup = await issuedOrder(kit);
  await approvedSpec(kit, setup.productId);
  await releasedLot(kit, setup.order, 'L-1', 100, acceptedKg);
  return setup;
};
const enterBill = (kit: VendorTestKit, purchaseOrderId: string, invoiceNumber: string, quantityKg: number, extra: Record<string, unknown> = {}) =>
  kit.act(BUYER, 'record-bill', { purchaseOrderId, kind: 'INVOICE', invoiceNumber, billDate: '2027-01-09', quantityKg, pricePerKg: 100, ...extra });
const billed = async (...args: Parameters<typeof enterBill>) => {
  const result = await enterBill(...args);
  if (!result.ok) throw new Error(result.message);
  return result.recordId;
};

describe('bills', () => {
  it('FIN-06: pays only for accepted goods not yet billed', () => {
    const order = { id: 'o', pricePerKg: inr(20), acceptedKg: 75, billings: { earlier: { quantityKg: 30 } } };
    const bill = { id: 'b', quantityKg: 50, price: { amount: 20, currency: 'INR' }, taxAmount: 0, paidAmount: 0, credits: 0 };
    expect(matchBill(order, bill, 0)).toMatchObject({ matchedKg: 45, payableAmount: 900, heldAmount: 100, reasons: [expect.stringContaining('5 kg is above')] });
    expect(matchBill(order, { ...bill, quantityKg: 10, price: { amount: 22, currency: 'INR' } }, 0)).toMatchObject({ payableAmount: 200, heldAmount: 20 });
    expect(matchBill(order, { ...bill, quantityKg: 10, taxAmount: 10 }, 0)).toMatchObject({ payableAmount: 210, heldAmount: 0 });
    expect(matchBill(order, { ...bill, price: { amount: 20, currency: 'USD' } }, 0)).toMatchObject({ matchedKg: 0, payableAmount: 0 });
  });

  it('FIN-05: knows the same number written two ways, per financial year and kind', async () => {
    expect(normalizeInvoiceNumber('inv/0012-a')).toBe(normalizeInvoiceNumber('INV 12 A'));
    expect(normalizeInvoiceNumber('INV-1/12')).not.toBe(normalizeInvoiceNumber('INV-11/2'));
    expect([financialYear('2027-03-31'), financialYear('2027-04-01')]).toEqual(['2026-27', '2027-28']);
    const kit = createKit();
    const { order } = await acceptedOrder(kit);
    await billed(kit, order, 'INV-001', 10);
    expect(await enterBill(kit, order, 'inv 1', 20)).toMatchObject({ ok: false, message: expect.stringContaining('already recorded') });
    expect(await enterBill(kit, order, 'inv 1', 2, { kind: 'CREDIT_NOTE', originalInvoice: 'INV-001' })).toMatchObject({ ok: true });
    expect((await kit.gateway.findRecord('vendorBill', await billed(kit, order, 'INV-9', 10)))?.statusNote).toContain('Same amount as INV-001');
  });

  it('FIN-06: a second bill cannot use units already billed, until more is accepted', async () => {
    const kit = createKit();
    const { order } = await acceptedOrder(kit);
    await billed(kit, order, 'A-1', 30);
    const second = await billed(kit, order, 'A-2', 50);
    expect(await kit.gateway.findRecord('vendorBill', second)).toMatchObject({ status: 'HELD', matchedKg: 45, payableAmount: 4500, heldAmount: 500 });
    expect(await kit.gateway.findRecord('purchaseOrder', order)).toMatchObject({ billedKg: 75 });
    await releasedLot(kit, order, 'L-2', 20);
    expect((await kit.must(BUYER, 'match-again', {}, second)).message).toContain('5000 can be paid now');
    expect(await kit.gateway.findRecord('vendorBill', second)).toMatchObject({ status: 'MATCHED', payableAmount: 5000, holdReasons: null });
  });

  it('FIN-01, FIN-02: finance approves, not the person who entered it, and only to checked bank details', async () => {
    const kit = createKit();
    const { order, vendorId } = await acceptedOrder(kit);
    const bill = await billed(kit, order, 'A-1', 50);
    expect(await kit.act(BUYER, 'approve-bill', {}, bill)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    expect(await kit.act(FINANCE, 'approve-bill', {}, bill)).toMatchObject({ ok: false, message: expect.stringContaining('not been checked') });
    await verifiedPayee(kit, vendorId);
    await kit.must(FINANCE, 'approve-bill', {}, bill);
    expect(await kit.act(FINANCE, 'record-payment', { paidOn: '2027-01-11', paymentReference: 'R-1' }, bill)).toMatchObject({ ok: false });
    await kit.must(FINANCE, 'record-payment', { paidOn: '2027-01-10', paymentReference: 'R-1' }, bill);
    expect(await kit.gateway.findRecord('vendorBill', bill)).toMatchObject({ status: 'PAID', paidAmount: 5000, payableAmount: 0 });
    await kit.gateway.updateRecord('vendor', vendorId, { payeeReference: 'Other Bank ending 9999' });
    expect(await kit.act(FINANCE, 'approve-bill', {}, await billed(kit, order, 'A-2', 5))).toMatchObject({ ok: false, message: expect.stringContaining('differs') });
  });

  it('FIN-06: the held part of a paid bill can be paid once it is accepted', async () => {
    const kit = createKit();
    const { order, vendorId } = await acceptedOrder(kit);
    await verifiedPayee(kit, vendorId);
    const bill = await billed(kit, order, 'A-1', 80);
    expect(await kit.act(FINANCE, 'approve-bill', {}, bill)).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS' });
    await kit.must(FINANCE, 'approve-bill', { note: 'Pay the accepted part' }, bill);
    await kit.must(FINANCE, 'record-payment', { paidOn: '2027-01-10', paymentReference: 'R-1' }, bill);
    expect(await kit.act(BUYER, 'match-again', {}, bill)).toMatchObject({ ok: false, message: expect.stringContaining('Nothing more') });
    await releasedLot(kit, order, 'L-2', 20);
    await kit.must(BUYER, 'match-again', {}, bill);
    expect(await kit.gateway.findRecord('vendorBill', bill)).toMatchObject({ status: 'MATCHED', payableAmount: 500, heldAmount: 0, paidAmount: 7500 });
  });

  it('FIN-07: a credit lowers the open amount and is held when it is larger', async () => {
    const kit = createKit();
    const { order, vendorId } = await acceptedOrder(kit);
    await verifiedPayee(kit, vendorId);
    const bill = await billed(kit, order, 'A-1', 50);
    await kit.must(FINANCE, 'approve-bill', {}, bill);
    await billed(kit, order, 'CN-1', 10, { kind: 'CREDIT_NOTE', originalInvoice: 'a-1' });
    expect(await kit.gateway.findRecord('vendorBill', bill)).toMatchObject({ status: 'MATCHED', payableAmount: 4000, heldAmount: 0 });
    const large = await billed(kit, order, 'CN-2', 60, { kind: 'CREDIT_NOTE', originalInvoice: 'A-1' });
    expect(await kit.gateway.findRecord('vendorBill', large)).toMatchObject({ status: 'HELD', heldAmount: 6000 });
    expect(await kit.gateway.findRecord('vendorBill', bill)).toMatchObject({ payableAmount: 4000 });
  });

  it('EXT-04: a bill for goods already accepted can be paid while the vendor is on hold', async () => {
    const kit = createKit();
    const { order, vendorId } = await acceptedOrder(kit);
    await verifiedPayee(kit, vendorId);
    await kit.must(BUYER, 'hold-vendor', { reason: 'Under review' }, vendorId);
    await kit.must(FINANCE, 'approve-bill', {}, await billed(kit, order, 'A-1', 50));
  });

  it('counts a small maker from delivery, 45 days at most, 15 without an agreement, traders apart', () => {
    const small = { id: 'v', enterpriseClass: 'SMALL', enterpriseActivity: 'MANUFACTURING' };
    expect(payByDate(small, 60, '2027-01-20', '2027-01-10').payBy).toBe(addDays('2027-01-10', 45));
    expect(payByDate(small, undefined, '2027-01-20', '2027-01-10').payBy).toBe('2027-01-25');
    expect(payByDate({ ...small, enterpriseActivity: 'TRADING' }, 60, '2027-01-20', '2027-01-10').payBy).toBe(addDays('2027-01-20', 60));
    expect(payByDate({ id: 'v' }, undefined, '2027-01-20', '2027-01-10')).toMatchObject({ payBy: null, rule: expect.stringContaining('Udyam') });
  });

  it('gives units back when a bill entered by mistake is removed, and lets the number be used again', async () => {
    const kit = createKit();
    const { order } = await acceptedOrder(kit);
    await kit.must(FINANCE, 'cancel-bill', { reason: 'Wrong order' }, await billed(kit, order, 'A-1', 50));
    expect(await kit.gateway.findRecord('purchaseOrder', order)).toMatchObject({ billedKg: 0, billings: {} });
    await billed(kit, order, 'A-1', 40);
  });
});

describe('bank details', () => {
  it('FIN-02: refuses full account numbers and the contact that came with the request', () => {
    expect(maskedReferenceProblem('Test Bank ending 4321')).toBeUndefined();
    expect(maskedReferenceProblem('Test Bank 1234 5678 90')).toBeDefined();
    expect(isSameContact('+91 90000-00001', 'call me on 9000000001 please')).toBe(true);
    expect(isSameContact('Owner@Example.com', 'owner@example.com')).toBe(true);
    expect(isSameContact('9000000002', '9000000001')).toBe(false);
  });

  it('FIN-02: stops payments at once and needs an outside check and two finance people', async () => {
    const kit = createKit();
    const { order, vendorId } = await acceptedOrder(kit);
    await verifiedPayee(kit, vendorId);
    const change = (await kit.must(BUYER, 'request-payee-change', { vendorId, newReference: 'New Bank ending 1111', requestSource: 'Email', contactInRequest: '90000 00009' })).recordId;
    expect(await kit.act(FINANCE, 'approve-bill', {}, await billed(kit, order, 'A-1', 50))).toMatchObject({ ok: false, message: expect.stringContaining('being checked') });
    expect(await kit.act(FINANCE, 'approve-payee', {}, change)).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
    expect(await kit.act(FINANCE, 'confirm-payee', { trustedContact: '+91-9000000009', knownFrom: 'Email', verificationNote: 'Yes' }, change)).toMatchObject({ ok: false });
    await kit.must(FINANCE, 'confirm-payee', { trustedContact: '9000000001', knownFrom: 'Agreement', verificationNote: 'Owner confirmed' }, change);
    await kit.must(FINANCE, 'approve-payee', {}, change);
    expect(await kit.act(FINANCE, 'approve-payee', {}, change)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    await kit.must(SECOND_FINANCE, 'approve-payee', {}, change);
    expect(await kit.gateway.findRecord('vendor', vendorId)).toMatchObject({ payeeStatus: 'VERIFIED', payeeReference: 'New Bank ending 1111' });
  });

  it('FIN-02: a rejected change leaves the earlier details in use', async () => {
    const kit = createKit();
    const { vendorId } = await approvedVendor(kit);
    await verifiedPayee(kit, vendorId);
    const change = (await kit.must(BUYER, 'request-payee-change', { vendorId, newReference: 'New Bank ending 1111', requestSource: 'Email', contactInRequest: 'x@example.com' })).recordId;
    await kit.must(FINANCE, 'reject-payee', { reason: 'Vendor never asked' }, change);
    expect(await kit.gateway.findRecord('vendor', vendorId)).toMatchObject({ payeeStatus: 'VERIFIED', payeeReference: 'Test Bank ending 4321' });
  });
});

describe('agreements', () => {
  const agreement = { id: 'a', status: 'EXECUTED', endsOn: '2027-12-31', noticeDays: 90, renewalType: 'AUTOMATIC', renewalDecision: 'PENDING' };

  it('CTR-02: warns from the notice date, not from the end date', () => {
    expect(noticeDeadline('2027-12-31', 90)).toBe('2027-10-02');
    expect(agreementAlert(agreement, '2027-08-17')).toBeUndefined();
    expect(agreementAlert(agreement, '2027-08-18')).toMatchObject({ kind: 'REVIEW', deadline: '2027-10-02' });
    expect(agreementAlert(agreement, '2027-10-03')).toMatchObject({ kind: 'DECISION_LATE' });
  });

  it('CTR-03: a decision to leave is not a notice', async () => {
    expect(agreementAlert({ ...agreement, renewalDecision: 'EXIT' }, '2027-09-01')).toMatchObject({ kind: 'NOTICE_DUE' });
    const kit = createKit();
    const { vendorId } = await approvedVendor(kit);
    const id = (await kit.must(BUYER, 'start-agreement', { vendorId, subject: 'Yearly supply', startsOn: '2027-01-01', endsOn: '2027-12-31', noticeDays: 90, renewalType: 'AUTOMATIC', ownerName: 'Test Buyer' })).recordId;
    await kit.must(APPROVER, 'record-signing', { signedOn: '2027-01-02', signedReference: 'Legal folder' }, id);
    expect(await kit.act(BUYER, 'record-notice', { givenOn: '2027-01-05', proof: 'Courier' }, id)).toMatchObject({ ok: false });
    expect((await kit.must(APPROVER, 'decide-renewal', { decision: 'EXIT', reason: 'Two sources are enough' }, id)).message).toContain('2027-10-02');
    expect(await kit.gateway.findRecord('vendorAgreement', id)).toMatchObject({ status: 'EXECUTED', renewalDecision: 'EXIT' });
    await kit.must(BUYER, 'record-notice', { givenOn: '2027-01-05', proof: 'Courier 12' }, id);
    expect(await kit.gateway.findRecord('vendorAgreement', id)).toMatchObject({ status: 'NOTICE_GIVEN' });
  });

  it('CTR-01: an agreement edited after signing no longer covers orders', async () => {
    const kit = createKit();
    const { vendorId, approvalId } = await approvedVendor(kit);
    const id = (await kit.must(BUYER, 'start-agreement', { vendorId, subject: 'Yearly supply', startsOn: '2027-01-01', endsOn: '2027-12-31', noticeDays: 90, renewalType: 'MANUAL', ceilingInr: 1000, ownerName: 'Test Buyer' })).recordId;
    await kit.must(APPROVER, 'record-signing', { signedOn: '2027-01-02', signedReference: 'Legal folder' }, id);
    await kit.gateway.updateRecord('vendorAgreement', id, { ceilingInr: 9_000_000 });
    expect(await kit.act(BUYER, 'raise-order', { vendorApprovalId: approvalId, quantityKg: 100, pricePerKg: 100, reason: 'Under the agreement', deliverBy: '2027-02-01', paymentDays: 30, vendorAgreementId: id })).toMatchObject({ ok: false, message: expect.stringContaining('edited after signing') });
  });
});

describe('scorecards', () => {
  const metric = (code: string, weight: number, value: number | null): Metric => ({ code, label: code, weight, value, sample: 1, detail: '' });
  const bands = { good: 75, watch: 50 };

  it('PER-02: adds up weighted measures and withholds the total when one is unknown', () => {
    expect(scoreMetrics([metric('A', 50, 90), metric('B', 30, 98), metric('C', 20, 80)], bands)).toEqual({ coverage: 100, score: 90.4, band: 'GOOD' });
    expect(scoreMetrics([metric('A', 50, 90), metric('B', 30, null), metric('C', 20, 80)], bands)).toEqual({ coverage: 70, score: null, band: 'NOT_ENOUGH_DATA' });
  });

  it('PER-05: keeps the original value when a dispute corrects it, and a stop blocks orders', async () => {
    const kit = createKit();
    const { order, vendorId, approvalId, productId } = await issuedOrder(kit);
    await approvedSpec(kit, productId);
    const rejected = await receive(kit, order, 'L-1', 100);
    if (!rejected.ok) throw new Error(rejected.message);
    await kit.must(QUALITY, 'reject-lot', { reason: 'Mould' }, rejected.recordId);
    await kit.gateway.updateRecord('purchaseOrder', order, { deliverBy: '2027-01-09' });
    await billed(kit, order, 'A-1', 50);
    const card = await kit.must(BUYER, 'draft-scorecard', { vendorId, periodFrom: '2027-01-01', periodTo: '2027-01-10' });
    expect(card.data).toMatchObject({ coverage: 100, score: 20, band: 'STOP' });
    await kit.must(APPROVER, 'publish-scorecard', {}, card.recordId);
    const raise = () => kit.act(BUYER, 'raise-order', { vendorApprovalId: approvalId, quantityKg: 10, pricePerKg: 100, reason: 'Trial', deliverBy: '2027-02-01', paymentDays: 30 });
    expect(await raise()).toMatchObject({ ok: false, message: expect.stringContaining('scorecard') });

    await kit.must(BUYER, 'dispute-measure', { metric: 'QUALITY', claim: 'Damage happened in our store' }, card.recordId);
    await kit.must(APPROVER, 'settle-measure', { metric: 'QUALITY', corrected: 90, grounds: 'Store report' }, card.recordId);
    expect(await kit.gateway.findRecord('vendorScorecard', card.recordId)).toMatchObject({ score: 56, band: 'WATCH', disputes: [{ status: 'CORRECTED', original: 0, corrected: 90 }] });
    expect(await raise()).toMatchObject({ ok: true });
  });

  it('PER-06: one open plan per measure, and a second miss is raised', async () => {
    const kit = createKit();
    const { vendorId } = await approvedVendor(kit);
    const card = (await kit.must(BUYER, 'draft-scorecard', { vendorId, periodFrom: '2027-01-01', periodTo: '2027-01-10' })).recordId;
    await kit.must(APPROVER, 'publish-scorecard', {}, card);
    expect(await kit.gateway.findRecord('vendor', vendorId)).toMatchObject({ score: null, scoreBand: 'NOT_ENOUGH_DATA' });
    const plan = { metric: 'DELIVERY', target: 95, actions: 'Weekly dispatch plan', ownerName: 'Vendor', checkOn: '2027-02-10' };
    await kit.must(BUYER, 'plan-improvement', plan, card);
    expect(await kit.act(BUYER, 'plan-improvement', plan, card)).toMatchObject({ ok: false });
    await kit.must(BUYER, 'check-improvement', { value: 80, nextCheckOn: '2027-03-10' }, card);
    expect((await kit.must(BUYER, 'check-improvement', { value: 85, nextCheckOn: '2027-04-10' }, card)).message).toContain('Missed 2 times');
  });
});

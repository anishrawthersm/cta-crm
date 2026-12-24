import { beforeAll, describe, expect, it } from 'vitest';

import { graphql, uniqueSuffix } from 'src/__tests__/twenty-test-client';

import { act, APPROVER, approveLiveSpec, approveLiveVendor, BUYER, configureVendorTeam, daysFromNow, FINANCE, must, releaseLiveLot } from './live-vendor-kit';

describe('bills, bank details, agreements and scorecards on a live Twenty', () => {
  beforeAll(configureVendorTeam);

  it('matches two bills entered at the same moment, checks the payee and records the payment', async () => {
    const suffix = uniqueSuffix();
    const { vendorId, productId, approvalId } = await approveLiveVendor(`Money ${suffix}`);
    await approveLiveSpec(productId);

    const agreement = (await must(BUYER, 'start-agreement', { vendorId, subject: 'Yearly supply', startsOn: daysFromNow(-1), endsOn: daysFromNow(364), noticeDays: 90, renewalType: 'AUTOMATIC', ceilingInr: 15_000, ownerName: 'Test Buyer' })).recordId;
    await must(APPROVER, 'record-signing', { signedOn: daysFromNow(-1), signedReference: 'Test folder' }, agreement);
    const order = (await must(BUYER, 'raise-order', { vendorApprovalId: approvalId, quantityKg: 100, pricePerKg: 100, reason: 'Repeat order', deliverBy: daysFromNow(0), paymentDays: 30, vendorAgreementId: agreement })).recordId;
    await must(APPROVER, 'approve-order', {}, order);
    await must(BUYER, 'record-order-sent', { sentVia: 'email' }, order);
    await releaseLiveLot(order, `L-${suffix}`, 100, 75);

    const enter = (invoiceNumber: string, quantityKg: number) => act(BUYER, 'record-bill', { purchaseOrderId: order, kind: 'INVOICE', invoiceNumber: `${invoiceNumber}-${suffix}`, billDate: daysFromNow(0), quantityKg, pricePerKg: 100 });
    const entered = await Promise.all([enter('A1', 50), enter('A2', 45)]);
    expect(entered).toMatchObject([{ ok: true }, { ok: true }]);
    expect(await enter('a 1', 50)).toMatchObject({ ok: false });

    type Bill = { id: string; matchedKg: number; payableAmount: number; heldAmount: number; status: string };
    const readBills = async () => (await graphql<{ vendorBills: { edges: { node: Bill }[] } }>('query ($id: UUID!) { vendorBills(filter: { purchaseOrderId: { eq: $id } }) { edges { node { id matchedKg payableAmount heldAmount status } } } }', { id: order })).vendorBills.edges.map((edge) => edge.node);
    const bills = await readBills();
    expect(bills.reduce((sum, bill) => sum + bill.matchedKg, 0)).toBe(75);
    expect(bills.reduce((sum, bill) => sum + bill.heldAmount, 0)).toBe(2000);
    const whole = bills.find((bill) => bill.status === 'MATCHED')!;

    expect(await act(FINANCE, 'approve-bill', {}, whole.id)).toMatchObject({ ok: false });
    const change = (await must(BUYER, 'request-payee-change', { vendorId, newReference: 'Test Bank ending 4321', requestSource: 'First set-up', contactInRequest: 'new@example.com' })).recordId;
    await must(FINANCE, 'confirm-payee', { trustedContact: 'owner@example.com', knownFrom: 'Signed agreement', verificationNote: 'Owner confirmed' }, change);
    await must(FINANCE, 'approve-payee', {}, change);
    expect(await act(FINANCE, 'approve-payee', {}, change)).toMatchObject({ ok: false, code: 'NOT_PERMITTED' });
    await must(APPROVER, 'approve-payee', {}, change);

    await must(FINANCE, 'approve-bill', {}, whole.id);
    await must(FINANCE, 'record-payment', { paidOn: daysFromNow(0), paymentReference: `R-${suffix}` }, whole.id);

    const card = await must(BUYER, 'draft-scorecard', { vendorId, periodFrom: daysFromNow(-30), periodTo: daysFromNow(0) });
    expect(card.data).toMatchObject({ coverage: 100, score: 85, band: 'GOOD' });
    await must(APPROVER, 'publish-scorecard', {}, card.recordId);
    const { vendor } = await graphql<{ vendor: { score: number; scoreBand: string; payeeStatus: string } }>('query ($id: UUID!) { vendor(filter: { id: { eq: $id } }) { score scoreBand payeeStatus } }', { id: vendorId });
    expect(vendor).toEqual({ score: 85, scoreBand: 'GOOD', payeeStatus: 'VERIFIED' });
    const { vendorAgreement } = await graphql<{ vendorAgreement: { drawnInr: number } }>('query ($id: UUID!) { vendorAgreement(filter: { id: { eq: $id } }) { drawnInr } }', { id: agreement });
    expect(vendorAgreement.drawnInr).toBe(10_000);
  });
});

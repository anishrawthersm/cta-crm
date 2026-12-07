import { beforeEach, describe, expect, it } from 'vitest';

import { QUOTATION_TRANSITION_POLICY } from '../quotation-transitions';
import { quotationTermsHash } from '../quotation-terms';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';
import { transitionRecord } from '../transition-record.command';

const DRAFT = {
  status: 'DRAFT',
  stageVersion: 1,
  revision: 1,
  pricePerKg: { amountMicros: 42_500_000, currencyCode: 'USD' },
  quantityKg: 500,
  incoterm: 'CIF',
  incotermPlace: 'Hamburg',
  validUntil: '2026-12-31',
  paymentTerms: '50% advance',
};

describe('quotation approval', () => {
  let gateway: InMemoryCrmGateway;
  const move = (recordId: string, toStage: string, expectedVersion: number, actor: string, extra: Record<string, unknown> = {}) =>
    transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, { recordId, toStage, expectedVersion, actor, ...extra });

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
  });

  it('needs a different approver, binds the approval to the terms and freezes them on win', async () => {
    const quote = gateway.seed('quotation', DRAFT);

    expect(await move(quote.id, 'PENDING_APPROVAL', 1, 'workspaceMember:sales')).toMatchObject({ ok: true });
    expect(await move(quote.id, 'APPROVED', 2, 'workspaceMember:sales')).toMatchObject({
      ok: false,
      code: 'MISSING_REQUIRED_FIELDS',
      details: { missingFields: ['approval by someone other than the submitter'] },
    });
    expect(await move(quote.id, 'APPROVED', 2, 'workspaceMember:anish')).toMatchObject({ ok: true });
    expect((await gateway.findRecord('quotation', quote.id))?.approvedTermsHash).toBe(quotationTermsHash(DRAFT));
    expect(await move(quote.id, 'SENT', 3, 'workspaceMember:sales')).toMatchObject({ ok: true });
    expect(await move(quote.id, 'WON', 4, 'workspaceMember:sales')).toMatchObject({ ok: true });

    const won = await gateway.findRecord('quotation', quote.id);
    expect(won?.acceptedTerms).toMatchObject({ revision: 1, pricePerKg: { amountMicros: '42500000', currencyCode: 'USD' }, incoterm: 'CIF', incotermPlace: 'Hamburg' });
    expect(won?.acceptedTermsHash).toBe(quotationTermsHash(DRAFT));
  });

  it('refuses to send an approved quotation whose terms changed after approval', async () => {
    const quote = gateway.seed('quotation', DRAFT);
    await move(quote.id, 'PENDING_APPROVAL', 1, 'sales');
    await move(quote.id, 'APPROVED', 2, 'anish');
    await gateway.updateRecord('quotation', quote.id, { pricePerKg: { amountMicros: 39_000_000, currencyCode: 'USD' } });

    expect(await move(quote.id, 'SENT', 3, 'sales')).toMatchObject({
      ok: false,
      details: { missingFields: ['re-approval (terms changed after approval)'] },
    });
  });

  it('sends back to draft with a reason and clears the approval', async () => {
    const quote = gateway.seed('quotation', DRAFT);
    await move(quote.id, 'PENDING_APPROVAL', 1, 'sales');

    expect(await move(quote.id, 'DRAFT', 2, 'anish')).toMatchObject({ code: 'MISSING_REQUIRED_FIELDS' });
    expect(await move(quote.id, 'DRAFT', 2, 'anish', { reason: 'Price below floor' })).toMatchObject({ ok: true });
    expect(await gateway.findRecord('quotation', quote.id)).toMatchObject({ status: 'DRAFT', submittedBy: null, approvedBy: null, approvedTermsHash: null });
  });
});

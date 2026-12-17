import { beforeEach, describe, expect, it } from 'vitest';

import { ENQUIRY_TRANSITION_POLICY } from '../enquiry-transitions';
import { OPPORTUNITY_TRANSITION_POLICY } from '../opportunity-transitions';
import { QUOTATION_TRANSITION_POLICY } from '../quotation-transitions';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';
import { transitionRecord } from '../transition-record.command';

const NOW = new Date('2026-12-06T10:00:00.000Z');
// Threshold high enough that these tests exercise direct send.
const DIRECT_SEND = { approvalThresholdInr: 1e12, fxRatesToInr: { INR: 1, USD: 84 } };
const READY_TO_SEND = {
  status: 'DRAFT',
  stageVersion: 1,
  revision: 1,
  pricePerKg: { amountMicros: 42_500_000, currencyCode: 'USD' },
  quantityKg: 500,
  incoterm: 'CIF',
  validUntil: '2026-12-31',
  paymentTerms: '50% advance, 50% against documents',
};

describe('guarded transitions', () => {
  let gateway: InMemoryCrmGateway;

  beforeEach(() => {
    gateway = new InMemoryCrmGateway();
  });

  it('sends a complete draft quotation, bumps the version and records history', async () => {
    const quotation = gateway.seed('quotation', READY_TO_SEND);

    const result = await transitionRecord(
      gateway,
      QUOTATION_TRANSITION_POLICY,
      { recordId: quotation.id, toStage: 'SENT', expectedVersion: 1, actor: 'workspaceMember:anish', settings: DIRECT_SEND },
      NOW,
    );

    expect(result).toMatchObject({ ok: true, fromStage: 'DRAFT', toStage: 'SENT', version: 2 });
    expect(await gateway.findRecord('quotation', quotation.id)).toMatchObject({
      status: 'SENT',
      stageVersion: 2,
      sentAt: NOW.toISOString(),
    });
    expect(gateway.all('stageTransition')).toEqual([
      expect.objectContaining({
        objectName: 'quotation',
        recordId: quotation.id,
        fromStage: 'DRAFT',
        toStage: 'SENT',
        versionBefore: 1,
        rulesVersion: QUOTATION_TRANSITION_POLICY.rulesVersion,
        actor: 'workspaceMember:anish',
      }),
    ]);
  });

  it('lists the missing fields instead of sending an incomplete quotation', async () => {
    const quotation = gateway.seed('quotation', {
      ...READY_TO_SEND,
      pricePerKg: { amountMicros: 0, currencyCode: 'USD' },
      incoterm: null,
      paymentTerms: ' ',
    });

    const result = await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
      recordId: quotation.id,
      toStage: 'SENT',
      expectedVersion: 1,
      actor: 'a',
      settings: DIRECT_SEND,
    });

    expect(result).toMatchObject({
      ok: false,
      code: 'MISSING_REQUIRED_FIELDS',
      details: { missingFields: ['pricePerKg', 'incoterm', 'paymentTerms'] },
    });
    expect(gateway.all('stageTransition')).toEqual([]);
  });

  it('accepts missing fields supplied with the transition itself', async () => {
    const quotation = gateway.seed('quotation', { ...READY_TO_SEND, paymentTerms: null });

    const result = await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
      recordId: quotation.id,
      toStage: 'SENT',
      expectedVersion: 1,
      actor: 'a',
      settings: DIRECT_SEND,
      fields: { paymentTerms: '100% advance' },
    });

    expect(result.ok).toBe(true);
    expect((await gateway.findRecord('quotation', quotation.id))?.paymentTerms).toBe('100% advance');
  });

  it('rejects a stale version and a transition the rules do not allow', async () => {
    const quotation = gateway.seed('quotation', { ...READY_TO_SEND, status: 'WON', stageVersion: 4 });

    expect(
      await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
        recordId: quotation.id,
        toStage: 'LOST',
        expectedVersion: 3,
        actor: 'a',
        reason: 'price',
      }),
    ).toMatchObject({ ok: false, code: 'VERSION_CONFLICT', details: { currentVersion: 4 } });
    expect(
      await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
        recordId: quotation.id,
        toStage: 'DRAFT',
        expectedVersion: 4,
        actor: 'a',
      }),
    ).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
  });

  it('loses the race cleanly when another change lands between read and write', async () => {
    const quotation = gateway.seed('quotation', { ...READY_TO_SEND, status: 'SENT' });
    gateway.beforeCompareAndSet = async () => {
      gateway.beforeCompareAndSet = undefined;
      await gateway.compareAndSetRecord('quotation', quotation.id, 'stageVersion', 1, {
        status: 'WON',
        stageVersion: 2,
      });
    };

    const result = await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
      recordId: quotation.id,
      toStage: 'EXPIRED',
      expectedVersion: 1,
      actor: 'a',
    });

    expect(result).toMatchObject({ ok: false, code: 'VERSION_CONFLICT' });
    expect((await gateway.findRecord('quotation', quotation.id))?.status).toBe('WON');
  });

  it('requires a reason to lose a quotation and starts a new revision on reopen', async () => {
    const quotation = gateway.seed('quotation', { ...READY_TO_SEND, status: 'SENT' });

    expect(
      await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
        recordId: quotation.id,
        toStage: 'LOST',
        expectedVersion: 1,
        actor: 'a',
      }),
    ).toMatchObject({ code: 'MISSING_REQUIRED_FIELDS' });

    await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
      recordId: quotation.id,
      toStage: 'LOST',
      expectedVersion: 1,
      actor: 'a',
      reason: 'Buyer chose a cheaper Chinese supplier',
    });
    await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, {
      recordId: quotation.id,
      toStage: 'DRAFT',
      expectedVersion: 2,
      actor: 'a',
    });

    expect(await gateway.findRecord('quotation', quotation.id)).toMatchObject({
      status: 'DRAFT',
      revision: 2,
      lostReason: null,
      stageVersion: 3,
    });
  });

  it('keeps CONVERTED out of the plain enquiry transition', async () => {
    const enquiry = gateway.seed('enquiry', { status: 'QUALIFIED', stageVersion: 1 });

    expect(
      await transitionRecord(gateway, ENQUIRY_TRANSITION_POLICY, {
        recordId: enquiry.id,
        toStage: 'CONVERTED',
        expectedVersion: 1,
        actor: 'a',
      }),
    ).toMatchObject({ ok: false, code: 'TRANSITION_NOT_ALLOWED' });
  });

  it('needs an amount and a close reason to win an opportunity', async () => {
    const opportunity = gateway.seed('opportunity', { stage: 'PROPOSAL', stageVersion: 1, amount: null });

    expect(
      await transitionRecord(gateway, OPPORTUNITY_TRANSITION_POLICY, {
        recordId: opportunity.id,
        toStage: 'CUSTOMER',
        expectedVersion: 1,
        actor: 'a',
        fields: { closeReason: 'PRICE' },
      }),
    ).toMatchObject({ ok: false, code: 'MISSING_REQUIRED_FIELDS', details: { missingFields: ['amount'] } });
    expect(
      await transitionRecord(gateway, OPPORTUNITY_TRANSITION_POLICY, {
        recordId: opportunity.id,
        toStage: 'CUSTOMER',
        expectedVersion: 1,
        actor: 'a',
        fields: { amount: { amountMicros: 2_000_000_000, currencyCode: 'USD' }, closeReason: 'PRICE' },
      }),
    ).toMatchObject({ ok: true, version: 2 });
  });
});

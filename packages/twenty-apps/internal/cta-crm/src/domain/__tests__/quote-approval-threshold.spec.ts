import { describe, expect, it } from 'vitest';

import { readQuotePolicySettings } from '../../logic-functions/read-app-settings';
import { QUOTATION_TRANSITION_POLICY } from '../quotation-transitions';
import { directSendNeedsApproval, quoteValueInr } from '../quote-approval-threshold';
import { InMemoryCrmGateway } from '../testing/in-memory-crm-gateway';
import { transitionRecord } from '../transition-record.command';

const QUOTE = {
  status: 'DRAFT',
  stageVersion: 1,
  pricePerKg: { amountMicros: 40_000_000, currencyCode: 'USD' },
  quantityKg: 500,
  incoterm: 'CIF',
  validUntil: '2026-12-31',
  paymentTerms: '50% advance',
};
const FX = { INR: 1, USD: 84 };

describe('quote approval threshold', () => {
  it('values the quote in INR with the operator FX rates', () => {
    expect(quoteValueInr(QUOTE, FX)).toBe(1_680_000);
    expect(quoteValueInr(QUOTE, { INR: 1 })).toBeUndefined();
  });

  it('requires approval for every quote at the default threshold of 0', () => {
    expect(directSendNeedsApproval(QUOTE, { approvalThresholdInr: 0, fxRatesToInr: FX })).toBe('approval (every quote needs approval until a threshold is set)');
  });

  it('lets quotes below the threshold go directly and holds the rest', () => {
    expect(directSendNeedsApproval(QUOTE, { approvalThresholdInr: 2_000_000, fxRatesToInr: FX })).toBeUndefined();
    expect(directSendNeedsApproval(QUOTE, { approvalThresholdInr: 1_000_000, fxRatesToInr: FX })).toBe('approval (value ₹1680000 is at or above the ₹1000000 threshold)');
    expect(directSendNeedsApproval(QUOTE, { approvalThresholdInr: 1_000_000, fxRatesToInr: { INR: 1 } })).toBe('approval (no FX rate to value this quote in INR)');
  });

  it('blocks a direct send when no settings are passed (fail safe)', async () => {
    const gateway = new InMemoryCrmGateway();
    const quote = gateway.seed('quotation', QUOTE);

    expect(await transitionRecord(gateway, QUOTATION_TRANSITION_POLICY, { recordId: quote.id, toStage: 'SENT', expectedVersion: 1, actor: 'a' })).toMatchObject({
      ok: false,
      code: 'MISSING_REQUIRED_FIELDS',
      details: { missingFields: ['approval (every quote needs approval until a threshold is set)'] },
    });
  });

  it('reads settings from application variables and falls back safely on bad values', () => {
    expect(readQuotePolicySettings({ CTA_QUOTE_APPROVAL_THRESHOLD_INR: '1000000', CTA_FX_RATES_TO_INR: '{"USD":84,"EUR":"x"}' })).toEqual({
      approvalThresholdInr: 1_000_000,
      fxRatesToInr: { USD: 84, INR: 1 },
    });
    expect(readQuotePolicySettings({ CTA_QUOTE_APPROVAL_THRESHOLD_INR: 'abc', CTA_FX_RATES_TO_INR: 'not json' })).toEqual({ approvalThresholdInr: 0, fxRatesToInr: { INR: 1 } });
    expect(readQuotePolicySettings({})).toEqual({ approvalThresholdInr: 0, fxRatesToInr: { INR: 1 } });
  });
});

import { describe, expect, it } from 'vitest';

import { rankFollowUps, recencyWeight, valueWeight, type RankableQuotation } from '../follow-up-ranking';

const NOW = new Date('2026-12-06T09:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const quote = (id: string, overrides: Partial<RankableQuotation>): RankableQuotation => ({
  id,
  status: 'SENT',
  sentAt: daysAgo(5),
  validUntil: '2026-12-31',
  quantityKg: 500,
  pricePerKg: { amountMicros: 40_000_000, currencyCode: 'USD' },
  enquiry: { buyer: { name: 'Buyer', tier: 'B' } },
  ...overrides,
});
const FX = { INR: 1, USD: 84 };

describe('follow-up ranking', () => {
  it('weights recency: too early, prime window, fading', () => {
    expect(recencyWeight(1)).toBe(0.3);
    expect(recencyWeight(7)).toBe(1);
    expect(recencyWeight(29)).toBe(0.5);
    expect(recencyWeight(200)).toBe(0.2);
  });

  it('weights value on a log scale with a floor', () => {
    expect(valueWeight(undefined)).toBe(1);
    expect(valueWeight(1_680_000)).toBeCloseTo(3.23, 2);
    expect(valueWeight(500)).toBe(0.5);
  });

  it('ranks sent quotations by recency × value × tier and explains each score', () => {
    const ranked = rankFollowUps(
      [
        quote('tier-c', { enquiry: { buyer: { tier: 'C' } } }),
        quote('tier-a', { enquiry: { buyer: { tier: 'A' } } }),
        quote('fresh', { sentAt: daysAgo(1) }),
        quote('draft', { status: 'DRAFT' }),
      ],
      NOW,
      FX,
    );

    expect(ranked.map((followUp) => followUp.quotationId)).toEqual(['tier-a', 'tier-c', 'fresh']);
    expect(ranked[0]).toMatchObject({ score: 4.84, expired: false, reason: 'sent 5 d ago, ≈ ₹16,80,000, tier A' });
  });

  it('flags quotations past validity and says when a currency has no rate', () => {
    const [followUp] = rankFollowUps(
      [quote('old', { validUntil: '2026-11-30', pricePerKg: { amountMicros: 1_000_000, currencyCode: 'EUR' }, enquiry: null })],
      NOW,
      FX,
    );

    expect(followUp).toMatchObject({ expired: true, reason: 'sent 5 d ago, no EUR rate, tier unset, validity passed: win, lose or revise' });
  });
});

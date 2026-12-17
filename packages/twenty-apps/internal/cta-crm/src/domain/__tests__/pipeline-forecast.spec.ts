import { describe, expect, it } from 'vitest';

import { buildPipelineFigures, istMonth, parseSalesQuotas } from '../pipeline-forecast';
import { buildWeeklyReport } from '../weekly-report';

// Monday 08:30 IST; the week is 7 Dec 03:00Z to 14 Dec 03:00Z, the month (India time) is 2026-12.
const NOW = new Date('2026-12-14T03:00:00Z');
const FX = { INR: 1, USD: 84, EUR: 91 };
const money = (amount: number, currencyCode = 'INR') => ({ amountMicros: amount * 1_000_000, currencyCode });
const won = (extra: Record<string, unknown>) => ({ stage: 'CUSTOMER', closeOutcome: 'WON', ...extra });
const lost = (extra: Record<string, unknown>) => ({ stage: 'PROPOSAL', closeOutcome: 'LOST', ...extra });

const DEALS = [
  { id: 'd1', ...won({ closedAt: '2026-12-10T06:00:00Z', amount: money(500_000), salesOwner: 'Gagana' }) },
  { id: 'd2', ...won({ closedAt: '2026-12-12T10:00:00Z', amount: money(10_000, 'USD'), salesOwner: 'Prithvin' }) },
  { id: 'd3', ...lost({ closedAt: '2026-12-09T09:00:00Z', amount: money(5_000, 'EUR'), closeReason: 'PRICE' }) },
  { id: 'd4', ...lost({ closedAt: '2026-12-13T09:00:00Z', amount: money(1_000_000, 'JPY'), closeReason: 'BUYER_WENT_QUIET' }) },
  // 20:00 UTC on 30 Nov is 01:30 on 1 Dec in India: December, but before this week.
  { id: 'd5', ...won({ closedAt: '2026-11-30T20:00:00Z', amount: money(100_000), salesOwner: 'Gagana' }) },
  { id: 'd6', ...won({ amount: money(50_000), salesOwner: 'Gagana' }) },
  { id: 'd7', ...won({ closedAt: '2026-11-15T09:00:00Z', amount: money(200_000), salesOwner: 'Gagana' }) },
  // Won before closedAt existed: its close date places it.
  { id: 'd8', ...won({ closeDate: '2026-12-05T00:00:00Z', amount: money(25_000), salesOwner: 'Ravi' }) },
  { id: 'o1', stage: 'NEW', amount: money(100_000), closeDate: '2026-12-20T00:00:00Z' },
  { id: 'o2', stage: 'MEETING', amount: money(5_000, 'USD'), closeDate: '2027-01-15T00:00:00Z' },
  { id: 'o3', stage: 'PROPOSAL', amount: money(2_000, 'EUR'), closeDate: '2026-12-31T00:00:00Z', forecastCategory: 'COMMIT' },
  { id: 'o4', stage: 'PROPOSAL', amount: money(300_000), closeDate: '2026-11-28T00:00:00Z' },
  { id: 'o5', stage: 'SCREENING', amount: null, closeDate: null },
  { id: 'o6', stage: 'MEETING', amount: money(50_000), forecastCategory: 'OMITTED' },
];
const QUOTAS = parseSalesQuotas('{"default": {"Gagana": 1000000, "Prithvin": 1000000}, "2026-12": {"Prithvin": 2000000}}').quotas;
const INPUT = { now: NOW, opportunities: DEALS, fxRatesToInr: FX, quotas: QUOTAS };

describe('deal win rate, weighted pipeline, forecast and quota', () => {
  it('win rate counts deals closed this week, by count and by value in INR', () => {
    // Won d1 ₹5,00,000 + d2 $10,000 × 84 = ₹8,40,000. Lost d3 €5,000 × 91 = ₹4,55,000; d4 in JPY has no rate.
    expect(buildPipelineFigures(INPUT).winRate).toEqual({
      won: 2,
      lost: 2,
      wonValueInr: 1_340_000,
      lostValueInr: 455_000,
      byCount: 0.5,
      byValue: 1_340_000 / 1_795_000,
      unvalued: 1,
      lostReasons: { Price: 1, 'Buyer went quiet': 1 },
    });
  });

  it('weights each open deal by its stage probability', () => {
    // o1 1,00,000×0.1 + o2 4,20,000×0.4 + o3 1,82,000×0.6 + o4 3,00,000×0.6 + o5 unvalued + o6 50,000×0.4.
    expect(buildPipelineFigures(INPUT).pipeline).toEqual({
      open: 6,
      valueInr: 1_052_000,
      weightedInr: 487_200,
      unvalued: 1,
      byStage: {
        NEW: { count: 1, valueInr: 100_000, weightedInr: 10_000 },
        MEETING: { count: 2, valueInr: 470_000, weightedInr: 188_000 },
        PROPOSAL: { count: 2, valueInr: 482_000, weightedInr: 289_200 },
        SCREENING: { count: 1, valueInr: 0, weightedInr: 0 },
      },
    });
  });

  it('forecasts the month by category: overrides kept, overdue deals in, January and undated deals out', () => {
    expect(buildPipelineFigures(INPUT).forecast).toEqual({
      month: '2026-12',
      byCategory: {
        PIPELINE: { count: 1, valueInr: 100_000 },
        BEST_CASE: { count: 1, valueInr: 300_000 },
        COMMIT: { count: 1, valueInr: 182_000 },
        // d1, d2, d5 and d8 were won in December (India time).
        CLOSED: { count: 4, valueInr: 1_465_000 },
        OMITTED: { count: 0, valueInr: 0 },
      },
      undated: 2,
      unvalued: 0,
    });
  });

  it('measures quota attainment on the month’s wins, with month quotas over the default', () => {
    expect(buildPipelineFigures(INPUT).attainment).toEqual({
      month: '2026-12',
      owners: {
        Gagana: { quotaInr: 1_000_000, wonInr: 600_000, attainment: 0.6 },
        Prithvin: { quotaInr: 2_000_000, wonInr: 840_000, attainment: 0.42 },
        Ravi: { quotaInr: null, wonInr: 25_000, attainment: null },
      },
      undatedWins: 1,
      unvaluedWins: 0,
    });
  });

  it('gives n/a, not zero, when nothing closed and nothing is open', () => {
    const figures = buildPipelineFigures({ now: NOW, opportunities: [], fxRatesToInr: FX, quotas: {} });

    expect(figures.winRate).toMatchObject({ won: 0, lost: 0, byCount: null, byValue: null });
    expect(figures.pipeline).toEqual({ open: 0, valueInr: 0, weightedInr: 0, unvalued: 0, byStage: {} });
    expect(figures.attainment.owners).toEqual({});
  });

  it('reads months in India time and quota settings with plain errors', () => {
    expect(istMonth('2026-11-30T20:00:00Z')).toBe('2026-12');
    expect(istMonth('2026-11-30')).toBe('2026-11');
    expect(istMonth(null)).toBeUndefined();
    expect(parseSalesQuotas('{"Dec": {"Gagana": 5}, "default": {"Ravi": -1, "Gagana": 400000}}')).toEqual({
      quotas: { default: { Gagana: 400_000 } },
      errors: ['Dec is not "default" or a month like 2027-01', 'default.Ravi must be an amount in INR'],
    });
    expect(parseSalesQuotas('not json').errors).toEqual(['CTA_SALES_QUOTAS_INR is not valid JSON']);
    expect(parseSalesQuotas(undefined)).toEqual({ quotas: {}, errors: [] });
  });
});

describe('deals in the weekly report', () => {
  it('prints each figure with its formula next to it', () => {
    const { markdown } = buildWeeklyReport({ now: NOW, enquiries: [], quotations: [], fxRatesToInr: FX, opportunities: DEALS, salesQuotas: QUOTAS });

    expect(markdown).toContain('Win rate this week: 2 won of 4 closed by count (50 %); ₹13,40,000 won of ₹17,95,000 by value (75 %).');
    expect(markdown).toContain('_Win rate = deals won ÷ (deals won + deals lost), counting deals closed in the last 7 days;');
    expect(markdown).toContain('1 closed deals have no amount or exchange rate and are left out of the value rate.');
    expect(markdown).toContain('### Weighted pipeline: ₹4,87,200 (6 open deals worth ₹10,52,000)');
    expect(markdown).toContain('_Weighted pipeline = sum over open deals of amount in INR × stage probability (New 10 %, Screening 20 %, Meeting 40 %, Proposal 60 %)._');
    expect(markdown).toContain('- COMMIT: 1 (₹1,82,000)');
    expect(markdown).toContain('2 open deals have no close date and are left out of the forecast.');
    expect(markdown).toContain('- Gagana: ₹6,00,000 of ₹10,00,000 (60 %)');
    expect(markdown).toContain('- Ravi: ₹25,000 of no quota (n/a)');
    expect(markdown).toContain('1 won deals have no close date and are not counted toward any month.');
  });

  it('says so when no deal closed and names quota settings it could not read', () => {
    const { markdown } = buildWeeklyReport({ now: NOW, enquiries: [], quotations: [], fxRatesToInr: FX, quotaErrors: ['CTA_SALES_QUOTAS_INR is not valid JSON'] });

    expect(markdown).toContain('Win rate this week: 0 won of 0 closed by count (n/a); ₹0 won of ₹0 by value (n/a).');
    expect(markdown).toContain('No quotas set and no deals won this month.');
    expect(markdown).toContain('Quota settings were not all read: CTA_SALES_QUOTAS_INR is not valid JSON.');
  });
});

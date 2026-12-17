import { describe, expect, it } from 'vitest';

import { bandFor, computeAccountHealth, HEALTH_SIGNALS, healthFreshness, planHealthUpdates, recentlyAtRisk } from '../account-health';
import { buildDailyDigest } from '../daily-digest';

const NOW = new Date('2026-12-17T02:15:00Z');
const quote = (buyerId: string, extra: { id: string } & Record<string, unknown>) => ({ enquiry: { buyerId }, ...extra });

// c1 has every signal, c2 lacks a win rate and a reorder, c3 is slipping.
const DATA = {
  interactions: [
    { id: 'i1', companyId: 'c1', occurredAt: '2026-11-17T02:15:00Z' },
    { id: 'i3', companyId: 'c3', occurredAt: '2026-09-28T02:15:00Z' },
  ],
  enquiries: [{ id: 'e2', buyerId: 'c2', receivedAt: '2026-10-08T02:15:00Z', status: 'QUOTED' }],
  quotations: [
    quote('c1', { id: 'q1', status: 'WON', sentAt: '2026-05-20T00:00:00Z', decidedAt: '2026-06-01T00:00:00Z' }),
    quote('c1', { id: 'q2', status: 'LOST', sentAt: '2026-08-20T00:00:00Z', decidedAt: '2026-09-01T00:00:00Z' }),
    quote('c1', { id: 'q3', status: 'WON', sentAt: '2026-09-20T00:00:00Z', decidedAt: '2026-10-01T00:00:00Z' }),
    // Decided more than 12 months ago: outside the win rate.
    quote('c1', { id: 'q4', status: 'WON', sentAt: '2025-09-01T00:00:00Z', decidedAt: '2025-10-01T00:00:00Z' }),
    // Sent 16 days ago and unanswered: one overdue follow-up, and c1's latest touch.
    quote('c1', { id: 'q5', status: 'SENT', sentAt: '2026-12-01T02:15:00Z' }),
    quote('c2', { id: 'q6', status: 'LOST', sentAt: '2026-06-01T00:00:00Z', decidedAt: '2026-07-01T00:00:00Z' }),
    quote('c3', { id: 'q7', status: 'LOST', sentAt: '2026-03-01T00:00:00Z', decidedAt: '2026-04-01T00:00:00Z' }),
    quote('c3', { id: 'q8', status: 'LOST', sentAt: '2026-04-01T00:00:00Z', decidedAt: '2026-05-01T00:00:00Z' }),
  ],
  serviceCases: [
    { id: 's1', companyId: 'c1', status: 'OPEN', slaBreach: 'RESOLUTION' },
    { id: 's2', companyId: 'c1', status: 'CLOSED', slaBreach: 'BOTH' },
    { id: 's3', companyId: 'c3', status: 'WAITING_ON_CUSTOMER', slaBreach: 'FIRST_RESPONSE' },
  ],
  opportunities: [
    { id: 'r1', companyId: 'c1', stage: 'NEW', sourceEnquiryKey: 'renewal:or1', closeDate: '2026-12-25T00:00:00Z' },
    { id: 'r3', companyId: 'c3', stage: 'NEW', sourceEnquiryKey: 'renewal:or3', closeDate: '2026-12-01T00:00:00Z' },
    { id: 'r4', companyId: 'c3', stage: 'NEW', sourceEnquiryKey: 'renewal:or4', closeOutcome: 'LOST', closeDate: '2026-10-01T00:00:00Z' },
  ],
};

const points = (health: ReturnType<typeof computeAccountHealth>) => Object.fromEntries(health.signals.map((signal) => [signal.key, signal.points === null ? null : Number(signal.points.toFixed(4))]));

describe('account health', () => {
  it('has weights that add to 100', () => {
    expect(HEALTH_SIGNALS.reduce((sum, signal) => sum + signal.weight, 0)).toBe(100);
  });

  it('scores an account from all five signals', () => {
    const health = computeAccountHealth('c1', DATA, NOW);

    // Recency: last touch 16 days ago → 30 × (90 − 16) ÷ 76 = 29.2105. Cases: 1 open, past SLA →
    // 25 × (1 − 0.2 − 0.3) = 12.5. Win rate 2 of 3 → 13.3333. One overdue follow-up → 15 × 0.5.
    // Reorder due in 8 days → 10 × 0.5. Total 67.5439 of 100 → 68, Watch.
    expect(points(health)).toEqual({ LAST_INTERACTION: 29.2105, SERVICE_CASES: 12.5, QUOTE_WIN_RATE: 13.3333, OVERDUE_FOLLOW_UPS: 7.5, RENEWAL_DUE: 5 });
    expect(health).toMatchObject({ companyId: 'c1', score: 68, band: 'WATCH', computedAt: NOW.toISOString() });
    expect(health.signals.map((signal) => signal.reading)).toEqual([
      '16 days since last touch',
      '1 open cases, 1 past SLA',
      '2 won of 3 decided in 12 months',
      '1 sent quotations unanswered after 7 days',
      '1 reorder due within 14 days',
    ]);
  });

  it('leaves out signals that do not apply and scales the rest to 100', () => {
    const health = computeAccountHealth('c2', DATA, NOW);

    // Recency 70 days → 30 × 20 ÷ 76 = 7.8947; cases 25; follow-ups 15. Win rate (1 decided) and
    // reorder (none open) left out: 47.8947 ÷ 70 × 100 = 68.42 → 68.
    expect(points(health)).toEqual({ LAST_INTERACTION: 7.8947, SERVICE_CASES: 25, QUOTE_WIN_RATE: null, OVERDUE_FOLLOW_UPS: 15, RENEWAL_DUE: null });
    expect(health.score).toBe(68);
  });

  it('puts a slipping account at risk', () => {
    const health = computeAccountHealth('c3', DATA, NOW);

    // Recency 80 days → 3.9474; one open case past SLA → 12.5; 0 of 2 won → 0; follow-ups 15;
    // a reorder past its date → 0 (the lost reorder is ignored). 31.4474 → 31.
    expect(points(health)).toEqual({ LAST_INTERACTION: 3.9474, SERVICE_CASES: 12.5, QUOTE_WIN_RATE: 0, OVERDUE_FOLLOW_UPS: 15, RENEWAL_DUE: 0 });
    expect(health).toMatchObject({ score: 31, band: 'AT_RISK' });
  });

  it('scores a company with nothing on record from cases and follow-ups alone', () => {
    // Recency 0 of 30, cases 25, follow-ups 15: 40 ÷ 70 × 100 = 57.
    expect(computeAccountHealth('new', DATA, NOW)).toMatchObject({ score: 57, band: 'WATCH' });
  });

  it('draws the band lines at 70 and 40', () => {
    expect([bandFor(100), bandFor(70), bandFor(69), bandFor(40), bandFor(39), bandFor(0)]).toEqual(['HEALTHY', 'HEALTHY', 'WATCH', 'WATCH', 'AT_RISK', 'AT_RISK']);
  });

  it('says how fresh a stored score is', () => {
    expect(healthFreshness('2026-12-16T02:15:00Z', NOW)).toEqual({ ageHours: 24, stale: false });
    expect(healthFreshness('2026-12-15T12:00:00Z', NOW)).toEqual({ ageHours: 38, stale: true });
    expect(healthFreshness(null, NOW)).toEqual({ ageHours: null, stale: true });
  });
});

describe('health updates and the daily digest', () => {
  const COMPANIES = [
    { id: 'c1', name: 'Vitanova Labs', healthBand: 'WATCH', accountGroup: null },
    { id: 'c2', name: 'Kräuterhaus GmbH', accountGroup: null },
    { id: 'c3', name: 'Ayurfarm Exports', healthBand: 'WATCH', parentCompanyId: 'c1', accountGroup: null },
  ];

  it('stores score, band, signals and time; records band moves and fixes group labels', () => {
    const updates = planHealthUpdates(COMPANIES, DATA, NOW);
    const byId = Object.fromEntries(updates.map((update) => [update.companyId, update]));

    expect(Object.keys(byId.c1.patch).sort()).toEqual(['accountGroup', 'healthBand', 'healthComputedAt', 'healthScore', 'healthSignals']);
    expect(byId.c1.patch).toMatchObject({ healthScore: 68, healthBand: 'WATCH', healthComputedAt: NOW.toISOString(), accountGroup: 'Vitanova Labs', healthSignals: { rulesVersion: 'health-2026-12-17', computedAt: NOW.toISOString() } });
    // First computation: no earlier band, so not a fall.
    expect(byId.c2).toMatchObject({ fellIntoAtRisk: false, patch: { healthPreviousBand: null, healthBandChangedAt: NOW.toISOString() } });
    expect(byId.c3).toMatchObject({ fellIntoAtRisk: true, patch: { healthBand: 'AT_RISK', healthPreviousBand: 'WATCH', healthBandChangedAt: NOW.toISOString() } });
    expect(planHealthUpdates(COMPANIES, DATA, NOW, 'c2').map((update) => update.companyId)).toEqual(['c2']);
  });

  it('lists accounts that fell into at-risk in the last day with their weakest signals', () => {
    const stored = planHealthUpdates(COMPANIES, DATA, NOW).map((update) => ({ ...COMPANIES.find((company) => company.id === update.companyId), ...update.patch, id: update.companyId }));
    const later = new Date('2026-12-17T02:45:00Z');
    const atRisk = recentlyAtRisk(stored, later);

    expect(atRisk).toEqual([{ companyId: 'c3', name: 'Ayurfarm Exports', score: 31, reasons: ['80 days since last touch', '0 won of 2 decided in 12 months'] }]);
    expect(recentlyAtRisk(stored, new Date('2026-12-18T03:00:00Z'))).toEqual([]);

    const digest = buildDailyDigest({ now: later, newEnquiries: [], sentQuotations: [], draftQuotations: [], atRiskAccounts: atRisk, hierarchyProblems: ['Loop in the parent chain of Loop A'] });
    expect(digest.markdown).toContain('## Accounts that fell into at-risk (1)\n- Ayurfarm Exports · health 31 · 80 days since last touch; 0 won of 2 decided in 12 months');
    expect(digest.markdown).toContain('## Company groups to fix (1)\n- Loop in the parent chain of Loop A');
    expect(digest.counts.atRiskAccounts).toBe(1);
  });
});

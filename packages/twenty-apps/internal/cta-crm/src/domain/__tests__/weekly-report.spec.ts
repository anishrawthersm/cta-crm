import { describe, expect, it } from 'vitest';

import { buildWeeklyFigures, buildWeeklyReport } from '../weekly-report';
import { planDigestEmails } from '../digest-email';

const NOW = new Date('2026-12-14T03:00:00Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
const price = (amount: number, currencyCode = 'INR') => ({ amountMicros: amount * 1_000_000, currencyCode });

const enquiries = [
  { id: 'e1', receivedAt: daysAgo(1), source: 'INDIAMART', classification: 'ENQUIRY', status: 'NEW', assignedTo: 'Gagana' },
  { id: 'e2', receivedAt: daysAgo(2), source: 'INDIAMART', classification: 'ENQUIRY', status: 'DUPLICATE' },
  { id: 'e3', receivedAt: daysAgo(3), source: 'WEBSITE', classification: 'ESCALATE', status: 'NEW', assignedTo: 'Anish' },
  { id: 'e4', receivedAt: daysAgo(9), source: 'EMAIL', classification: 'ENQUIRY', status: 'QUOTED', assignedTo: 'Prithvin' },
  { id: 'e5', receivedAt: daysAgo(20), source: 'EMAIL', classification: 'ENQUIRY', status: 'DISQUALIFIED' },
  { id: 'e6', receivedAt: daysAgo(30), source: 'EMAIL', classification: 'QTY_UNSTATED', status: 'NEW' },
  { id: 'e7', receivedAt: daysAgo(60), source: 'EMAIL', classification: 'ENQUIRY', status: 'CONVERTED' },
];
const quotations = [
  { id: 'q1', status: 'WON', decidedAt: daysAgo(2), sentAt: daysAgo(5), pricePerKg: price(1000), quantityKg: 100 },
  { id: 'q2', status: 'LOST', decidedAt: daysAgo(3), sentAt: daysAgo(10), pricePerKg: price(10, 'USD'), quantityKg: 500, lostReason: 'Price' },
  { id: 'q3', status: 'LOST', decidedAt: daysAgo(12), pricePerKg: price(5), quantityKg: 1 },
  { id: 'q4', status: 'SENT', sentAt: daysAgo(1), pricePerKg: price(2000), quantityKg: 50 },
  { id: 'q5', status: 'PENDING_APPROVAL', pricePerKg: price(8, 'EUR'), quantityKg: 100 },
  { id: 'q6', status: 'DRAFT', pricePerKg: price(1), quantityKg: 1 },
];
const input = { now: NOW, enquiries, quotations, fxRatesToInr: { INR: 1, USD: 84 } };

describe('weekly manager report', () => {
  it('counts the last seven days of enquiries by source and classification', () => {
    expect(buildWeeklyFigures(input).enquiries).toEqual({
      received: 3,
      bySource: { INDIAMART: 2, WEBSITE: 1 },
      byClassification: { ENQUIRY: 2, ESCALATE: 1 },
      escalations: 1,
      duplicates: 1,
    });
  });

  it('measures conversion on enquiries old enough to have moved, leaving out disqualified ones', () => {
    expect(buildWeeklyFigures(input).conversion).toEqual({ cohort: 2, quotedOrConverted: 1, rate: 0.5 });
  });

  it('values wins, losses and the open pipeline in INR at the set rates and counts what it cannot value', () => {
    const figures = buildWeeklyFigures(input);

    expect(figures.quotations).toMatchObject({ sent: 2, won: 1, lost: 1, wonValueInr: 100_000, lostValueInr: 420_000, winRate: 0.5, lostReasons: { Price: 1 } });
    expect(figures.pipeline).toEqual({ open: 2, valueInr: 100_000, unvalued: 1, byStatus: { SENT: { count: 1, valueInr: 100_000 }, PENDING_APPROVAL: { count: 1, valueInr: 0 } } });
    expect(figures.owners).toEqual({ Gagana: 1, Anish: 1, Prithvin: 1, Unassigned: 1 });
  });

  it('writes a readable note that names the exchange rates used, and can be emailed', () => {
    const report = buildWeeklyReport(input);

    expect(report.title).toBe('CTA weekly report to 2026-12-14');
    expect(report.markdown).toContain('Won 1 (₹1,00,000). Lost 1 (₹4,20,000).');
    expect(report.markdown).toContain('1 open quotes have no price, quantity or exchange rate and are not valued.');
    expect(report.markdown).toContain('Exchange rates as set on 2026-12-14: USD 84');
    expect(planDigestEmails(report, 'anish@centraltradeagency.co.in', NOW, 'weekly-report').emails[0]?.logicalSendId).toBe('weekly-report:2026-12-14:anish@centraltradeagency.co.in');
  });
});

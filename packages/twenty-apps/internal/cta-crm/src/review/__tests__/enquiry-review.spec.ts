import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';

import { buildReviewSheet, formatReviewReport, readReviewedSheet, scoreReview, toLabelledDataset, type ReviewCase } from 'src/review/enquiry-review';

const CASES: ReviewCase[] = [
  { id: 'review-001', fromAddress: 'lena@example.com', subject: 'Bacopa extract enquiry', text: 'Please quote 500 kg Bacopa monnieri extract 20% bacosides, CIF Hamburg.', receivedAt: '2026-12-06T04:00:00.000Z' },
  { id: 'review-002', fromAddress: 'newsletter@example.com', subject: 'Our December newsletter', text: 'Unsubscribe here. Weekly market news and offers.', receivedAt: null },
  { id: 'review-003', fromAddress: '', subject: '', text: '[withheld: excluded party, escalate to Anish]', receivedAt: null, withheld: 'excluded_party' },
  { id: 'review-004', fromAddress: 'advocate@example.com', subject: 'Legal notice regarding supply', text: '=HYPERLINK("x") This is a legal notice under the contract.', receivedAt: null },
];

const sheetRows = (csv: string) => parse(csv, { columns: true }) as Record<string, string>[];

const withCorrections = (csv: string, corrections: Record<string, Partial<Record<string, string>>>) => {
  const rows = sheetRows(csv).map((row) => ({ ...row, ...(corrections[row.id as string] ?? {}) }));
  const columns = Object.keys(rows[0] as object);
  const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
  return [columns.join(','), ...rows.map((row) => columns.map((column) => quote(row[column] ?? '')).join(','))].join('\n');
};

describe('enquiry review kit', () => {
  it('builds a sheet with predictions, blank reviewer columns and formula-safe cells', () => {
    const csv = buildReviewSheet(CASES);
    const rows = sheetRows(csv);

    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ predicted_class: 'ENQUIRY', predicted_quantity_kg: '500', correct_class: '' });
    expect(rows[2]).toMatchObject({ predicted_class: 'ESCALATE', from: '', subject: '' });
    expect(rows[3]?.predicted_class).toBe('ESCALATE');
    expect(rows[3]?.excerpt.startsWith("'=")).toBe(true);
  });

  it('treats blank corrections as agreement and passes the gate', () => {
    const { rows, errors } = readReviewedSheet(buildReviewSheet(CASES));
    const report = scoreReview(rows, errors);

    expect(report).toMatchObject({ total: 4, reviewed: 0, accuracy: 1, escalationMisses: [], passed: true });
  });

  it('scores corrections, flags a missed escalation and fails the gate', () => {
    const csv = withCorrections(buildReviewSheet(CASES), {
      'review-001': { correct_quantity_kg: '1,000', notes: 'buyer wrote 1 MT later' },
      'review-002': { correct_class: 'escalate' },
    });
    const { rows, errors } = readReviewedSheet(csv);
    const report = scoreReview(rows, errors);

    expect(errors).toEqual([]);
    expect(report.accuracy).toBe(0.75);
    expect(report.quantityAccuracy).toBe(0);
    expect(report.escalationMisses).toEqual(['review-002']);
    expect(report.misses).toEqual([{ id: 'review-002', predicted: 'NOISE', expected: 'ESCALATE' }]);
    expect(report.passed).toBe(false);
    expect(formatReviewReport(report)).toContain('NOT YET');
  });

  it('reports unreadable corrections instead of guessing', () => {
    const csv = withCorrections(buildReviewSheet(CASES), { 'review-001': { correct_class: 'maybe' }, 'review-002': { correct_quantity_kg: 'two tonnes' } });
    const { rows, errors } = readReviewedSheet(csv);

    expect(errors).toHaveLength(2);
    expect(scoreReview(rows, errors).passed).toBe(false);
  });

  it('turns the review into a labelled set without the withheld case', () => {
    const csv = withCorrections(buildReviewSheet(CASES), { 'review-002': { correct_class: 'PORTAL_BROADCAST' } });
    const dataset = toLabelledDataset(CASES, readReviewedSheet(csv).rows);

    expect(dataset.map((entry) => [entry.id, entry.expected])).toEqual([
      ['review-001', 'ENQUIRY'],
      ['review-002', 'PORTAL_BROADCAST'],
      ['review-004', 'ESCALATE'],
    ]);
  });
});

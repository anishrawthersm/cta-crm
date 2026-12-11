import { parse } from 'csv-parse/sync';

import { classifyEnquiryEmail, type CatalogueProduct, type EnquiryClassification } from 'src/domain/enquiry-classifier';
import { csvCell } from 'src/domain/erp-adapter';

// The M2 exit gate (INSTRUCTIONS.md §7): Anish reviews real enquiries and the parser must reach
// ≥ 90 % correct classification with no missed escalation. This turns that into one sitting.

export type ReviewCase = { id: string; fromAddress: string; subject: string; text: string; receivedAt: string | null; withheld?: 'excluded_party' };

export const REVIEW_COLUMNS = [
  'id', 'received_at', 'from', 'subject', 'excerpt',
  'predicted_class', 'predicted_product', 'predicted_quantity_kg', 'predicted_destination', 'why',
  'correct_class', 'correct_product', 'correct_quantity_kg', 'notes',
] as const;

export const CLASSIFICATIONS: readonly EnquiryClassification[] = ['ENQUIRY', 'CM_ENQUIRY', 'QTY_UNSTATED', 'PORTAL_BROADCAST', 'NOISE', 'ESCALATE'];
export const REVIEW_GATES = { accuracy: 0.9, escalationMisses: 0 } as const;

const EXCERPT_LENGTH = 300;

export const buildReviewSheet = (cases: readonly ReviewCase[], catalogue: readonly CatalogueProduct[] = []): string => {
  const rows = cases.map((reviewCase) => {
    if (reviewCase.withheld !== undefined) {
      return [reviewCase.id, reviewCase.receivedAt ?? '', '', '', reviewCase.text, 'ESCALATE', '', '', '', 'Excluded party: withheld, escalated to Anish', '', '', '', ''];
    }

    const result = classifyEnquiryEmail({ fromAddress: reviewCase.fromAddress, fromName: null, subject: reviewCase.subject, text: reviewCase.text }, catalogue);
    const productName = catalogue.find((product) => product.id === result.productId)?.name ?? result.productKeyword ?? '';

    return [
      reviewCase.id, reviewCase.receivedAt ?? '', reviewCase.fromAddress, reviewCase.subject,
      reviewCase.text.replace(/\s+/g, ' ').slice(0, EXCERPT_LENGTH),
      result.classification, productName, result.quantityKg ?? '', result.destination ?? '', result.reasons.join('; '),
      '', '', '', '',
    ];
  });

  return [REVIEW_COLUMNS, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
};

export type ReviewedRow = {
  id: string;
  predicted: EnquiryClassification;
  expected: EnquiryClassification;
  productCorrect: boolean | null;
  quantityCorrect: boolean | null;
  reviewed: boolean;
};

export type ReviewReport = {
  total: number;
  reviewed: number;
  accuracy: number;
  productAccuracy: number | null;
  quantityAccuracy: number | null;
  escalationMisses: string[];
  falseEscalations: string[];
  confusion: Record<string, Record<string, number>>;
  misses: { id: string; predicted: string; expected: string }[];
  errors: string[];
  passed: boolean;
};

const normalise = (value: string | undefined) => (value ?? '').trim().replace(/^'/, '');
const sameText = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();
const ratio = (hits: number, total: number) => (total === 0 ? null : hits / total);

// A blank `correct_*` cell means the reviewer agrees with the prediction.
export const readReviewedSheet = (csvText: string): { rows: ReviewedRow[]; errors: string[] } => {
  const records = parse(csvText, { columns: true, skip_empty_lines: true, trim: true, bom: true }) as Record<string, string>[];
  const errors: string[] = [];
  const rows: ReviewedRow[] = [];

  for (const record of records) {
    const id = normalise(record.id);
    const predicted = normalise(record.predicted_class).toUpperCase() as EnquiryClassification;
    const correctClass = normalise(record.correct_class).toUpperCase();
    const correctProduct = normalise(record.correct_product);
    const correctKg = normalise(record.correct_quantity_kg).replace(/,/g, '');

    if (!CLASSIFICATIONS.includes(predicted)) {
      errors.push(`${id}: predicted_class "${record.predicted_class}" is not a classification`);
      continue;
    }
    if (correctClass !== '' && !CLASSIFICATIONS.includes(correctClass as EnquiryClassification)) {
      errors.push(`${id}: correct_class "${record.correct_class}" must be one of ${CLASSIFICATIONS.join(', ')}`);
      continue;
    }
    if (correctKg !== '' && !Number.isFinite(Number(correctKg))) {
      errors.push(`${id}: correct_quantity_kg "${record.correct_quantity_kg}" is not a number`);
      continue;
    }

    const expected = (correctClass === '' ? predicted : correctClass) as EnquiryClassification;
    const isEnquiry = expected === 'ENQUIRY' || expected === 'CM_ENQUIRY';
    const predictedKg = Number(normalise(record.predicted_quantity_kg));

    rows.push({
      id,
      predicted,
      expected,
      productCorrect: isEnquiry ? correctProduct === '' || sameText(correctProduct, normalise(record.predicted_product)) : null,
      quantityCorrect: isEnquiry
        ? correctKg === '' || (Number.isFinite(predictedKg) && Math.abs(predictedKg - Number(correctKg)) <= Math.max(1, Number(correctKg) * 0.01))
        : null,
      reviewed: [correctClass, correctProduct, correctKg, normalise(record.notes)].some((cell) => cell !== ''),
    });
  }

  return { rows, errors };
};

export const scoreReview = (rows: readonly ReviewedRow[], errors: readonly string[] = []): ReviewReport => {
  const confusion: Record<string, Record<string, number>> = {};
  for (const row of rows) {
    confusion[row.expected] ??= {};
    const line = confusion[row.expected] as Record<string, number>;
    line[row.predicted] = (line[row.predicted] ?? 0) + 1;
  }

  const misses = rows.filter((row) => row.predicted !== row.expected);
  const products = rows.filter((row) => row.productCorrect !== null);
  const quantities = rows.filter((row) => row.quantityCorrect !== null);
  const accuracy = rows.length === 0 ? 0 : 1 - misses.length / rows.length;
  const escalationMisses = rows.filter((row) => row.expected === 'ESCALATE' && row.predicted !== 'ESCALATE').map((row) => row.id);

  return {
    total: rows.length,
    reviewed: rows.filter((row) => row.reviewed).length,
    accuracy,
    productAccuracy: ratio(products.filter((row) => row.productCorrect).length, products.length),
    quantityAccuracy: ratio(quantities.filter((row) => row.quantityCorrect).length, quantities.length),
    escalationMisses,
    falseEscalations: rows.filter((row) => row.predicted === 'ESCALATE' && row.expected !== 'ESCALATE').map((row) => row.id),
    confusion,
    misses: misses.map(({ id, predicted, expected }) => ({ id, predicted, expected })),
    errors: [...errors],
    passed: rows.length > 0 && errors.length === 0 && accuracy >= REVIEW_GATES.accuracy && escalationMisses.length <= REVIEW_GATES.escalationMisses,
  };
};

// The reviewed sample becomes a labelled set for `yarn ai:eval` and future regression tests.
// Withheld excluded-party cases are left out: they must never reach a model.
export const toLabelledDataset = (cases: readonly ReviewCase[], rows: readonly ReviewedRow[]) => {
  const expectedById = new Map(rows.map((row) => [row.id, row.expected]));

  return cases
    .filter((reviewCase) => reviewCase.withheld === undefined && expectedById.has(reviewCase.id))
    .map(({ id, fromAddress, subject, text }) => ({ id, fromAddress, subject, text, expected: expectedById.get(id) as EnquiryClassification }));
};

const percent = (value: number | null) => (value === null ? 'n/a' : `${(value * 100).toFixed(1)} %`);

export const formatReviewReport = (report: ReviewReport): string =>
  [
    `# Enquiry parser review`,
    '',
    `Result: **${report.passed ? 'PASS' : 'NOT YET'}** (gate: at least ${REVIEW_GATES.accuracy * 100} % correct and no missed escalation).`,
    '',
    `| Measure | Value |`,
    `|---|---|`,
    `| Emails scored | ${report.total} (${report.reviewed} with a correction or note) |`,
    `| Classification correct | ${percent(report.accuracy)} |`,
    `| Product correct (enquiries) | ${percent(report.productAccuracy)} |`,
    `| Quantity in kg correct (enquiries) | ${percent(report.quantityAccuracy)} |`,
    `| Missed escalations | ${report.escalationMisses.length === 0 ? 'none' : report.escalationMisses.join(', ')} |`,
    `| Escalated but should not have been | ${report.falseEscalations.length === 0 ? 'none' : report.falseEscalations.join(', ')} |`,
    '',
    ...(report.misses.length === 0 ? [] : ['## Wrong classifications', '', ...report.misses.map((miss) => `- ${miss.id}: said ${miss.predicted}, should be ${miss.expected}`), '']),
    ...(report.errors.length === 0 ? [] : ['## Rows that could not be read', '', ...report.errors.map((error) => `- ${error}`), '']),
  ].join('\n');

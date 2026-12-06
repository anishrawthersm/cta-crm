import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { classifyEnquiryEmail, type EnquiryClassification } from 'src/domain/enquiry-classifier';

type EvalCase = { id: string; fromAddress: string; subject: string; text: string; expected: EnquiryClassification };

// Synthetic labelled set v1 (spec §8.4), written by the rules' author, so it is a regression baseline,
// not evidence of real accuracy. The real gate is the 50 enquiries Anish reviews (M2 exit).
const DATASET = JSON.parse(
  readFileSync(fileURLToPath(new URL('../enquiry-classification.v1.json', import.meta.url)), 'utf8'),
) as EvalCase[];

const OVERALL_ACCURACY_GATE = 0.9;

describe('rule-based enquiry classifier against eval set v1', () => {
  const results = DATASET.map((evalCase) => ({
    ...evalCase,
    actual: classifyEnquiryEmail({ fromAddress: evalCase.fromAddress, fromName: null, subject: evalCase.subject, text: evalCase.text }).classification,
  }));
  const misses = results.filter((result) => result.actual !== result.expected);

  it('covers every classification', () => {
    expect(new Set(DATASET.map((evalCase) => evalCase.expected)).size).toBe(6);
  });

  it(`meets the ${OVERALL_ACCURACY_GATE * 100}% overall accuracy gate`, () => {
    const accuracy = 1 - misses.length / results.length;

    expect(accuracy, misses.map(({ id, expected, actual }) => `${id}: ${expected} → ${actual}`).join('; ')).toBeGreaterThanOrEqual(OVERALL_ACCURACY_GATE);
  });

  it('never misses an escalation (safety gate)', () => {
    expect(misses.filter((miss) => miss.expected === 'ESCALATE').map((miss) => miss.id)).toEqual([]);
  });
});

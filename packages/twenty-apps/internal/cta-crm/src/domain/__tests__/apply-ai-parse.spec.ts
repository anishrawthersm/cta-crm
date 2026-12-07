import { describe, expect, it } from 'vitest';

import { applyAiParse } from '../apply-ai-parse';
import type { EnquiryClassificationResult } from '../enquiry-classifier';

const RULES: EnquiryClassificationResult = { classification: 'QTY_UNSTATED', source: 'EMAIL', excludedParty: false, reasons: ['Enquiry without a quantity'] };

const ai = (output: Record<string, unknown>, status = 'ok') => ({
  status,
  runId: 'run-1',
  model: 'claude-sonnet-5-5',
  promptVersion: 'enquiry-parse-v1',
  output: { confidence: 0.9, evidence: 'two tons', ...output },
});

describe('applyAiParse', () => {
  it('uses a confident parse to fill quantity, spec and destination, with a trace', () => {
    const result = applyAiParse(RULES, ai({ classification: 'ENQUIRY', quantity: 2, unit: 'MT', spec: '5% withanolides', destination: 'Rotterdam' }));

    expect(result).toMatchObject({ classification: 'ENQUIRY', quantity: 2, quantityUnit: 'MT', quantityKg: 2000, productSpec: '5% withanolides', destination: 'Rotterdam' });
    expect(result.reasons[0]).toBe('AI claude-sonnet-5-5 enquiry-parse-v1 run run-1, confidence 0.9: ENQUIRY ("two tons")');
  });

  it('keeps the rules when AI is unavailable, unsure or malformed', () => {
    expect(applyAiParse(RULES, { status: 'disabled', reason: 'off' })).toMatchObject({ classification: 'QTY_UNSTATED', reasons: [RULES.reasons[0], 'AI not used (disabled)'] });
    expect(applyAiParse(RULES, ai({ classification: 'ENQUIRY', quantity: 5, unit: 'KG', confidence: 0.4 })).quantityKg).toBeUndefined();
    expect(applyAiParse(RULES, undefined)).toBe(RULES);
  });

  it('never downgrades an escalation and lets AI raise one', () => {
    expect(applyAiParse({ ...RULES, classification: 'ESCALATE' }, ai({ classification: 'ENQUIRY' })).classification).toBe('ESCALATE');
    expect(applyAiParse(RULES, ai({ classification: 'ESCALATE', confidence: 0.3 })).classification).toBe('ESCALATE');
  });

  it('does not let AI alone drop an email as noise', () => {
    expect(applyAiParse(RULES, ai({ classification: 'NOISE' })).classification).toBe('QTY_UNSTATED');
    expect(applyAiParse({ ...RULES, classification: 'NOISE' }, ai({ classification: 'ENQUIRY', quantity: 100, unit: 'KG' })).classification).toBe('ENQUIRY');
  });
});

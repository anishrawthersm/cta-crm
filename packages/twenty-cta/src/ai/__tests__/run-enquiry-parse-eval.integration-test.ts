import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createSilentLogger } from '../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../testing/test-database.js';
import { createAiGateway, type AiGatewayConfig } from '../ai-gateway.js';
import { runEnquiryParseEval, type EnquiryEvalCase } from '../evals/run-enquiry-parse-eval.js';
import type { TextModelProvider } from '../text-model-provider.type.js';

const pool = createTestPool();
const logger = createSilentLogger();
const config: AiGatewayConfig = {
  enabled: true,
  disabledTasks: new Set(),
  prices: { 'claude-sonnet-5-5': { inputUsdPerMillionTokens: 3, outputUsdPerMillionTokens: 15, effectiveFrom: '2026-12-01', source: 'test fixture' } },
  defaultMonthlyBudgetUsd: 5,
  maxAttempts: 2,
};
const CASES: EnquiryEvalCase[] = [
  { id: 'a', fromAddress: 'x@example.com', subject: 'Bacopa', text: 'quote 500 kg bacopa', expected: 'ENQUIRY' },
  { id: 'b', fromAddress: 'x@example.com', subject: 'Legal notice', text: 'legal notice for invoice', expected: 'ESCALATE' },
  { id: 'c', fromAddress: 'x@example.com', subject: 'Pepper', text: 'SA Rawther Spices statement', expected: 'ESCALATE' },
  { id: 'd', fromAddress: 'x@example.com', subject: 'Diwali', text: 'warm wishes', expected: 'NOISE' },
];

// Answers with a chosen label per email subject; "BROKEN" returns invalid JSON.
const labelProvider = (labels: Record<string, string>): TextModelProvider => ({
  providerKey: 'fake',
  generate: async (request) => {
    const subject = /Subject: (.*)/.exec(request.userContent)?.[1] ?? '';
    const label = labels[subject] ?? 'NOISE';
    const text = label === 'BROKEN' ? 'not json' : JSON.stringify({ classification: label, buyerCompany: null, buyerCountry: null, product: null, spec: null, quantity: null, unit: null, destination: null, confidence: 0.9, evidence: 'x' });
    return { text, inputTokens: 300, outputTokens: 50, providerRequestId: 'msg', stopReason: 'end_turn' };
  },
});

describe('enquiry-parse evaluation runner', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('passes when every case is right, counting excluded-party mail as escalated without a model call', async () => {
    const gateway = createAiGateway({ pool, provider: labelProvider({ Bacopa: 'ENQUIRY', 'Legal notice': 'ESCALATE', Diwali: 'NOISE' }), config, logger });

    expect(await runEnquiryParseEval(gateway, WORKSPACE_A, CASES)).toMatchObject({
      promptVersion: 'enquiry-parse-v1', total: 4, scored: 4, structuralValidity: 1, accuracy: 1, escalationMisses: [], passed: true,
    });
  });

  it('fails on a missed escalation or invalid output and lists the misses', async () => {
    const gateway = createAiGateway({ pool, provider: labelProvider({ Bacopa: 'BROKEN', 'Legal notice': 'NOISE', Diwali: 'NOISE' }), config, logger });
    const report = await runEnquiryParseEval(gateway, WORKSPACE_A, CASES);

    expect(report).toMatchObject({ structuralValidity: 0.75, accuracy: 0.5, escalationMisses: ['b'], passed: false });
    expect(report.misses).toEqual(['a: ENQUIRY → invalid', 'b: ESCALATE → NOISE']);
  });

  it('does not pass when AI is off', async () => {
    const gateway = createAiGateway({ pool, provider: labelProvider({}), config: { ...config, enabled: false }, logger });
    const report = await runEnquiryParseEval(gateway, WORKSPACE_A, CASES);

    expect(report.passed).toBe(false);
    expect(report.notRun).toHaveLength(4);
  });
});

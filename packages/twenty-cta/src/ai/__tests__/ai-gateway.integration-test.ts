import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import { createSilentLogger } from '../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../testing/test-database.js';
import { createAiEnrichingPublisher } from '../ai-enriching.publisher.js';
import { createAiGateway, type AiGatewayConfig } from '../ai-gateway.js';
import { createEventEnvelope, type EventEnvelope } from '../../contracts/event-envelope.js';
import { ENQUIRY_PARSE_TASK } from '../tasks/enquiry-parse.task.js';
import { ProviderError, type TextGenerationResult, type TextModelProvider } from '../text-model-provider.type.js';

const pool = createTestPool();
const logger = createSilentLogger();
const NOW = new Date('2026-12-06T10:00:00Z');
const PRICES = {
  'claude-sonnet-5-5': { inputUsdPerMillionTokens: 3, outputUsdPerMillionTokens: 15, effectiveFrom: '2026-12-01', source: 'test fixture' },
};
const VALID_OUTPUT = {
  classification: 'ENQUIRY', buyerCompany: 'Hamburg Botanicals GmbH', buyerCountry: 'Germany', product: 'Bacopa extract',
  spec: '20% bacosides', quantity: 500, unit: 'KG', destination: 'Hamburg', confidence: 0.92, evidence: 'please quote 500 kg',
};
const INPUT = { fromAddress: 'lena@example.com', subject: 'Bacopa', text: 'Please quote 500 kg Bacopa extract 20% CIF Hamburg' };

const config = (overrides: Partial<AiGatewayConfig> = {}): AiGatewayConfig => ({
  enabled: true, disabledTasks: new Set(), prices: PRICES, defaultMonthlyBudgetUsd: 5, maxAttempts: 2, ...overrides,
});

const ok = (text: string, inputTokens = 1000, outputTokens = 200): TextGenerationResult => ({ text, inputTokens, outputTokens, providerRequestId: 'msg_test', stopReason: 'end_turn' });

const scriptedProvider = (steps: Array<TextGenerationResult | ProviderError>) => {
  const calls: string[] = [];
  const provider: TextModelProvider = {
    providerKey: 'fake',
    generate: async (request) => {
      calls.push(request.userContent);
      const step = steps.shift();
      if (step === undefined) throw new Error('unexpected call');
      if (step instanceof ProviderError) throw step;
      return step;
    },
  };
  return { provider, calls };
};

const ledger = (workspaceId = WORKSPACE_A) =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows } = await client.query('SELECT status, model, prompt_version, input_tokens, output_tokens, cost_usd, attempts, error_code FROM cta.ai_usage_ledger ORDER BY created_at');
    return rows;
  });

const run = (provider: TextModelProvider, overrides: Partial<AiGatewayConfig> = {}, workspaceId = WORKSPACE_A) =>
  createAiGateway({ pool, provider, config: config(overrides), logger, now: () => NOW }).runTask(ENQUIRY_PARSE_TASK, INPUT, { workspaceId, correlationId: 'corr' });

describe('AI gateway', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('runs a task, validates the output and records model, prompt version, tokens and cost', async () => {
    const { provider } = scriptedProvider([ok(`Here you go: ${JSON.stringify(VALID_OUTPUT)}`)]);

    const result = await run(provider);

    expect(result).toMatchObject({ status: 'ok', model: 'claude-sonnet-5-5', promptVersion: 'enquiry-parse-v1', output: VALID_OUTPUT });
    expect(await ledger()).toEqual([{
      status: 'succeeded', model: 'claude-sonnet-5-5', prompt_version: 'enquiry-parse-v1',
      input_tokens: 1000, output_tokens: 200, cost_usd: '0.006000', attempts: 1, error_code: null,
    }]);
  });

  it('does nothing when AI or the task is switched off, or the model has no price', async () => {
    const { provider, calls } = scriptedProvider([]);

    expect(await run(provider, { enabled: false })).toMatchObject({ status: 'disabled' });
    expect(await run(provider, { disabledTasks: new Set(['enquiry-parse']) })).toMatchObject({ status: 'disabled' });
    expect(await run(provider, { prices: {} })).toMatchObject({ status: 'disabled', reason: 'No price configured for claude-sonnet-5-5' });
    expect(calls).toEqual([]);
    expect(await ledger()).toEqual([]);
  });

  it('never sends excluded-party mail to a model', async () => {
    const { provider, calls } = scriptedProvider([]);
    const result = await createAiGateway({ pool, provider, config: config(), logger }).runTask(
      ENQUIRY_PARSE_TASK,
      { ...INPUT, text: 'Statement from SA Rawther Spices attached' },
      { workspaceId: WORKSPACE_A, correlationId: 'c' },
    );

    expect(result).toMatchObject({ status: 'excluded' });
    expect(calls).toEqual([]);
  });

  it('denies a run without a budget and when the reservation would exceed it', async () => {
    const { provider, calls } = scriptedProvider([]);

    expect(await run(provider, { defaultMonthlyBudgetUsd: undefined })).toMatchObject({ status: 'denied', reason: 'No AI budget is set for this workspace and month' });
    expect(await run(provider, { defaultMonthlyBudgetUsd: 0.001 }, WORKSPACE_B)).toMatchObject({ status: 'denied' });
    expect(calls).toEqual([]);
    expect((await ledger(WORKSPACE_B)).map((row) => [row.status, row.error_code])).toEqual([['denied', 'budget_denied']]);
  });

  it('lets only as many concurrent runs through as the budget covers', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    // Calls wait at the gate so every reservation is decided before any run completes.
    const provider: TextModelProvider = { providerKey: 'gated', generate: async () => { await gate; return ok(JSON.stringify(VALID_OUTPUT)); } };
    const limit = 0.04;
    const running = Promise.all(Array.from({ length: 5 }, () => run(provider, { defaultMonthlyBudgetUsd: limit })));

    let rows: Record<string, unknown>[] = [];
    for (let poll = 0; poll < 100 && rows.length < 5; poll += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      rows = await ledger();
    }
    const reservedUsd = await withTenantTransaction(pool, WORKSPACE_A, async (client) => {
      const { rows: reserved } = await client.query<{ reserved_usd: string }>("SELECT reserved_usd FROM cta.ai_usage_ledger WHERE status = 'reserved' LIMIT 1");
      return Number(reserved[0]?.reserved_usd);
    });
    release();
    const results = await running;
    const admitted = Math.floor(limit / reservedUsd);

    expect(admitted).toBeGreaterThan(0);
    expect(admitted).toBeLessThan(5);
    expect(results.filter((result) => result.status === 'ok')).toHaveLength(admitted);
    expect(results.filter((result) => result.status === 'denied')).toHaveLength(5 - admitted);
  });

  it('retries once on a transient failure, then gives up; refusals are final', async () => {
    const transient = new ProviderError('transient', 'overloaded_error', 'overloaded');
    const retried = scriptedProvider([transient, ok(JSON.stringify(VALID_OUTPUT))]);
    const exhausted = scriptedProvider([transient, transient]);
    const refused = scriptedProvider([new ProviderError('refusal', 'refusal', 'declined', { inputTokens: 50, outputTokens: 0 })]);

    expect(await run(retried.provider)).toMatchObject({ status: 'ok' });
    expect(await run(exhausted.provider)).toMatchObject({ status: 'failed' });
    expect(await run(refused.provider)).toMatchObject({ status: 'refused' });
    expect(refused.calls).toHaveLength(1);
    expect((await ledger()).map((row) => [row.status, row.attempts, row.error_code])).toEqual([
      ['succeeded', 2, null],
      ['failed', 2, 'overloaded_error'],
      ['refused', 1, 'refusal'],
    ]);
  });

  it('rejects output that does not match the schema and still records its cost', async () => {
    const { provider } = scriptedProvider([ok('{"classification":"MAYBE"}', 900, 10)]);

    expect(await run(provider)).toMatchObject({ status: 'failed', reason: 'Model output did not match the schema' });
    expect((await ledger())[0]).toMatchObject({ status: 'failed', error_code: 'invalid_output', input_tokens: 900 });
  });

  it('enriches email events and still publishes them when AI is unavailable', async () => {
    const published: EventEnvelope[] = [];
    const inner = { publish: async (envelope: EventEnvelope) => void published.push(envelope) };
    const event = createEventEnvelope({
      id: '0b3c5d7e-1111-4222-8333-444455556666', source: '/cta/connectors/imap-mail/x', type: 'comm.message.received',
      time: NOW.toISOString(), tenantid: WORKSPACE_A, correlationid: 'c',
      data: { channel: 'email', from: { address: 'lena@example.com' }, subject: 'Bacopa', text: INPUT.text },
    });
    const working = createAiGateway({ pool, provider: scriptedProvider([ok(JSON.stringify(VALID_OUTPUT))]).provider, config: config(), logger });
    const off = createAiGateway({ pool, provider: scriptedProvider([]).provider, config: config({ enabled: false }), logger });

    await createAiEnrichingPublisher(inner, working, logger).publish(event);
    await createAiEnrichingPublisher(inner, off, logger).publish(event);

    expect(published[0]?.data.aiParse).toMatchObject({ status: 'ok', model: 'claude-sonnet-5-5', output: { quantity: 500 } });
    expect(published[1]?.data.aiParse).toMatchObject({ status: 'disabled' });
  });
});

import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createSilentLogger } from '../../testing/silent-logger.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../testing/test-database.js';
import { createTwentyGraphqlClient, type TwentyGraphqlClient } from '../../platform/twenty/twenty-graphql.client.js';
import { createAiGateway, type AiGatewayConfig } from '../ai-gateway.js';
import { summarizeCompanies } from '../jobs/summarize-companies.job.js';
import type { TextModelProvider } from '../text-model-provider.type.js';

const pool = createTestPool();
const logger = createSilentLogger();
const NOW = new Date('2026-12-06T10:00:00Z');
const config: AiGatewayConfig = {
  enabled: true,
  disabledTasks: new Set(),
  prices: { 'claude-sonnet-5-5': { inputUsdPerMillionTokens: 3, outputUsdPerMillionTokens: 15, effectiveFrom: '2026-12-01', source: 'test fixture' } },
  defaultMonthlyBudgetUsd: 5,
  maxAttempts: 2,
};
const edges = <TNode>(nodes: TNode[]) => ({ edges: nodes.map((node) => ({ node })) });
const company = (id: string, name: string, overrides: Record<string, unknown> = {}) => ({
  id,
  name,
  partyType: 'BUYER',
  tier: 'A',
  updatedAt: '2026-12-06T08:00:00Z',
  aiSummaryAt: null,
  enquiries: edges([{ id: `${id}-e1`, name: 'Bacopa 500 kg', classification: 'ENQUIRY', status: 'CONVERTED', quantityKg: 500, destination: 'Hamburg', createdAt: '2026-11-20T00:00:00Z' }]),
  supplierQuotes: edges([]),
  interactions: edges([]),
  ...overrides,
});

const fakeTwenty = (companies: unknown[]) => {
  const updates: { id: string; data: Record<string, string> }[] = [];
  const client: TwentyGraphqlClient = {
    request: async <TData>(query: string, variables: Record<string, unknown> = {}) => {
      if (query.includes('updateCompany')) {
        updates.push(variables as { id: string; data: Record<string, string> });
        return {} as TData;
      }
      if (query.includes('QuotationsForEnquiries')) {
        const ids = variables.enquiryIds as string[];
        return { quotations: edges(ids.map((enquiryId) => ({ id: enquiryId.replace('-e1', '-q1'), name: 'Q-1', status: 'SENT', pricePerKg: { amountMicros: 42_500_000, currencyCode: 'USD' }, sentAt: '2026-11-22T00:00:00Z', enquiryId }))) } as TData;
      }
      return { companies: edges(companies) } as TData;
    },
  };
  return { client, updates };
};

const summaryProvider = (citations: string[]) => {
  const prompts: string[] = [];
  const provider: TextModelProvider = {
    providerKey: 'fake',
    generate: async (request) => {
      prompts.push(request.userContent);
      return {
        text: JSON.stringify({ summary: 'Hamburg buyer converted a 500 kg Bacopa enquiry; quote Q-1 sent at USD 42.50/kg.', openItems: ['Chase Q-1'], uncertainty: null, citedRecordIds: citations }),
        inputTokens: 400,
        outputTokens: 80,
        providerRequestId: 'msg',
        stopReason: 'end_turn',
      };
    },
  };
  return { provider, prompts };
};

describe('company summaries', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('summarizes active companies with only the citations that were provided', async () => {
    const twenty = fakeTwenty([
      company('c1', 'Hamburg Botanicals GmbH'),
      company('c2', 'SA Rawther Spices P Ltd'),
      company('c3', 'Quiet Co', { enquiries: edges([]) }),
      company('c4', 'Just Summarized', { aiSummaryAt: '2026-12-06T08:00:30Z' }),
    ]);
    const { provider, prompts } = summaryProvider(['c1-e1', 'c1-q1', 'invented-id']);

    const result = await summarizeCompanies({
      twenty: twenty.client,
      gateway: createAiGateway({ pool, provider, config, logger, now: () => NOW }),
      workspaceId: WORKSPACE_A,
      since: new Date('2026-12-05T10:00:00Z'),
      logger,
      now: () => NOW,
    });

    expect(result).toEqual({ summarized: 1, skipped: 2, notSummarized: [{ companyId: 'c2', status: 'excluded' }] });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('[c1-q1] quotation: Q-1; SENT; 42.50 USD/kg; sent 2026-11-22');
    expect(twenty.updates).toHaveLength(1);
    expect(twenty.updates[0]?.id).toBe('c1');
    expect(twenty.updates[0]?.data.aiSummary).toContain('Open items:\n- Chase Q-1');
    expect(twenty.updates[0]?.data.aiSummarySource).toMatch(/^claude-sonnet-5-5 record-summary-v1 run [0-9a-f-]+; cites c1-e1, c1-q1$/);
  });

  it('writes nothing when AI is switched off', async () => {
    const twenty = fakeTwenty([company('c1', 'Hamburg Botanicals GmbH')]);

    const result = await summarizeCompanies({
      twenty: twenty.client,
      gateway: createAiGateway({ pool, provider: summaryProvider([]).provider, config: { ...config, enabled: false }, logger }),
      workspaceId: WORKSPACE_A,
      since: new Date('2026-12-05T10:00:00Z'),
      logger,
    });

    expect(result.notSummarized).toEqual([{ companyId: 'c1', status: 'disabled' }]);
    expect(twenty.updates).toEqual([]);
  });

  // Opt-in: runs the real query and update against a Twenty server that has the CTA app installed.
  it.skipIf(process.env.CTA_TEST_TWENTY_API_URL === undefined)('runs against a live Twenty server', async () => {
    const twenty = createTwentyGraphqlClient({ apiUrl: process.env.CTA_TEST_TWENTY_API_URL as string, apiKey: process.env.CTA_TEST_TWENTY_API_KEY as string });
    const created = await twenty.request<{ createCompany: { id: string } }>(
      'mutation ($data: CompanyCreateInput!) { createCompany(data: $data) { id } }',
      { data: { name: `Live Summary Co ${Date.now()}`, tier: 'B' } },
    );
    await twenty.request('mutation ($data: EnquiryCreateInput!) { createEnquiry(data: $data) { id } }', {
      data: { name: 'Tulsi 100 kg', buyerId: created.createCompany.id, quantityKg: 100, classification: 'ENQUIRY' },
    });

    const result = await summarizeCompanies({
      twenty,
      gateway: createAiGateway({ pool, provider: summaryProvider([]).provider, config, logger }),
      workspaceId: WORKSPACE_A,
      since: new Date(Date.now() - 60_000),
      logger,
    });
    const { company: stored } = await twenty.request<{ company: { aiSummary: string; aiSummarySource: string } }>(
      'query ($id: UUID!) { company(filter: { id: { eq: $id } }) { aiSummary aiSummarySource } }',
      { id: created.createCompany.id },
    );

    expect(result.summarized).toBeGreaterThanOrEqual(1);
    expect(stored.aiSummary).toContain('Hamburg buyer');
    expect(stored.aiSummarySource).toContain('record-summary-v1');
  });
});

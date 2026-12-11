import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAiGateway } from '../../ai/ai-gateway.js';
import type { TextGenerationRequest, TextModelProvider } from '../../ai/text-model-provider.type.js';
import { listSuppressions } from '../../domain/suppression/suppression-store.js';
import { createSilentLogger } from '../../testing/silent-logger.js';
import { startTestIngress, type TestIngress } from '../../testing/start-test-ingress.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A } from '../../testing/test-database.js';

const pool = createTestPool();
const TOKEN = 'x'.repeat(40);
const PRICES = {
  'claude-sonnet-5-5': { inputUsdPerMillionTokens: 3, outputUsdPerMillionTokens: 15, effectiveFrom: '2026-12-01', source: 'test fixture' },
  'claude-opus-5-5': { inputUsdPerMillionTokens: 15, outputUsdPerMillionTokens: 75, effectiveFrom: '2026-12-01', source: 'test fixture' },
};
const requests: TextGenerationRequest[] = [];
const replies: string[] = [];
const provider: TextModelProvider = {
  providerKey: 'fake',
  generate: async (request) => {
    requests.push(request);
    return { text: replies.shift() ?? '{}', inputTokens: 500, outputTokens: 80, providerRequestId: 'msg_fake', stopReason: 'end_turn' };
  },
};
let ingress: TestIngress;

const post = (path: string, body: unknown) =>
  fetch(`${ingress.baseUrl}${path}`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'x-cta-workspace-id': WORKSPACE_A, 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('internal AI and suppression routes for the command layer', () => {
  beforeEach(async () => {
    await resetTestDatabase(pool);
    requests.length = 0;
    const gateway = createAiGateway({ pool, provider, config: { enabled: true, disabledTasks: new Set(), prices: PRICES, defaultMonthlyBudgetUsd: 5, maxAttempts: 1 }, logger: createSilentLogger() });
    ingress = await startTestIngress(pool, { CTA_INTERNAL_API_TOKEN: TOKEN }, undefined, undefined, gateway);
  });
  afterEach(() => ingress.close());
  afterAll(() => pool.end());

  it('plans a command through the gateway, ledgered and schema-validated', async () => {
    replies.push(JSON.stringify({ kind: 'tool_call', command: 'log-enquiry', arguments: { buyer: 'Sami Labs', product: 'Ashwagandha 5%', quantity: 500, unit: 'KG' }, missing: [] }));
    const response = await post('/internal/v1/ai/command-plan', { text: 'Sami Labs wants 500 kg Ashwagandha 5%', tools: [{ name: 'log-enquiry', description: 'Record a buyer enquiry', parameters: { type: 'object' } }] });

    expect(await response.json()).toMatchObject({ status: 'ok', promptVersion: 'command-plan-v1', output: { kind: 'tool_call', command: 'log-enquiry' } });
    expect(requests[0]?.userContent).toContain('<owner>Sami Labs wants 500 kg Ashwagandha 5%</owner>');

    const spend = (await (await fetch(`${ingress.baseUrl}/internal/v1/ai/spend`, { headers: { authorization: `Bearer ${TOKEN}`, 'x-cta-workspace-id': WORKSPACE_A } })).json()) as { spentUsd: number };
    expect(spend.spentUsd).toBeGreaterThan(0);
  });

  it('sends a photo to the drafting model and refuses unsupported file types', async () => {
    replies.push(JSON.stringify({ documentType: 'business_card', summary: 'Ravi Kumar, Sami Labs', fields: { company: 'Sami Labs', person: 'Ravi Kumar', email: 'ravi@example.com' }, confidence: 0.9 }));
    const ok = await post('/internal/v1/ai/document-extract', { attachments: [{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }] });
    const bad = await post('/internal/v1/ai/document-extract', { attachments: [{ mediaType: 'application/x-msdownload', dataBase64: 'TVo=' }] });

    expect(await ok.json()).toMatchObject({ status: 'ok', output: { documentType: 'business_card' } });
    expect(requests[0]?.attachments).toEqual([{ mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=' }]);
    expect(requests[0]?.model).toBe('claude-opus-5-5');
    expect(bad.status).toBe(400);
  });

  it('reports switches, adapters and counts without any payloads', async () => {
    const health = (await (await fetch(`${ingress.baseUrl}/internal/v1/health`, { headers: { authorization: `Bearer ${TOKEN}`, 'x-cta-workspace-id': WORKSPACE_A } })).json()) as Record<string, unknown>;

    expect(health).toMatchObject({ outboundEmailEnabled: false, aiEnabled: true, connections: [], deliveries: {}, receipts: {} });
    expect(health.adapters).toEqual(expect.arrayContaining(['imap-mail', 'meta-whatsapp', 'telegram-bot', 'wechat-official-account', 'ses-events']));
  });

  it('adds a manual suppression and refuses requests without the token', async () => {
    expect(await (await post('/internal/v1/suppressions', { email: 'stop@example.com', actor: 'anish' })).json()).toEqual({ outcome: 'added' });
    expect(await listSuppressions(pool, WORKSPACE_A, 'stop@example.com')).toEqual([{ scope: 'global', reason: 'manual' }]);
    expect((await fetch(`${ingress.baseUrl}/internal/v1/ai/spend`)).status).toBe(401);
  });
});

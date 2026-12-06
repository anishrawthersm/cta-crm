import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { withTenantTransaction } from '../../platform/database/tenant-transaction.js';
import { createTestPool, resetTestDatabase, WORKSPACE_A, WORKSPACE_B } from '../../testing/test-database.js';
import { getAiSpendReport, setMonthlyAiBudget } from '../ai-budget.service.js';

const pool = createTestPool();

const addRun = (workspaceId: string, status: string, taskKey: string, costUsd: number | null, reservedUsd = 0) =>
  withTenantTransaction(pool, workspaceId, (client) =>
    client.query(
      `INSERT INTO cta.ai_usage_ledger (workspace_id, period, task_key, prompt_version, model, status, reserved_usd, cost_usd, input_tokens, output_tokens)
       VALUES ($1, '2026-12', $2, 'v1', 'claude-sonnet-5-5', $3, $4, $5, 100, 20)`,
      [workspaceId, taskKey, status, reservedUsd, costUsd],
    ),
  );

describe('AI budget administration', () => {
  beforeEach(() => resetTestDatabase(pool));
  afterAll(() => pool.end());

  it('sets and updates a monthly budget', async () => {
    await setMonthlyAiBudget(pool, WORKSPACE_A, '2026-12', 10);
    await setMonthlyAiBudget(pool, WORKSPACE_A, '2026-12', 25);

    expect((await getAiSpendReport(pool, WORKSPACE_A, '2026-12')).limitUsd).toBe(25);
    expect((await getAiSpendReport(pool, WORKSPACE_A, '2027-01')).limitUsd).toBeNull();
  });

  it('reports spend by task and model, open reservations, and only for the tenant asked', async () => {
    await addRun(WORKSPACE_A, 'succeeded', 'enquiry-parse', 0.006);
    await addRun(WORKSPACE_A, 'succeeded', 'enquiry-parse', 0.004);
    await addRun(WORKSPACE_A, 'denied', 'enquiry-parse', null);
    await addRun(WORKSPACE_A, 'reserved', 'record-summary', null, 0.02);
    await addRun(WORKSPACE_B, 'succeeded', 'enquiry-parse', 5);

    const report = await getAiSpendReport(pool, WORKSPACE_A, '2026-12');

    expect(report).toMatchObject({ spentUsd: 0.01, openReservationsUsd: 0.02 });
    expect(report.lines).toEqual([
      { taskKey: 'enquiry-parse', model: 'claude-sonnet-5-5', runs: 3, succeeded: 2, failed: 0, refused: 0, denied: 1, inputTokens: 300, outputTokens: 60, costUsd: 0.01 },
      { taskKey: 'record-summary', model: 'claude-sonnet-5-5', runs: 1, succeeded: 0, failed: 0, refused: 0, denied: 0, inputTokens: 100, outputTokens: 20, costUsd: 0 },
    ]);
  });
});

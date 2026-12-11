import type { Pool } from 'pg';

import { withTenantTransaction } from '../platform/database/tenant-transaction.js';

export const setMonthlyAiBudget = (pool: Pool, workspaceId: string, period: string, limitUsd: number) =>
  withTenantTransaction(pool, workspaceId, (client) =>
    client.query(
      `INSERT INTO cta.ai_budget (workspace_id, period, limit_usd) VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, period) DO UPDATE SET limit_usd = EXCLUDED.limit_usd, updated_at = now()`,
      [workspaceId, period, limitUsd],
    ),
  );

export type AiSpendLine = {
  taskKey: string;
  model: string;
  runs: number;
  succeeded: number;
  failed: number;
  refused: number;
  denied: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
};

export type AiSpendReport = { period: string; limitUsd: number | null; spentUsd: number; openReservationsUsd: number; lines: AiSpendLine[] };

// INSTRUCTIONS.md §6: monthly AI spend visible per workspace, task and model.
export const getAiSpendReport = (pool: Pool, workspaceId: string, period: string): Promise<AiSpendReport> =>
  withTenantTransaction(pool, workspaceId, async (client) => {
    const { rows: budget } = await client.query<{ limit_usd: string }>('SELECT limit_usd FROM cta.ai_budget WHERE period = $1', [period]);
    const { rows: totals } = await client.query<{ spent: string; open: string }>(
      `SELECT coalesce(sum(cost_usd), 0) AS spent,
              coalesce(sum(reserved_usd) FILTER (WHERE status = 'reserved'), 0) AS open
       FROM cta.ai_usage_ledger WHERE period = $1`,
      [period],
    );
    const { rows } = await client.query<Record<string, string>>(
      `SELECT task_key, model, count(*) AS runs,
              count(*) FILTER (WHERE status = 'succeeded') AS succeeded,
              count(*) FILTER (WHERE status = 'failed') AS failed,
              count(*) FILTER (WHERE status = 'refused') AS refused,
              count(*) FILTER (WHERE status = 'denied') AS denied,
              coalesce(sum(input_tokens), 0) AS input_tokens,
              coalesce(sum(output_tokens), 0) AS output_tokens,
              coalesce(sum(cost_usd), 0) AS cost_usd
       FROM cta.ai_usage_ledger WHERE period = $1
       GROUP BY task_key, model ORDER BY cost_usd DESC, task_key`,
      [period],
    );

    return {
      period,
      limitUsd: budget[0] === undefined ? null : Number(budget[0].limit_usd),
      spentUsd: Number(totals[0]?.spent ?? 0),
      openReservationsUsd: Number(totals[0]?.open ?? 0),
      lines: rows.map((row) => ({
        taskKey: String(row.task_key),
        model: String(row.model),
        runs: Number(row.runs),
        succeeded: Number(row.succeeded),
        failed: Number(row.failed),
        refused: Number(row.refused),
        denied: Number(row.denied),
        inputTokens: Number(row.input_tokens),
        outputTokens: Number(row.output_tokens),
        costUsd: Number(row.cost_usd),
      })),
    };
  });

import type { Pool, PoolClient } from 'pg';

import { mentionsExcludedParty } from '../domain/excluded-parties.js';
import { withTenantTransaction } from '../platform/database/tenant-transaction.js';
import type { Logger } from '../platform/logging/logger.js';
import type { AiTask } from './ai-task.type.js';
import { costUsd, MODEL_ROLES, type ModelPrices } from './model-catalog.js';
import { ProviderError, type TextModelProvider } from './text-model-provider.type.js';

export type AiGatewayConfig = {
  enabled: boolean;
  disabledTasks: ReadonlySet<string>;
  prices: ModelPrices;
  defaultMonthlyBudgetUsd: number | undefined;
  maxAttempts: number;
};

export type AiRunResult<TOutput> =
  | { status: 'ok'; runId: string; model: string; promptVersion: string; output: TOutput }
  | { status: 'disabled' | 'denied' | 'failed' | 'refused' | 'excluded'; reason: string; runId?: string };

export const readAiGatewayConfig = (environment: Record<string, string | undefined>, prices: ModelPrices): AiGatewayConfig => ({
  enabled: environment.CTA_AI_ENABLED === 'true',
  disabledTasks: new Set((environment.CTA_AI_DISABLED_TASKS ?? '').split(',').map((task) => task.trim()).filter(Boolean)),
  prices,
  defaultMonthlyBudgetUsd:
    environment.CTA_AI_DEFAULT_MONTHLY_BUDGET_USD === undefined ? undefined : Number(environment.CTA_AI_DEFAULT_MONTHLY_BUDGET_USD),
  maxAttempts: 2,
});

const periodOf = (now: Date) => now.toISOString().slice(0, 7);

// Conservative pre-call estimate: about 3 characters per token for the prompt plus the full output allowance.
const estimateTokens = (prompt: { system: string; userContent: string }) => Math.ceil((prompt.system.length + prompt.userContent.length) / 3);

const extractJson = (text: string): unknown => {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');

  return start === -1 || end <= start ? undefined : JSON.parse(text.slice(start, end + 1));
};

type Reservation = { runId: string } | { denied: string };

const reserveBudget = async (
  client: PoolClient,
  workspaceId: string,
  period: string,
  defaultLimit: number | undefined,
  entry: { taskKey: string; promptVersion: string; model: string; reservedUsd: number; correlationId: string },
): Promise<Reservation> => {
  if (defaultLimit !== undefined) {
    await client.query(
      'INSERT INTO cta.ai_budget (workspace_id, period, limit_usd) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [workspaceId, period, defaultLimit],
    );
  }

  // Locking the budget row serializes concurrent reservations for this tenant and month.
  const { rows: budgetRows } = await client.query<{ limit_usd: string }>(
    'SELECT limit_usd FROM cta.ai_budget WHERE period = $1 FOR UPDATE',
    [period],
  );
  const { rows: spentRows } = await client.query<{ committed: string }>(
    `SELECT coalesce(sum(CASE WHEN status = 'reserved' THEN reserved_usd ELSE coalesce(cost_usd, 0) END), 0) AS committed
     FROM cta.ai_usage_ledger WHERE period = $1`,
    [period],
  );
  const limit = budgetRows[0] === undefined ? undefined : Number(budgetRows[0].limit_usd);
  const committed = Number(spentRows[0]?.committed ?? 0);
  const denial =
    limit === undefined
      ? 'No AI budget is set for this workspace and month'
      : committed + entry.reservedUsd > limit
        ? `Monthly AI budget of $${limit} would be exceeded`
        : undefined;
  const { rows } = await client.query<{ id: string }>(
    `INSERT INTO cta.ai_usage_ledger
       (workspace_id, period, task_key, prompt_version, model, status, reserved_usd, correlation_id, error_code, completed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $6 = 'denied' THEN now() END)
     RETURNING id`,
    [workspaceId, period, entry.taskKey, entry.promptVersion, entry.model, denial === undefined ? 'reserved' : 'denied', denial === undefined ? entry.reservedUsd : 0, entry.correlationId, denial === undefined ? null : 'budget_denied'],
  );

  return denial === undefined ? { runId: (rows[0] as { id: string }).id } : { denied: denial };
};

type Completion = {
  status: 'succeeded' | 'failed' | 'refused';
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  attempts: number;
  latencyMs: number;
  providerRequestId?: string;
  errorCode?: string;
};

const completeRun = (pool: Pool, workspaceId: string, runId: string, completion: Completion) =>
  withTenantTransaction(pool, workspaceId, (client) =>
    client.query(
      `UPDATE cta.ai_usage_ledger
         SET status = $2, input_tokens = $3, output_tokens = $4, cost_usd = $5, attempts = $6,
             latency_ms = $7, provider_request_id = $8, error_code = $9, completed_at = now()
       WHERE id = $1`,
      [runId, completion.status, completion.inputTokens, completion.outputTokens, completion.costUsd, completion.attempts, completion.latencyMs, completion.providerRequestId ?? null, completion.errorCode ?? null],
    ),
  );

export type AiGateway = {
  runTask<TInput, TOutput>(
    task: AiTask<TInput, TOutput>,
    input: TInput,
    context: { workspaceId: string; correlationId: string },
  ): Promise<AiRunResult<TOutput>>;
};

// Spec §8.2: every call is gated (kill switch, task switch, price, excluded party), budgeted
// before it runs, retried only on transient failure, validated, and written to the ledger.
export const createAiGateway = ({
  pool,
  provider,
  config,
  logger,
  now = () => new Date(),
}: {
  pool: Pool;
  provider: TextModelProvider;
  config: AiGatewayConfig;
  logger: Logger;
  now?: () => Date;
}): AiGateway => ({
  runTask: async (task, input, { workspaceId, correlationId }) => {
    if (!config.enabled || config.disabledTasks.has(task.key)) {
      return { status: 'disabled', reason: `AI is switched off for ${task.key}` };
    }
    if (mentionsExcludedParty(task.excludedPartyFields(input))) {
      return { status: 'excluded', reason: 'Excluded party: escalate to Anish; nothing was sent to a model' };
    }

    const model = MODEL_ROLES[task.modelRole];
    const price = config.prices[model];

    if (price === undefined) {
      return { status: 'disabled', reason: `No price configured for ${model}` };
    }

    const prompt = task.buildPrompt(input);
    const reservedUsd = costUsd(price, estimateTokens(prompt), task.maxOutputTokens) * config.maxAttempts;
    const reservation = await withTenantTransaction(pool, workspaceId, (client) =>
      reserveBudget(client, workspaceId, periodOf(now()), config.defaultMonthlyBudgetUsd, {
        taskKey: task.key,
        promptVersion: task.promptVersion,
        model,
        reservedUsd,
        correlationId,
      }),
    );

    if ('denied' in reservation) {
      return { status: 'denied', reason: reservation.denied };
    }

    const startedAt = Date.now();
    let inputTokens = 0;
    let outputTokens = 0;
    let attempts = 0;
    const finish = async (completion: Omit<Completion, 'inputTokens' | 'outputTokens' | 'costUsd' | 'attempts' | 'latencyMs'>) => {
      await completeRun(pool, workspaceId, reservation.runId, {
        ...completion,
        inputTokens,
        outputTokens,
        costUsd: costUsd(price, inputTokens, outputTokens),
        attempts,
        latencyMs: Date.now() - startedAt,
      });
      logger.info('AI run finished', { workspaceId, runId: reservation.runId, task: task.key, model, status: completion.status, attempts, inputTokens, outputTokens });
    };

    while (attempts < config.maxAttempts) {
      attempts += 1;
      try {
        const result = await provider.generate({ model, ...prompt, maxOutputTokens: task.maxOutputTokens });
        inputTokens += result.inputTokens;
        outputTokens += result.outputTokens;

        let parsed: unknown;
        try {
          parsed = extractJson(result.text);
        } catch {
          parsed = undefined;
        }
        const validated = task.outputSchema.safeParse(parsed);

        if (!validated.success) {
          await finish({ status: 'failed', ...(result.providerRequestId ? { providerRequestId: result.providerRequestId } : {}), errorCode: 'invalid_output' });
          return { status: 'failed', reason: 'Model output did not match the schema', runId: reservation.runId };
        }

        await finish({ status: 'succeeded', ...(result.providerRequestId ? { providerRequestId: result.providerRequestId } : {}) });
        return { status: 'ok', runId: reservation.runId, model, promptVersion: task.promptVersion, output: validated.data };
      } catch (error) {
        const providerError = error instanceof ProviderError ? error : new ProviderError('terminal', 'unexpected_error', 'Unexpected provider error');

        inputTokens += providerError.usage?.inputTokens ?? 0;
        outputTokens += providerError.usage?.outputTokens ?? 0;

        if (providerError.kind === 'transient' && attempts < config.maxAttempts) {
          continue;
        }

        await finish({ status: providerError.kind === 'refusal' ? 'refused' : 'failed', errorCode: providerError.code });
        return {
          status: providerError.kind === 'refusal' ? 'refused' : 'failed',
          reason: providerError.message,
          runId: reservation.runId,
        };
      }
    }

    return { status: 'failed', reason: 'No attempt was made', runId: reservation.runId };
  },
});

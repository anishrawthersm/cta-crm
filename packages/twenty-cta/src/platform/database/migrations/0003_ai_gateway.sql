-- B3: AI usage ledger and monthly budgets per workspace (spec §8.2 AiRun / AiUsageLedger).

CREATE TABLE cta.ai_budget (
  workspace_id uuid NOT NULL,
  period text NOT NULL CHECK (period ~ '^\d{4}-\d{2}$'),
  limit_usd numeric(12, 6) NOT NULL CHECK (limit_usd >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, period)
);

CREATE TABLE cta.ai_usage_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  period text NOT NULL,
  task_key text NOT NULL,
  prompt_version text NOT NULL,
  model text NOT NULL,
  status text NOT NULL CHECK (status IN ('reserved', 'succeeded', 'failed', 'refused', 'denied')),
  reserved_usd numeric(12, 6) NOT NULL DEFAULT 0,
  cost_usd numeric(12, 6),
  input_tokens integer,
  output_tokens integer,
  attempts integer NOT NULL DEFAULT 0,
  provider_request_id text,
  latency_ms integer,
  error_code text,
  correlation_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (workspace_id, id)
);

CREATE INDEX ai_usage_ledger_period_idx ON cta.ai_usage_ledger (workspace_id, period);

DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['ai_budget', 'ai_usage_ledger']
  LOOP
    EXECUTE format('ALTER TABLE cta.%I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE cta.%I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON cta.%I TO cta_app '
      'USING (workspace_id = cta.current_workspace_id()) '
      'WITH CHECK (workspace_id = cta.current_workspace_id())',
      tenant_table);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON cta.ai_budget, cta.ai_usage_ledger TO cta_app;

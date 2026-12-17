-- C17: CTA send rules for every external email (INSTRUCTIONS §5) and campaign reporting.

-- Verification evidence the CRM pushes (ListClean result and whether the address was guessed).
-- The send gate reads it at dispatch; only 'valid' and not guessed may receive external mail.
CREATE TABLE cta.email_verification (
  workspace_id uuid NOT NULL,
  contact_point_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('valid', 'risky', 'invalid', 'unknown', 'unverified')),
  guessed boolean NOT NULL DEFAULT false,
  verifier text NOT NULL,
  verified_at timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, contact_point_key)
);

ALTER TABLE cta.email_verification ENABLE ROW LEVEL SECURITY;
ALTER TABLE cta.email_verification FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cta.email_verification TO cta_app
  USING (workspace_id = cta.current_workspace_id())
  WITH CHECK (workspace_id = cta.current_workspace_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON cta.email_verification TO cta_app;

-- dispatched_at replaces counting by updated_at, which a late delivery report could move.
ALTER TABLE cta.delivery_attempt
  ADD COLUMN campaign_id text,
  ADD COLUMN from_address text,
  ADD COLUMN external boolean,
  ADD COLUMN dispatched_at timestamptz;

ALTER TABLE cta.delivery_attempt DROP CONSTRAINT delivery_attempt_state_check;
ALTER TABLE cta.delivery_attempt ADD CONSTRAINT delivery_attempt_state_check CHECK (state IN (
  'scheduled', 'queued', 'dispatching', 'provider_accepted', 'definitively_rejected',
  'acceptance_unknown', 'sent', 'delivered', 'bounced', 'complained', 'failed', 'suppressed', 'cancelled',
  'needs_reconciliation'));

CREATE INDEX delivery_attempt_dispatched_idx ON cta.delivery_attempt (workspace_id, dispatched_at) WHERE dispatched_at IS NOT NULL;
CREATE INDEX delivery_attempt_campaign_idx ON cta.delivery_attempt (workspace_id, campaign_id) WHERE campaign_id IS NOT NULL;

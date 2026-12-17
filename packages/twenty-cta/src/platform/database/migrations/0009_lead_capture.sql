-- C14: web-form and API enquiries (spec R-2.2-1). One row per decision, refusals included, so
-- rate limits and repeats are judged from Postgres. Addresses are kept only as salted hashes.

CREATE TABLE cta.lead_submission (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('website', 'api')),
  outcome text NOT NULL CHECK (outcome IN ('accepted', 'duplicate', 'refused')),
  reason_code text NOT NULL,
  fingerprint text,
  client_key text,
  email_key text,
  duplicate_of uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX lead_submission_client_idx ON cta.lead_submission (workspace_id, client_key, created_at);
CREATE INDEX lead_submission_email_idx ON cta.lead_submission (workspace_id, email_key, created_at);
CREATE INDEX lead_submission_fingerprint_idx ON cta.lead_submission (workspace_id, fingerprint, created_at) WHERE outcome = 'accepted';

ALTER TABLE cta.lead_submission ENABLE ROW LEVEL SECURITY;
ALTER TABLE cta.lead_submission FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cta.lead_submission TO cta_app
  USING (workspace_id = cta.current_workspace_id())
  WITH CHECK (workspace_id = cta.current_workspace_id());
GRANT SELECT, INSERT ON cta.lead_submission TO cta_app;

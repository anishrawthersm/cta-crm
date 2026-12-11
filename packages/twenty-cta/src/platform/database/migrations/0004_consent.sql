-- B4: append-only consent ledger (spec §3 ConsentEvent, §7). Current state is the latest
-- event per contact point and purpose; nothing is ever updated or deleted.

CREATE TABLE cta.consent_event (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  channel text NOT NULL,
  contact_point_key text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('all', 'marketing', 'transactional', 'service')),
  status text NOT NULL CHECK (status IN ('opted_in', 'opted_out')),
  source_event_type text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX consent_event_lookup_idx
  ON cta.consent_event (workspace_id, contact_point_key, purpose, occurred_at DESC);

ALTER TABLE cta.consent_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE cta.consent_event FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cta.consent_event TO cta_app
  USING (workspace_id = cta.current_workspace_id())
  WITH CHECK (workspace_id = cta.current_workspace_id());
GRANT SELECT, INSERT ON cta.consent_event TO cta_app;

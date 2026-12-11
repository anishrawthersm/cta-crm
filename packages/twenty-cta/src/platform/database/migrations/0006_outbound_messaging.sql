-- C6: outbound WhatsApp and SMS attempts, kept apart from email because the gates differ
-- (templates, service window, India DLT, quiet hours). Same lifecycle and isolation as email.

CREATE TABLE cta.message_attempt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  logical_send_id text NOT NULL,
  connection_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms')),
  purpose text NOT NULL CHECK (purpose IN ('transactional', 'service', 'marketing')),
  recipient text NOT NULL CHECK (recipient ~ '^\+[0-9]{8,15}$'),
  body_text text,
  template jsonb,
  dlt_template_id text,
  -- Set by the caller from the customer's last inbound message; free-form WhatsApp needs it.
  service_window_until timestamptz,
  state text NOT NULL DEFAULT 'scheduled' CHECK (state IN (
    'scheduled', 'queued', 'dispatching', 'provider_accepted', 'definitively_rejected',
    'acceptance_unknown', 'sent', 'delivered', 'read', 'failed', 'suppressed', 'cancelled',
    'needs_reconciliation')),
  eligibility jsonb,
  provider_message_id text,
  provider_code text,
  attempts integer NOT NULL DEFAULT 0,
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  status_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, logical_send_id),
  FOREIGN KEY (workspace_id, connection_id) REFERENCES cta.channel_connection (workspace_id, id),
  CHECK (body_text IS NOT NULL OR template IS NOT NULL)
);

CREATE INDEX message_attempt_due_idx ON cta.message_attempt (workspace_id, next_attempt_at)
  WHERE state IN ('scheduled', 'queued');
CREATE INDEX message_attempt_provider_idx ON cta.message_attempt (workspace_id, provider_message_id);
CREATE INDEX message_attempt_sender_day_idx ON cta.message_attempt (workspace_id, connection_id, updated_at)
  WHERE state NOT IN ('scheduled', 'queued', 'suppressed', 'cancelled', 'definitively_rejected');

ALTER TABLE cta.message_attempt ENABLE ROW LEVEL SECURITY;
ALTER TABLE cta.message_attempt FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cta.message_attempt TO cta_app
  USING (workspace_id = cta.current_workspace_id())
  WITH CHECK (workspace_id = cta.current_workspace_id());

GRANT SELECT, INSERT, UPDATE ON cta.message_attempt TO cta_app;

GRANT SELECT (workspace_id, state, next_attempt_at, updated_at) ON cta.message_attempt TO cta_router;
CREATE POLICY router_lookup ON cta.message_attempt FOR SELECT TO cta_router USING (true);

CREATE FUNCTION cta.list_workspaces_with_due_messages()
  RETURNS TABLE (workspace_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT DISTINCT m.workspace_id FROM cta.message_attempt m
    WHERE (m.state IN ('scheduled', 'queued') AND m.next_attempt_at <= now())
       OR (m.state = 'dispatching' AND m.updated_at < now() - interval '10 minutes')
  $$;

GRANT CREATE ON SCHEMA cta TO cta_router;
ALTER FUNCTION cta.list_workspaces_with_due_messages() OWNER TO cta_router;
REVOKE CREATE ON SCHEMA cta FROM cta_router;
REVOKE ALL ON FUNCTION cta.list_workspaces_with_due_messages() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cta.list_workspaces_with_due_messages() TO cta_app;

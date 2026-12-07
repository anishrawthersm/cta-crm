-- B2: encrypted receipt payloads, suppression list and outbound delivery attempts (spec §5.2, §6.3, §7).

-- NULL key ID = plaintext (local stacks and rows written before encryption was configured).
ALTER TABLE cta.inbound_receipt ADD COLUMN payload_key_id text;

-- Suppression is separate from consent: a hard bounce or complaint is not a consent decision,
-- but it blocks sends the same way. scope 'global' blocks every list; otherwise one list.
CREATE TABLE cta.suppression (
  workspace_id uuid NOT NULL,
  contact_point_key text NOT NULL,
  scope text NOT NULL,
  reason text NOT NULL CHECK (reason IN ('unsubscribe', 'hard_bounce', 'complaint', 'manual')),
  source text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, contact_point_key, scope)
);

CREATE TABLE cta.delivery_attempt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  -- Tenant + source command + step + recipient; a repeated command never sends twice.
  logical_send_id text NOT NULL,
  connection_id uuid NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('transactional', 'service', 'marketing')),
  list_id text,
  recipient text NOT NULL,
  subject text NOT NULL,
  body_text text NOT NULL,
  state text NOT NULL DEFAULT 'scheduled' CHECK (state IN (
    'scheduled', 'queued', 'dispatching', 'provider_accepted', 'definitively_rejected',
    'acceptance_unknown', 'sent', 'delivered', 'bounced', 'failed', 'suppressed', 'cancelled',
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
  FOREIGN KEY (workspace_id, connection_id) REFERENCES cta.channel_connection (workspace_id, id)
);

CREATE INDEX delivery_attempt_due_idx ON cta.delivery_attempt (workspace_id, next_attempt_at)
  WHERE state IN ('scheduled', 'queued');
CREATE INDEX delivery_attempt_provider_idx ON cta.delivery_attempt (workspace_id, provider_message_id);
CREATE INDEX delivery_attempt_sender_day_idx ON cta.delivery_attempt (workspace_id, connection_id, updated_at)
  WHERE state NOT IN ('scheduled', 'queued', 'suppressed', 'cancelled', 'definitively_rejected');

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['suppression', 'delivery_attempt'] LOOP
    EXECUTE format('ALTER TABLE cta.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE cta.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON cta.%I TO cta_app '
      'USING (workspace_id = cta.current_workspace_id()) '
      'WITH CHECK (workspace_id = cta.current_workspace_id())', table_name);
  END LOOP;
END
$$;

GRANT SELECT, INSERT ON cta.suppression TO cta_app;
GRANT SELECT, INSERT, UPDATE ON cta.delivery_attempt TO cta_app;

GRANT SELECT (workspace_id, state, next_attempt_at, updated_at) ON cta.delivery_attempt TO cta_router;
CREATE POLICY router_lookup ON cta.delivery_attempt FOR SELECT TO cta_router USING (true);

CREATE FUNCTION cta.list_workspaces_with_due_sends()
  RETURNS TABLE (workspace_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT DISTINCT d.workspace_id FROM cta.delivery_attempt d
    WHERE (d.state IN ('scheduled', 'queued') AND d.next_attempt_at <= now())
       OR (d.state = 'dispatching' AND d.updated_at < now() - interval '10 minutes')
  $$;

GRANT CREATE ON SCHEMA cta TO cta_router;
ALTER FUNCTION cta.list_workspaces_with_due_sends() OWNER TO cta_router;
REVOKE CREATE ON SCHEMA cta FROM cta_router;
REVOKE ALL ON FUNCTION cta.list_workspaces_with_due_sends() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cta.list_workspaces_with_due_sends() TO cta_app;

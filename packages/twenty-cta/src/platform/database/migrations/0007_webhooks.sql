-- C7: signed outbound webhooks (spec R-5.3-2). One delivery row per subscription and event, so a
-- failing receiver never holds up another one or the CRM app route.

CREATE TABLE cta.webhook_subscription (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  name text NOT NULL,
  url text NOT NULL CHECK (url ~ '^https?://'),
  -- Exact types or a prefix ending in '*', e.g. 'comm.delivery.*'.
  event_types text[] NOT NULL CHECK (cardinality(event_types) > 0),
  secret_ref text NOT NULL,
  -- Kept during a rotation so receivers can accept either signature.
  previous_secret_ref text,
  include_content boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, name)
);

CREATE TABLE cta.webhook_delivery (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  subscription_id uuid NOT NULL,
  event_id uuid NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivering', 'delivered', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_status integer,
  last_error text,
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, subscription_id, event_id),
  FOREIGN KEY (workspace_id, subscription_id) REFERENCES cta.webhook_subscription (workspace_id, id)
);

CREATE INDEX webhook_delivery_due_idx ON cta.webhook_delivery (workspace_id, next_attempt_at) WHERE state = 'pending';

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['webhook_subscription', 'webhook_delivery'] LOOP
    EXECUTE format('ALTER TABLE cta.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE cta.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON cta.%I TO cta_app '
      'USING (workspace_id = cta.current_workspace_id()) '
      'WITH CHECK (workspace_id = cta.current_workspace_id())', table_name);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON cta.webhook_subscription TO cta_app;
GRANT SELECT, INSERT, UPDATE ON cta.webhook_delivery TO cta_app;

GRANT SELECT (workspace_id, state, next_attempt_at, updated_at) ON cta.webhook_delivery TO cta_router;
CREATE POLICY router_lookup ON cta.webhook_delivery FOR SELECT TO cta_router USING (true);

CREATE FUNCTION cta.list_workspaces_with_due_webhooks()
  RETURNS TABLE (workspace_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT DISTINCT w.workspace_id FROM cta.webhook_delivery w
    WHERE (w.state = 'pending' AND w.next_attempt_at <= now())
       OR (w.state = 'delivering' AND w.updated_at < now() - interval '10 minutes')
  $$;

GRANT CREATE ON SCHEMA cta TO cta_router;
ALTER FUNCTION cta.list_workspaces_with_due_webhooks() OWNER TO cta_router;
REVOKE CREATE ON SCHEMA cta FROM cta_router;
REVOKE ALL ON FUNCTION cta.list_workspaces_with_due_webhooks() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cta.list_workspaces_with_due_webhooks() TO cta_app;

-- B0 foundation: tenant-scoped connector, receipt, outbox and idempotency tables.
-- Tenant = Twenty workspace (ADR 0001). Every tenant table has FORCE ROW LEVEL SECURITY
-- and runtime code only ever runs as cta_app (see ADR 0002).

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cta_app') THEN
    CREATE ROLE cta_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cta_router') THEN
    CREATE ROLE cta_router NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT;
  END IF;
END
$$;

GRANT cta_router TO CURRENT_USER;

GRANT USAGE ON SCHEMA cta TO cta_app, cta_router;

CREATE FUNCTION cta.current_workspace_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('cta.workspace_id', true), '')::uuid $$;

GRANT EXECUTE ON FUNCTION cta.current_workspace_id() TO cta_app;

CREATE TABLE cta.channel_connection (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  adapter_key text NOT NULL,
  display_name text NOT NULL,
  state text NOT NULL DEFAULT 'unconfigured' CHECK (state IN (
    'unconfigured', 'setup_required', 'verification_pending', 'connected',
    'degraded', 'reauthorization_required', 'paused', 'disconnected')),
  webhook_secret_ref text CHECK (webhook_secret_ref ~ '^env:[A-Z][A-Z0-9_]*$'),
  live_send_enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (workspace_id, id)
);

CREATE TABLE cta.inbound_receipt (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  dedupe_key text NOT NULL,
  dedupe_basis text NOT NULL CHECK (dedupe_basis IN ('provider_event_id', 'semantic')),
  provider_event_type text NOT NULL,
  provider_time timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  content_type text,
  payload bytea NOT NULL,
  payload_sha256 text NOT NULL,
  processing_state text NOT NULL DEFAULT 'pending'
    CHECK (processing_state IN ('pending', 'normalized', 'quarantined')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  normalized_at timestamptz,
  duplicate_count integer NOT NULL DEFAULT 0,
  last_duplicate_at timestamptz,
  UNIQUE (workspace_id, id),
  UNIQUE (workspace_id, connection_id, dedupe_key),
  FOREIGN KEY (workspace_id, connection_id)
    REFERENCES cta.channel_connection (workspace_id, id)
);

CREATE INDEX inbound_receipt_pending_idx
  ON cta.inbound_receipt (workspace_id, next_attempt_at)
  WHERE processing_state = 'pending';

CREATE TABLE cta.outbox_event (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  event_type text NOT NULL,
  envelope jsonb NOT NULL,
  source_receipt_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  available_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  UNIQUE (workspace_id, id),
  CHECK ((envelope ->> 'tenantid')::uuid = workspace_id),
  FOREIGN KEY (workspace_id, source_receipt_id)
    REFERENCES cta.inbound_receipt (workspace_id, id)
);

CREATE INDEX outbox_event_pending_idx
  ON cta.outbox_event (workspace_id, available_at)
  WHERE published_at IS NULL;

CREATE TABLE cta.idempotency_record (
  workspace_id uuid NOT NULL,
  principal text NOT NULL,
  operation text NOT NULL,
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 255),
  request_hash text NOT NULL,
  response_status integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, principal, operation, idempotency_key)
);

DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'channel_connection', 'inbound_receipt', 'outbox_event', 'idempotency_record'
  ]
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

GRANT SELECT, INSERT, UPDATE ON
  cta.channel_connection, cta.inbound_receipt, cta.outbox_event, cta.idempotency_record
  TO cta_app;
GRANT DELETE ON cta.idempotency_record TO cta_app;

-- cta_router answers cross-tenant routing questions (which tenant owns a webhook
-- connection, which tenants have pending work) without ever returning payloads.
GRANT SELECT (id, workspace_id, adapter_key, state, webhook_secret_ref, deleted_at)
  ON cta.channel_connection TO cta_router;
GRANT SELECT (workspace_id, processing_state, next_attempt_at)
  ON cta.inbound_receipt TO cta_router;
GRANT SELECT (workspace_id, published_at, available_at)
  ON cta.outbox_event TO cta_router;

CREATE POLICY router_lookup ON cta.channel_connection FOR SELECT TO cta_router USING (true);
CREATE POLICY router_lookup ON cta.inbound_receipt FOR SELECT TO cta_router USING (true);
CREATE POLICY router_lookup ON cta.outbox_event FOR SELECT TO cta_router USING (true);

CREATE FUNCTION cta.resolve_ingress_connection(p_connection_id uuid)
  RETURNS TABLE (workspace_id uuid, adapter_key text, state text, webhook_secret_ref text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT c.workspace_id, c.adapter_key, c.state, c.webhook_secret_ref
    FROM cta.channel_connection c
    WHERE c.id = p_connection_id AND c.deleted_at IS NULL
  $$;

CREATE FUNCTION cta.list_workspaces_with_pending_work()
  RETURNS TABLE (workspace_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT r.workspace_id FROM cta.inbound_receipt r
    WHERE r.processing_state = 'pending' AND r.next_attempt_at <= now()
    UNION
    SELECT o.workspace_id FROM cta.outbox_event o
    WHERE o.published_at IS NULL AND o.available_at <= now()
  $$;

-- A non-superuser migrator can only hand ownership to a role with CREATE on the schema.
GRANT CREATE ON SCHEMA cta TO cta_router;
ALTER FUNCTION cta.resolve_ingress_connection(uuid) OWNER TO cta_router;
ALTER FUNCTION cta.list_workspaces_with_pending_work() OWNER TO cta_router;
REVOKE CREATE ON SCHEMA cta FROM cta_router;
REVOKE ALL ON FUNCTION cta.resolve_ingress_connection(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION cta.list_workspaces_with_pending_work() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cta.resolve_ingress_connection(uuid) TO cta_app;
GRANT EXECUTE ON FUNCTION cta.list_workspaces_with_pending_work() TO cta_app;

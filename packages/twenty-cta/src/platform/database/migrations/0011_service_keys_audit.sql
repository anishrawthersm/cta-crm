-- C19: scoped service keys for agents, an audit trail of internal API calls, and version numbers
-- on webhook subscriptions (spec R-4-10). Keys are stored as SHA-256 hashes only.

CREATE TABLE cta.service_key (
  id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  name text NOT NULL CHECK (name ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  key_hash text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] NOT NULL CHECK (cardinality(scopes) > 0),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_used_at timestamptz
);

-- A name can be reused once its old key is revoked.
CREATE UNIQUE INDEX service_key_live_name_idx ON cta.service_key (workspace_id, name) WHERE revoked_at IS NULL;

-- Who or which key, what, when and the result; never bodies, tokens or keys.
CREATE TABLE cta.api_audit (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  correlation_id text NOT NULL,
  principal text NOT NULL,
  key_id uuid,
  action text NOT NULL,
  method text NOT NULL,
  path text NOT NULL,
  target_id text,
  status integer NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('ok', 'refused', 'failed')),
  code text
);

CREATE INDEX api_audit_workspace_idx ON cta.api_audit (workspace_id, id DESC);

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['service_key', 'api_audit'] LOOP
    EXECUTE format('ALTER TABLE cta.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE cta.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON cta.%I TO cta_app '
      'USING (workspace_id = cta.current_workspace_id()) '
      'WITH CHECK (workspace_id = cta.current_workspace_id())', table_name);
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE ON cta.service_key TO cta_app;
-- Audit rows are append-only for the runtime role.
GRANT SELECT, INSERT ON cta.api_audit TO cta_app;
GRANT USAGE ON SEQUENCE cta.api_audit_id_seq TO cta_app;

-- Every change, from the API or the CLI, moves the version, so If-Match catches stale writes.
ALTER TABLE cta.webhook_subscription ADD COLUMN version integer NOT NULL DEFAULT 1;

CREATE FUNCTION cta.bump_row_version() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    NEW.version := OLD.version + 1;
    NEW.updated_at := now();
    RETURN NEW;
  END
  $$;

CREATE TRIGGER webhook_subscription_version
  BEFORE UPDATE ON cta.webhook_subscription
  FOR EACH ROW EXECUTE FUNCTION cta.bump_row_version();

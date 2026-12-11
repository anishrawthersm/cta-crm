-- B2: per-connection settings, credential reference and IMAP sync cursors.

ALTER TABLE cta.channel_connection
  ADD COLUMN settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN credential_ref text CHECK (credential_ref ~ '^env:[A-Z][A-Z0-9_]*$');

CREATE TABLE cta.sync_cursor (
  workspace_id uuid NOT NULL,
  connection_id uuid NOT NULL,
  resource text NOT NULL,
  -- IMAP UIDVALIDITY is a 32-bit unsigned value; kept as text so no driver truncates it.
  uid_validity text NOT NULL,
  last_uid bigint NOT NULL DEFAULT 0,
  resets integer NOT NULL DEFAULT 0,
  last_synced_at timestamptz,
  last_error text,
  PRIMARY KEY (workspace_id, connection_id, resource),
  FOREIGN KEY (workspace_id, connection_id)
    REFERENCES cta.channel_connection (workspace_id, id)
);

ALTER TABLE cta.sync_cursor ENABLE ROW LEVEL SECURITY;
ALTER TABLE cta.sync_cursor FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON cta.sync_cursor TO cta_app
  USING (workspace_id = cta.current_workspace_id())
  WITH CHECK (workspace_id = cta.current_workspace_id());
GRANT SELECT, INSERT, UPDATE ON cta.sync_cursor TO cta_app;

CREATE FUNCTION cta.list_connections_to_sync(p_adapter_key text)
  RETURNS TABLE (workspace_id uuid, connection_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
    SELECT c.workspace_id, c.id FROM cta.channel_connection c
    WHERE c.adapter_key = p_adapter_key
      AND c.state IN ('verification_pending', 'connected', 'degraded')
      AND c.deleted_at IS NULL
  $$;

GRANT CREATE ON SCHEMA cta TO cta_router;
ALTER FUNCTION cta.list_connections_to_sync(text) OWNER TO cta_router;
REVOKE CREATE ON SCHEMA cta FROM cta_router;
REVOKE ALL ON FUNCTION cta.list_connections_to_sync(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cta.list_connections_to_sync(text) TO cta_app;

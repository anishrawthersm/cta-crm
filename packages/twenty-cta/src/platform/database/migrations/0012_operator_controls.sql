-- C20: the owner's run-time send controls (pauses, a lower email cap) saved as immutable numbered
-- versions with who, when and a note (spec R-7-4, R-2.1-5). Version 0 is the built-in default.

CREATE TABLE cta.operator_settings_version (
  workspace_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  settings jsonb NOT NULL,
  -- Old and new values, as shown in the preview (or by the pause or resume that made it).
  diff jsonb NOT NULL,
  change_kind text NOT NULL CHECK (change_kind IN ('pause', 'resume', 'publish', 'restore')),
  restored_from integer,
  note text NOT NULL,
  created_by text NOT NULL,
  principal text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, version)
);

-- A change is previewed first; publishing names the preview and fails if anything was published since.
CREATE TABLE cta.operator_settings_preview (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  base_version integer NOT NULL,
  settings jsonb NOT NULL,
  diff jsonb NOT NULL,
  restored_from integer,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  published_version integer
);

CREATE FUNCTION cta.refuse_settings_version_change() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp
  AS $$
  BEGIN
    RAISE EXCEPTION 'Settings versions are immutable; publish or restore a new version instead';
  END
  $$;

CREATE TRIGGER operator_settings_version_immutable
  BEFORE UPDATE OR DELETE ON cta.operator_settings_version
  FOR EACH ROW EXECUTE FUNCTION cta.refuse_settings_version_change();

DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['operator_settings_version', 'operator_settings_preview'] LOOP
    EXECUTE format('ALTER TABLE cta.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE cta.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON cta.%I TO cta_app '
      'USING (workspace_id = cta.current_workspace_id()) '
      'WITH CHECK (workspace_id = cta.current_workspace_id())', table_name);
  END LOOP;
END
$$;

GRANT SELECT, INSERT ON cta.operator_settings_version TO cta_app;
GRANT SELECT, INSERT, UPDATE ON cta.operator_settings_preview TO cta_app;

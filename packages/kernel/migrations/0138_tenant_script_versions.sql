SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.tenant_scripts (
  id text PRIMARY KEY CHECK (id ~ '^tsc_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  kind text NOT NULL CHECK (kind IN ('function','validator','export','condition')),
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,62}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
  created_by text NOT NULL CHECK (created_by ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  UNIQUE (tenant_id, kind, name),
  UNIQUE (tenant_id, id)
);

CREATE TABLE core.tenant_script_versions (
  tenant_id text NOT NULL,
  script_id text NOT NULL,
  version int NOT NULL CHECK (version > 0),
  source text NOT NULL CHECK (octet_length(source) BETWEEN 1 AND 32768),
  source_hash text NOT NULL CHECK (source_hash = encode(sha256(convert_to(source, 'UTF8')), 'hex')),
  created_by text NOT NULL CHECK (created_by ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, script_id, version),
  FOREIGN KEY (tenant_id, script_id) REFERENCES core.tenant_scripts (tenant_id, id)
);

ALTER TABLE core.tenant_scripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenant_scripts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.tenant_scripts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.tenant_script_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenant_script_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.tenant_script_versions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

CREATE TRIGGER tenant_scripts_revision BEFORE UPDATE ON core.tenant_scripts
  FOR EACH ROW EXECUTE FUNCTION core.bump_resource_revision();

GRANT SELECT, INSERT ON core.tenant_scripts, core.tenant_script_versions TO wrongform_app;
GRANT UPDATE (status, updated_at) ON core.tenant_scripts TO wrongform_app;

ALTER TABLE core.form_versions ADD COLUMN script_lock jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(script_lock) = 'object');

RESET ROLE;

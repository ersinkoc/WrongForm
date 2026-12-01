SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.themes (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  name text NOT NULL,
  tokens jsonb NOT NULL,
  logo_file_id text,
  custom_css text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE core.forms (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  slug text NOT NULL CHECK (length(slug) <= 80 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'published', 'closed', 'archived')),
  draft_schema jsonb NOT NULL,
  draft_rev bigint NOT NULL DEFAULT 0 CHECK (draft_rev >= 0),
  current_version_id text,
  theme_id text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, slug),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES core.workspaces (tenant_id, id),
  FOREIGN KEY (tenant_id, theme_id) REFERENCES core.themes (tenant_id, id)
);

CREATE TABLE core.form_ops (
  form_id text NOT NULL,
  rev bigint NOT NULL CHECK (rev > 0),
  tenant_id text NOT NULL,
  op_id text UNIQUE NOT NULL,
  tx_id text NOT NULL,
  source text NOT NULL CHECK (source IN ('user', 'ai', 'mcp', 'system', 'import')),
  actor_id text,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  inverse jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (form_id, rev),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
);

CREATE TABLE core.form_versions (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  version int NOT NULL,
  schema jsonb NOT NULL,
  schema_hash text NOT NULL,
  plugin_lock jsonb NOT NULL,
  draft_rev bigint NOT NULL,
  notes text,
  published_by text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (form_id, version),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
);

CREATE TABLE core.blocks (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  current_version int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE core.block_versions (
  block_id text NOT NULL,
  version int NOT NULL,
  tenant_id text NOT NULL,
  fragment jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (block_id, version),
  FOREIGN KEY (tenant_id, block_id) REFERENCES core.blocks (tenant_id, id)
);

CREATE TABLE core.templates (
  id text PRIMARY KEY,
  tenant_id text,
  name text NOT NULL,
  category text NOT NULL,
  locale text NOT NULL,
  schema jsonb NOT NULL,
  preview_file_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.comments (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  subject_type text NOT NULL CHECK (subject_type IN ('form', 'submission')),
  subject_id text NOT NULL,
  anchor jsonb,
  parent_id text,
  body text NOT NULL,
  author_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES core.comments (tenant_id, id)
);

CREATE INDEX forms_live_workspace_idx ON core.forms (tenant_id, workspace_id) WHERE deleted_at IS NULL;
CREATE INDEX form_ops_created_idx ON core.form_ops (form_id, created_at);

DO $isolation$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['themes', 'forms', 'form_ops', 'form_versions', 'blocks', 'block_versions', 'templates', 'comments']
  LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON core.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))
       WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))',
      table_name
    );
  END LOOP;
END
$isolation$;

CREATE POLICY system_template_reads ON core.templates FOR SELECT USING (tenant_id IS NULL);

GRANT SELECT, INSERT, UPDATE ON core.forms TO wrongform_app;
GRANT SELECT ON core.themes, core.templates TO wrongform_app;

RESET ROLE;

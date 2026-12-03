SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.saved_views (
  id text PRIMARY KEY CHECK (id ~ '^svw_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  owner_id text CHECK (owner_id <> ''),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  query jsonb NOT NULL CHECK (jsonb_typeof(query) = 'object'),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT saved_views_form_fkey FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
);

CREATE INDEX saved_views_form_idx ON core.saved_views (tenant_id, form_id, id);

ALTER TABLE core.saved_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.saved_views FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.saved_views
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.saved_views TO wrongform_app;
GRANT UPDATE (owner_id, name, query, revision, updated_at) ON core.saved_views TO wrongform_app;

RESET ROLE;

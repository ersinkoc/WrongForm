SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.google_sheets_form_mappings (
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  form_id text NOT NULL CHECK (form_id ~ '^frm_[0-9A-HJKMNP-TV-Z]{26}$'),
  publication_id text NOT NULL CHECK (publication_id ~ '^fv_[0-9A-HJKMNP-TV-Z]{26}$'),
  spreadsheet_id text NOT NULL CHECK (spreadsheet_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  connection_revision text NOT NULL CHECK (connection_revision ~ '^[A-Za-z0-9_-]{43}$'),
  sheet_id int NOT NULL CHECK (sheet_id >= 0),
  field_ids text[] NOT NULL CHECK (cardinality(field_ids) BETWEEN 1 AND 18277),
  enabled boolean NOT NULL,
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  PRIMARY KEY (tenant_id, form_id)
);

ALTER TABLE core.google_sheets_form_mappings ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.google_sheets_form_mappings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.google_sheets_form_mappings
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.google_sheets_form_mappings TO wrongform_app;
GRANT UPDATE (publication_id, spreadsheet_id, connection_revision, sheet_id, field_ids, enabled, revision)
  ON core.google_sheets_form_mappings TO wrongform_app;

RESET ROLE;

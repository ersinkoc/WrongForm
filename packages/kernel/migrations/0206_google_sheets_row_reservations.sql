SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.google_sheets_form_mappings
  ADD COLUMN activated_at timestamptz NOT NULL DEFAULT statement_timestamp();

GRANT UPDATE (activated_at) ON core.google_sheets_form_mappings TO wrongform_app;

CREATE TABLE core.google_sheets_row_reservations (
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  form_id text NOT NULL CHECK (form_id ~ '^frm_[0-9A-HJKMNP-TV-Z]{26}$'),
  spreadsheet_id text NOT NULL CHECK (spreadsheet_id ~ '^[A-Za-z0-9_-]{1,128}$'),
  sheet_id int NOT NULL CHECK (sheet_id >= 0),
  submission_id text NOT NULL CHECK (submission_id ~ '^sub_[0-9A-HJKMNP-TV-Z]{26}$'),
  metadata_id int GENERATED ALWAYS AS IDENTITY UNIQUE CHECK (metadata_id > 0),
  PRIMARY KEY (tenant_id, form_id, spreadsheet_id, sheet_id, submission_id)
);

ALTER TABLE core.google_sheets_row_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.google_sheets_row_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.google_sheets_row_reservations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.google_sheets_row_reservations TO wrongform_app;

RESET ROLE;

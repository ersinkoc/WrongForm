SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.document_bulk_jobs (
  id text PRIMARY KEY CHECK (id ~ '^dbt_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  form_id text NOT NULL,
  workspace_id text NOT NULL,
  requested_by text NOT NULL,
  requested_by_kind text NOT NULL CHECK (requested_by_kind IN ('user', 'apiKey')),
  requested_at timestamptz NOT NULL,
  merge boolean NOT NULL,
  total int NOT NULL CHECK (total BETWEEN 1 AND 1000),
  file_id text NOT NULL UNIQUE CHECK (file_id ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ready', 'failed')),
  completed_at timestamptz,
  UNIQUE (tenant_id, id),
  CHECK ((status = 'queued') = (completed_at IS NULL))
);

ALTER TABLE core.document_bulk_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.document_bulk_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.document_bulk_jobs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.document_bulk_jobs TO wrongform_app;
GRANT UPDATE (status, completed_at) ON core.document_bulk_jobs TO wrongform_app;

ALTER TABLE core.document_render_jobs ADD COLUMN bulk_id text;
ALTER TABLE core.document_render_jobs ADD COLUMN bulk_position int;

ALTER TABLE core.document_render_jobs
  ADD CONSTRAINT document_render_jobs_bulk_fkey
    FOREIGN KEY (tenant_id, bulk_id) REFERENCES core.document_bulk_jobs (tenant_id, id),
  ADD CONSTRAINT document_render_jobs_bulk_position_check
    CHECK ((bulk_id IS NULL AND bulk_position IS NULL)
      OR (bulk_id IS NOT NULL AND bulk_position IS NOT NULL AND bulk_position BETWEEN 1 AND 1000
        AND requested_by_kind IN ('user', 'apiKey')));
CREATE UNIQUE INDEX document_render_jobs_bulk_position_idx ON core.document_render_jobs (tenant_id, bulk_id, bulk_position)
  WHERE bulk_id IS NOT NULL;

ALTER TABLE core.files DROP CONSTRAINT files_owner_type_check;
ALTER TABLE core.files ADD CONSTRAINT files_owner_type_check CHECK (
  owner_type IN ('respondent_session','submission','theme','template','document','export','gdpr','ai','form_media','document_bulk')
);

RESET ROLE;

SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.document_render_jobs (
  id text PRIMARY KEY CHECK (id ~ '^doc_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  submission_id text NOT NULL,
  workspace_id text NOT NULL,
  revision text NOT NULL CHECK (revision ~ '^[1-9][0-9]{0,18}$'),
  template_id text NOT NULL,
  template_version int NOT NULL,
  file_id text NOT NULL UNIQUE CHECK (file_id ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'),
  requested_by text NOT NULL,
  requested_by_kind text NOT NULL CHECK (requested_by_kind IN ('user', 'apiKey')),
  locale text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'ready', 'failed')),
  requested_at timestamptz NOT NULL,
  completed_at timestamptz,
  CHECK ((status = 'queued') = (completed_at IS NULL)),
  CONSTRAINT document_render_jobs_template_fkey FOREIGN KEY (tenant_id, template_id, template_version)
    REFERENCES core.document_template_versions (tenant_id, template_id, version)
);

ALTER TABLE core.document_render_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.document_render_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.document_render_jobs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.document_render_jobs TO wrongform_app;
GRANT UPDATE (status, completed_at) ON core.document_render_jobs TO wrongform_app;

RESET ROLE;

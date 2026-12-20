SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.document_preview_jobs (
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  id uuid NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  input bytea,
  input_version int,
  output bytea,
  output_version int,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, id),
  CHECK ((status IN ('queued', 'running')) = (input IS NOT NULL AND input_version IS NOT NULL)),
  CHECK ((status = 'ready') = (output IS NOT NULL AND output_version IS NOT NULL))
);

CREATE INDEX document_preview_jobs_expiry ON core.document_preview_jobs (expires_at, tenant_id, id);
CREATE INDEX document_preview_jobs_queued ON core.document_preview_jobs (expires_at, tenant_id, id) WHERE status = 'queued';
ALTER TABLE core.document_preview_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.document_preview_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.document_preview_jobs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT, DELETE ON core.document_preview_jobs TO wrongform_app;
GRANT UPDATE (status, input, input_version, output, output_version) ON core.document_preview_jobs TO wrongform_app;
RESET ROLE;

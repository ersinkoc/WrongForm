SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.ai_digitize_jobs (
  id text PRIMARY KEY CHECK (id ~ '^aij_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  workspace_id text NOT NULL,
  file_id text NOT NULL,
  requested_by text NOT NULL,
  requested_by_kind text NOT NULL CHECK (requested_by_kind IN ('user', 'apiKey')),
  locale text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('single', 'wizard')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  attempt_id text CHECK (attempt_id ~ '^aij_[0-9A-HJKMNP-TV-Z]{26}$'),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
  processed_pages int NOT NULL DEFAULT 0 CHECK (processed_pages BETWEEN 0 AND 20),
  total_pages int CHECK (total_pages BETWEEN 1 AND 20),
  result jsonb CHECK (jsonb_typeof(result) = 'object' AND octet_length(result::text) <= 3145728),
  failure_code text CHECK (failure_code ~ '^[a-z][a-z0-9_]*[.][a-z][a-z0-9_]*$'),
  created_at timestamptz NOT NULL,
  completed_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES core.workspaces (tenant_id, id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id),
  CONSTRAINT ai_digitize_jobs_running_check CHECK ((status = 'running') = (attempt_id IS NOT NULL)),
  CONSTRAINT ai_digitize_jobs_ready_result_check CHECK ((status = 'ready') = (result IS NOT NULL)),
  CONSTRAINT ai_digitize_jobs_failed_code_check CHECK ((status = 'failed') = (failure_code IS NOT NULL)),
  CONSTRAINT ai_digitize_jobs_completion_check CHECK ((status IN ('ready', 'failed')) = (completed_at IS NOT NULL)),
  CONSTRAINT ai_digitize_jobs_page_progress_check CHECK ((total_pages IS NULL AND processed_pages = 0) OR (total_pages IS NOT NULL AND processed_pages <= total_pages)),
  CONSTRAINT ai_digitize_jobs_ready_pages_check CHECK (status <> 'ready' OR (total_pages IS NOT NULL AND processed_pages = total_pages))
);

CREATE INDEX ai_digitize_jobs_file_idx ON core.ai_digitize_jobs (tenant_id, file_id);

ALTER TABLE core.ai_digitize_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.ai_digitize_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.ai_digitize_jobs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.ai_digitize_jobs TO wrongform_app;
GRANT UPDATE (status, attempt_id, revision, processed_pages, total_pages, result, failure_code, completed_at)
  ON core.ai_digitize_jobs TO wrongform_app;

RESET ROLE;

SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.ai_jobs (
  id text PRIMARY KEY CHECK (id ~ '^aij_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  feature text NOT NULL,
  request_id text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  prompt_id text,
  prompt_version int,
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'completed', 'failed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT ai_jobs_prompt_check CHECK (
    (prompt_id IS NULL AND prompt_version IS NULL) OR
    (prompt_id IS NOT NULL AND prompt_id ~ '^[a-z][a-z0-9._-]{0,127}$' AND prompt_version IS NOT NULL AND prompt_version > 0)
  ),
  CONSTRAINT ai_jobs_completion_check CHECK ((status = 'reserved') = (completed_at IS NULL))
);

CREATE INDEX ai_jobs_request_idx ON core.ai_jobs (tenant_id, request_id, id);

ALTER TABLE core.ai_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.ai_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.ai_jobs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.ai_usage ADD CONSTRAINT ai_usage_job_fkey
  FOREIGN KEY (tenant_id, job_id) REFERENCES core.ai_jobs (tenant_id, id);

GRANT SELECT, INSERT ON core.ai_jobs TO wrongform_app;
GRANT UPDATE (status, completed_at) ON core.ai_jobs TO wrongform_app;

RESET ROLE;

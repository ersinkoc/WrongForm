SET LOCAL ROLE wrongform_platform;

CREATE INDEX ai_jobs_reserved_tenant_idx
  ON core.ai_jobs (tenant_id, created_at) WHERE status = 'reserved';

RESET ROLE;

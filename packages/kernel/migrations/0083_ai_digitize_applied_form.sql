SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.ai_digitize_jobs ADD COLUMN applied_form_id text;
ALTER TABLE core.ai_digitize_jobs
  ADD CONSTRAINT ai_digitize_jobs_applied_form_fkey
    FOREIGN KEY (tenant_id, applied_form_id) REFERENCES core.forms (tenant_id, id),
  ADD CONSTRAINT ai_digitize_jobs_applied_form_check CHECK (applied_form_id IS NULL OR status = 'ready');
CREATE UNIQUE INDEX ai_digitize_jobs_applied_form_idx ON core.ai_digitize_jobs (tenant_id, applied_form_id)
  WHERE applied_form_id IS NOT NULL;
GRANT UPDATE (applied_form_id) ON core.ai_digitize_jobs TO wrongform_app;

RESET ROLE;

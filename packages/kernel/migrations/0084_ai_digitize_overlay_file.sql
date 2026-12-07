SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.ai_digitize_jobs ADD COLUMN overlay_file_id text;
ALTER TABLE core.ai_digitize_jobs
  ADD CONSTRAINT ai_digitize_jobs_overlay_file_fkey
    FOREIGN KEY (tenant_id, overlay_file_id) REFERENCES core.files (tenant_id, id),
  ADD CONSTRAINT ai_digitize_jobs_overlay_file_check CHECK (overlay_file_id IS NULL OR applied_form_id IS NOT NULL);
CREATE UNIQUE INDEX ai_digitize_jobs_overlay_file_idx ON core.ai_digitize_jobs (tenant_id, overlay_file_id)
  WHERE overlay_file_id IS NOT NULL;
GRANT UPDATE (overlay_file_id) ON core.ai_digitize_jobs TO wrongform_app;

RESET ROLE;

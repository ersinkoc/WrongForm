SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.ai_digitize_jobs ADD COLUMN source_kind text NOT NULL DEFAULT 'pdf' CHECK (source_kind IN ('pdf', 'images'));
ALTER TABLE core.ai_digitize_jobs DROP CONSTRAINT ai_digitize_jobs_overlay_file_check;
ALTER TABLE core.ai_digitize_jobs ADD CONSTRAINT ai_digitize_jobs_overlay_file_check
  CHECK (overlay_file_id IS NULL OR (source_kind = 'pdf' AND applied_form_id IS NOT NULL));

CREATE TABLE core.ai_digitize_image_pages (
  tenant_id text NOT NULL,
  job_id text NOT NULL,
  position int NOT NULL CHECK (position BETWEEN 1 AND 10),
  file_id text NOT NULL,
  PRIMARY KEY (tenant_id, job_id, position),
  UNIQUE (tenant_id, job_id, file_id),
  FOREIGN KEY (tenant_id, job_id) REFERENCES core.ai_digitize_jobs (tenant_id, id),
  FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id)
);
CREATE INDEX ai_digitize_image_pages_file_idx ON core.ai_digitize_image_pages (tenant_id, file_id);

ALTER TABLE core.ai_digitize_image_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.ai_digitize_image_pages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.ai_digitize_image_pages
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.ai_digitize_image_pages TO wrongform_app;

RESET ROLE;

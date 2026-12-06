SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.document_render_jobs
  DROP CONSTRAINT document_render_jobs_requested_by_kind_check,
  ADD CONSTRAINT document_render_jobs_requested_by_kind_check CHECK (requested_by_kind IN ('user', 'apiKey', 'respondent'));

CREATE UNIQUE INDEX document_render_jobs_receipt_idx ON core.document_render_jobs (tenant_id, submission_id)
  WHERE requested_by_kind = 'respondent';

RESET ROLE;

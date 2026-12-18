SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.document_render_jobs
  ADD COLUMN failure_code text,
  ADD CONSTRAINT document_render_jobs_failure_code_check CHECK (
    failure_code IS NULL OR (status = 'failed' AND failure_code = 'signing_identity_unavailable')
  ) NOT VALID;
GRANT UPDATE (failure_code) ON core.document_render_jobs TO wrongform_app;

RESET ROLE;

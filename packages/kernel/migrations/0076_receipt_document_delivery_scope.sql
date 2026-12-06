SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.document_render_jobs ADD COLUMN receipt_public boolean NOT NULL DEFAULT false;
ALTER TABLE core.document_render_jobs ADD COLUMN receipt_email_event_id text;

UPDATE core.document_render_jobs SET receipt_public = true WHERE requested_by_kind = 'respondent';

ALTER TABLE core.document_render_jobs
  ADD CONSTRAINT document_render_jobs_receipt_scope_check
    CHECK ((requested_by_kind = 'respondent') = (receipt_public OR receipt_email_event_id IS NOT NULL)),
  ADD CONSTRAINT document_render_jobs_receipt_event_check
    CHECK (receipt_email_event_id IS NULL OR receipt_email_event_id ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$');

RESET ROLE;

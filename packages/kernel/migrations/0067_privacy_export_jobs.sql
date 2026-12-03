SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.gdpr_requests ADD COLUMN prepared_by text CHECK (prepared_by <> '');
ALTER TABLE core.gdpr_requests ADD COLUMN prepared_by_kind text CHECK (prepared_by_kind IN ('user', 'apiKey'));
ALTER TABLE core.gdpr_requests ADD COLUMN attempt_id text CHECK (attempt_id ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$');
ALTER TABLE core.gdpr_requests ADD CONSTRAINT gdpr_requests_preparation_check CHECK ((prepared_by IS NULL) = (prepared_by_kind IS NULL));
ALTER TABLE core.gdpr_requests ADD CONSTRAINT gdpr_requests_attempt_check CHECK (attempt_id IS NULL OR status = 'processing');
GRANT UPDATE (prepared_by, prepared_by_kind, status, result_file_id, attempt_id, completed_at) ON core.gdpr_requests TO wrongform_app;

RESET ROLE;

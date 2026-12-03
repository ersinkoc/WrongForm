SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submission_correction_requests (
  id text PRIMARY KEY CHECK (id ~ '^cor_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  submission_id text NOT NULL,
  note text NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 2000),
  field_keys text[] CHECK (cardinality(field_keys) BETWEEN 1 AND 200 AND array_position(field_keys, NULL) IS NULL),
  token_digest text NOT NULL UNIQUE CHECK (token_digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  CONSTRAINT correction_requests_submission_fkey FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id),
  CONSTRAINT correction_requests_window_check CHECK (expires_at > created_at AND
    (completed_at IS NULL OR (completed_at >= created_at AND completed_at < expires_at)))
);

CREATE INDEX correction_requests_submission_idx ON core.submission_correction_requests (tenant_id, submission_id, created_at DESC, id);

ALTER TABLE core.submission_correction_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.submission_correction_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.submission_correction_requests
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.submission_correction_requests TO wrongform_app;
GRANT UPDATE (completed_at) ON core.submission_correction_requests TO wrongform_app;

RESET ROLE;

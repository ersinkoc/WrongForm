SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.exports (
  id text PRIMARY KEY CHECK (id ~ '^exp_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  form_version_id text NOT NULL,
  format text NOT NULL CHECK (format <> ''),
  locale text NOT NULL CHECK (locale <> ''),
  query jsonb NOT NULL CHECK (jsonb_typeof(query) = 'object'),
  latest_number bigint NOT NULL CHECK (latest_number BETWEEN 0 AND 9007199254740991),
  requested_by text NOT NULL CHECK (requested_by <> ''),
  requested_by_kind text NOT NULL CHECK (requested_by_kind IN ('user', 'apiKey')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ready', 'failed')),
  attempt_id text CHECK (attempt_id <> ''),
  processed_count bigint NOT NULL DEFAULT 0 CHECK (processed_count BETWEEN 0 AND latest_number),
  file_id text,
  row_count bigint CHECK (row_count BETWEEN 0 AND 9007199254740991),
  failure_code text CHECK (failure_code <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (tenant_id, id),
  CONSTRAINT exports_publication_fkey FOREIGN KEY (tenant_id, form_id, form_version_id)
    REFERENCES core.form_versions (tenant_id, form_id, id),
  CONSTRAINT exports_file_fkey FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id),
  CONSTRAINT exports_state_check CHECK (
    ((status = 'running') = (attempt_id IS NOT NULL))
    AND ((status = 'ready') = (file_id IS NOT NULL))
    AND ((status = 'ready') = (row_count IS NOT NULL))
    AND ((status = 'failed') = (failure_code IS NOT NULL))
    AND ((status IN ('ready', 'failed')) = (completed_at IS NOT NULL))
  )
);

CREATE INDEX exports_form_created_idx ON core.exports (tenant_id, form_id, created_at DESC, id DESC);

ALTER TABLE core.exports ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.exports FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.exports
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.exports TO wrongform_app;
GRANT UPDATE (status, attempt_id, processed_count, file_id, row_count, failure_code, updated_at, completed_at)
  ON core.exports TO wrongform_app;

RESET ROLE;

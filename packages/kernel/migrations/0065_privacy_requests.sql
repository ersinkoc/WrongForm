SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.gdpr_requests (
  id text PRIMARY KEY CHECK (id ~ '^gdr_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  kind text NOT NULL CHECK (kind IN ('export', 'erase')),
  subject_email_hash text NOT NULL CHECK (subject_email_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'processing', 'completed', 'failed')),
  result_file_id text,
  requested_by text NOT NULL CHECK (requested_by <> ''),
  requested_by_kind text NOT NULL CHECK (requested_by_kind IN ('user', 'apiKey')),
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT gdpr_requests_file_fkey FOREIGN KEY (tenant_id, result_file_id) REFERENCES core.files (tenant_id, id),
  CONSTRAINT gdpr_requests_completion_check CHECK ((status IN ('completed', 'failed')) = (completed_at IS NOT NULL)),
  CONSTRAINT gdpr_requests_result_check CHECK (result_file_id IS NULL OR (kind = 'export' AND status = 'completed'))
);

CREATE INDEX gdpr_requests_tenant_order_idx ON core.gdpr_requests (tenant_id, id DESC);

ALTER TABLE core.gdpr_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.gdpr_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.gdpr_requests
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.gdpr_requests TO wrongform_app;

RESET ROLE;

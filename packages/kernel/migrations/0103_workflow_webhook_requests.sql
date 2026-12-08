CREATE TABLE core.workflow_webhook_requests (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  run_id text NOT NULL,
  token_id text NOT NULL,
  webhook_id text NOT NULL,
  target_hash text NOT NULL CHECK (target_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, run_id, token_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES core.workflow_runs (tenant_id, id)
);
ALTER TABLE core.workflow_webhook_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.workflow_webhook_requests FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.workflow_webhook_requests
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.workflow_webhook_requests TO wrongform_app;

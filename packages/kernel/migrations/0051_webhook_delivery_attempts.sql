SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.webhook_deliveries ADD COLUMN attempt_count int NOT NULL DEFAULT 0 CHECK (attempt_count BETWEEN 0 AND 10);
ALTER TABLE core.webhook_deliveries ADD COLUMN prepared_payload text CHECK (octet_length(prepared_payload) <= 1048576 AND jsonb_typeof(prepared_payload::jsonb) = 'object');
ALTER TABLE core.webhook_deliveries ADD COLUMN next_attempt_at timestamptz DEFAULT now();
ALTER TABLE core.webhook_deliveries ADD COLUMN enqueued_at timestamptz;
ALTER TABLE core.webhook_deliveries ADD CONSTRAINT webhook_deliveries_tenant_id_id_key UNIQUE (tenant_id, id);

UPDATE core.webhook_deliveries SET next_attempt_at = NULL WHERE status IN ('succeeded', 'dead', 'cancelled');

ALTER TABLE core.webhook_deliveries ADD CONSTRAINT webhook_delivery_retry_state
  CHECK ((status IN ('pending', 'failed')) = (next_attempt_at IS NOT NULL));

CREATE INDEX webhook_deliveries_due_idx ON core.webhook_deliveries (next_attempt_at, id) WHERE status IN ('pending', 'failed');

CREATE TABLE core.webhook_delivery_attempts (
  tenant_id text NOT NULL,
  delivery_id text NOT NULL,
  attempt int NOT NULL CHECK (attempt BETWEEN 1 AND 10),
  outcome text NOT NULL CHECK (outcome IN ('succeeded', 'http_error', 'network_error', 'secret_unavailable')),
  status_code int CHECK (status_code BETWEEN 100 AND 599),
  elapsed_ms int NOT NULL CHECK (elapsed_ms >= 0),
  started_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, delivery_id, attempt),
  CONSTRAINT webhook_attempts_delivery_fkey FOREIGN KEY (tenant_id, delivery_id)
    REFERENCES core.webhook_deliveries(tenant_id, id),
  CONSTRAINT webhook_attempts_outcome_status CHECK (
    (outcome = 'succeeded' AND status_code IS NOT NULL AND status_code BETWEEN 200 AND 299)
    OR (outcome = 'http_error' AND status_code IS NOT NULL AND status_code NOT BETWEEN 200 AND 299)
    OR (outcome IN ('network_error', 'secret_unavailable') AND status_code IS NULL)
  )
);

ALTER TABLE core.webhook_delivery_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.webhook_delivery_attempts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.webhook_delivery_attempts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.webhook_delivery_attempts TO wrongform_app;
GRANT UPDATE (attempt_count, prepared_payload, next_attempt_at, enqueued_at, status) ON core.webhook_deliveries TO wrongform_app;

RESET ROLE;

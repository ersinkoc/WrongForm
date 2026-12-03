SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.webhook_deliveries (
  id text PRIMARY KEY CHECK (id ~ '^dlv_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  webhook_id text NOT NULL,
  event_id text NOT NULL CHECK (event_id ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'),
  event_type text NOT NULL CHECK (event_type <> ''),
  form_id text CHECK (form_id ~ '^frm_[0-9A-HJKMNP-TV-Z]{26}$'),
  target_hash text NOT NULL CHECK (target_hash ~ '^[0-9a-f]{64}$'),
  payload text NOT NULL CHECK (octet_length(payload) <= 1048576 AND jsonb_typeof(payload::jsonb) = 'object'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'failed', 'dead', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, webhook_id, event_id),
  CONSTRAINT webhook_deliveries_endpoint_fkey FOREIGN KEY (tenant_id, webhook_id) REFERENCES core.webhooks(tenant_id, id)
);

CREATE INDEX webhook_deliveries_pending_idx ON core.webhook_deliveries (tenant_id, created_at, id) WHERE status = 'pending';

ALTER TABLE core.webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.webhook_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.webhook_deliveries
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.webhook_deliveries TO wrongform_app;

RESET ROLE;

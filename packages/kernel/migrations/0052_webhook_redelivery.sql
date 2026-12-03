SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.webhook_deliveries ADD COLUMN replay_of text;
ALTER TABLE core.webhook_deliveries ADD CONSTRAINT webhook_deliveries_source_fkey
  FOREIGN KEY (tenant_id, replay_of) REFERENCES core.webhook_deliveries(tenant_id, id);

ALTER TABLE core.webhook_deliveries DROP CONSTRAINT webhook_deliveries_tenant_id_webhook_id_event_id_key;
CREATE UNIQUE INDEX webhook_deliveries_initial_event_idx
  ON core.webhook_deliveries (tenant_id, webhook_id, event_id) WHERE replay_of IS NULL;

CREATE INDEX webhook_deliveries_endpoint_history_idx ON core.webhook_deliveries (tenant_id, webhook_id, id DESC);

RESET ROLE;

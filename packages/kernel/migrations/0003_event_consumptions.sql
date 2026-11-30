SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.event_consumptions ADD COLUMN tenant_id text;

UPDATE core.event_consumptions AS consumption
SET tenant_id = event.tenant_id
FROM core.outbox AS event
WHERE event.id = consumption.event_id AND event.tenant_id IS NOT NULL;

ALTER TABLE core.event_consumptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.event_consumptions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.event_consumptions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.event_consumptions TO wrongform_app;

RESET ROLE;

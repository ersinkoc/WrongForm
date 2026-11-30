SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.event_deliveries (
  id text PRIMARY KEY,
  tenant_id text,
  consumer text NOT NULL,
  event_id text NOT NULL,
  generation int NOT NULL CHECK (generation >= 0),
  attempt int NOT NULL CHECK (attempt BETWEEN 1 AND 10),
  status text NOT NULL CHECK (status IN ('queued', 'retry_wait', 'dead', 'finished')),
  next_attempt_at timestamptz,
  event jsonb,
  UNIQUE (consumer, event_id),
  CHECK ((status = 'retry_wait') = (next_attempt_at IS NOT NULL)),
  CHECK ((status = 'finished') = (event IS NULL))
);

CREATE INDEX event_deliveries_due_idx ON core.event_deliveries (next_attempt_at, id) WHERE status = 'retry_wait';
CREATE INDEX event_deliveries_dead_idx ON core.event_deliveries (id) WHERE status = 'dead';

ALTER TABLE core.event_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.event_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.event_deliveries
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT, UPDATE (attempt, status, next_attempt_at, event) ON core.event_deliveries TO wrongform_app;

RESET ROLE;

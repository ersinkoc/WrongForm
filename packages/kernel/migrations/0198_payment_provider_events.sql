SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.payment_intents ADD CONSTRAINT payment_intents_tenant_id_id_key UNIQUE (tenant_id, id);

CREATE TABLE core.payment_provider_events (
  tenant_id text NOT NULL,
  provider text NOT NULL,
  delivery_id text NOT NULL CHECK (char_length(delivery_id) BETWEEN 1 AND 256),
  payment_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('captured', 'failed', 'refunded')),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  received_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, provider, delivery_id),
  CONSTRAINT payment_provider_events_payment_fkey FOREIGN KEY (tenant_id, payment_id) REFERENCES core.payment_intents (tenant_id, id)
);

CREATE INDEX payment_provider_events_payment_idx ON core.payment_provider_events (tenant_id, payment_id);
ALTER TABLE core.payment_provider_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.payment_provider_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.payment_provider_events
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.payment_provider_events TO wrongform_app;

RESET ROLE;

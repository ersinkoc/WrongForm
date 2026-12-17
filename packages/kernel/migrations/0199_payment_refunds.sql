SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.payment_refunds (
  id text PRIMARY KEY CHECK (id ~ '^prf_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  payment_id text NOT NULL,
  request_key_hash text NOT NULL CHECK (request_key_hash ~ '^[0-9a-f]{64}$'),
  requested_minor bigint CHECK (requested_minor BETWEEN 1 AND 9007199254740991),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL CHECK (status IN ('reserved', 'pending', 'succeeded', 'failed')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  claim_token uuid,
  claim_until timestamptz,
  provider_refund_id text CHECK (char_length(provider_refund_id) BETWEEN 1 AND 256),
  UNIQUE (tenant_id, payment_id, request_key_hash),
  UNIQUE (tenant_id, payment_id, provider_refund_id),
  CONSTRAINT payment_refunds_payment_fkey FOREIGN KEY (tenant_id, payment_id) REFERENCES core.payment_intents (tenant_id, id),
  CONSTRAINT payment_refunds_state_check CHECK (
    (status = 'reserved' AND claim_token IS NOT NULL AND claim_until IS NOT NULL AND provider_refund_id IS NULL)
    OR (status <> 'reserved' AND claim_token IS NULL AND claim_until IS NULL AND provider_refund_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX payment_refunds_unresolved_idx
  ON core.payment_refunds (tenant_id, payment_id) WHERE status IN ('reserved', 'pending');
ALTER TABLE core.payment_refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.payment_refunds FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.payment_refunds
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.payment_refunds TO wrongform_app;
GRANT UPDATE (status, claim_token, claim_until, provider_refund_id) ON core.payment_refunds TO wrongform_app;

RESET ROLE;

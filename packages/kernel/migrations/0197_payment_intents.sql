SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.payment_intents (
  id text PRIMARY KEY CHECK (id ~ '^pmt_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  session_id text NOT NULL,
  form_id text NOT NULL,
  form_version_id text NOT NULL,
  quote_hash text NOT NULL CHECK (quote_hash ~ '^[0-9a-f]{64}$'),
  provider text NOT NULL,
  provider_binding text NOT NULL CHECK (provider_binding ~ '^[0-9a-f]{64}$'),
  amount_minor bigint NOT NULL CHECK (amount_minor BETWEEN 1 AND 9007199254740991),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  mode text NOT NULL CHECK (mode IN ('capture', 'authorize')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  claim_token uuid,
  claim_until timestamptz,
  provider_intent_id text CHECK (char_length(provider_intent_id) BETWEEN 1 AND 256),
  client_ciphertext bytea CHECK (octet_length(client_ciphertext) > 0),
  client_key_version integer CHECK (client_key_version > 0),
  expires_at timestamptz,
  consumed_by text,
  UNIQUE (tenant_id, session_id, quote_hash),
  UNIQUE (tenant_id, provider, provider_intent_id),
  UNIQUE (tenant_id, consumed_by),
  CONSTRAINT payment_intents_state_check CHECK (
    (claim_token IS NOT NULL AND claim_until IS NOT NULL AND provider_intent_id IS NULL
      AND client_ciphertext IS NULL AND client_key_version IS NULL AND expires_at IS NULL AND consumed_by IS NULL)
    OR
    (claim_token IS NULL AND claim_until IS NULL AND provider_intent_id IS NOT NULL
      AND client_ciphertext IS NOT NULL AND client_key_version IS NOT NULL AND expires_at IS NOT NULL)
  )
);

ALTER TABLE core.payment_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.payment_intents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.payment_intents
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.payment_intents TO wrongform_app;
GRANT UPDATE (claim_token, claim_until, provider_intent_id, client_ciphertext, client_key_version, expires_at, consumed_by)
  ON core.payment_intents TO wrongform_app;

RESET ROLE;

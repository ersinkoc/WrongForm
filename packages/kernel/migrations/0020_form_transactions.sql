SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.form_ops DROP CONSTRAINT form_ops_op_id_key;
ALTER TABLE core.form_ops ADD CONSTRAINT form_ops_tenant_id_form_id_op_id_key UNIQUE (tenant_id, form_id, op_id);

CREATE TABLE core.form_transactions (
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  tx_id text NOT NULL,
  actor_kind text NOT NULL CHECK (actor_kind IN ('user', 'apiKey')),
  actor_id text NOT NULL,
  request_hash text NOT NULL,
  idempotency_key_hash text,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, form_id, tx_id),
  CONSTRAINT form_transactions_idempotency_key UNIQUE (tenant_id, form_id, actor_kind, actor_id, idempotency_key_hash),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
);

ALTER TABLE core.form_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.form_transactions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.form_transactions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.form_ops, core.form_transactions TO wrongform_app;

RESET ROLE;

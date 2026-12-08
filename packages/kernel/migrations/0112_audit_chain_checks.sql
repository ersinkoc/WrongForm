SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.audit_chain_checks (
  tenant_id text,
  tenant_key text GENERATED ALWAYS AS (COALESCE(tenant_id, '')) STORED,
  checked_at timestamptz NOT NULL,
  first_broken_seq bigint CHECK (first_broken_seq > 0),
  PRIMARY KEY (tenant_key)
);

ALTER TABLE core.audit_chain_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_chain_checks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.audit_chain_checks USING (false) WITH CHECK (false);

CREATE TABLE core.audit_chain_check_runs (
  id text PRIMARY KEY,
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

RESET ROLE;

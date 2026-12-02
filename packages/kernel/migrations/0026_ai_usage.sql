SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.usage_counters (
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  metric text NOT NULL,
  value bigint NOT NULL CHECK (value >= 0),
  PRIMARY KEY (tenant_id, period, metric)
);

CREATE TABLE core.ai_usage (
  id text PRIMARY KEY,
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  job_id text,
  feature text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  request_id text NOT NULL,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  reserved_input_tokens int NOT NULL CHECK (reserved_input_tokens >= 0),
  reserved_output_tokens int NOT NULL CHECK (reserved_output_tokens >= 0),
  input_tokens int NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens int NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  cost_micros bigint NOT NULL DEFAULT 0 CHECK (cost_micros >= 0),
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'completed', 'failed', 'cancelled')),
  usage_reported boolean NOT NULL DEFAULT false,
  priced boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);

CREATE INDEX ai_usage_tenant_period_idx ON core.ai_usage (tenant_id, period, id);

DO $isolation$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['usage_counters', 'ai_usage'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON core.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))
       WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))', table_name
    );
  END LOOP;
END
$isolation$;

GRANT SELECT, INSERT ON core.usage_counters, core.ai_usage TO wrongform_app;
GRANT UPDATE (value) ON core.usage_counters TO wrongform_app;
GRANT UPDATE (input_tokens, output_tokens, cost_micros, status, usage_reported, priced, settled_at) ON core.ai_usage TO wrongform_app;

RESET ROLE;

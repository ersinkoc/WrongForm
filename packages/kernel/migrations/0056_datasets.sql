SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.datasets (
  id text PRIMARY KEY CHECK (id ~ '^ds_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  key text NOT NULL,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  columns jsonb NOT NULL CHECK (jsonb_typeof(columns) = 'array'),
  row_key_column text NOT NULL,
  active_version int NOT NULL DEFAULT 0 CHECK (active_version >= 0),
  row_count int NOT NULL DEFAULT 0 CHECK (row_count BETWEEN 0 AND 100000),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, key),
  UNIQUE (tenant_id, id)
);

CREATE TABLE core.dataset_versions (
  tenant_id text NOT NULL,
  dataset_id text NOT NULL,
  version int NOT NULL CHECK (version > 0),
  row_count int NOT NULL CHECK (row_count BETWEEN 0 AND 100000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, dataset_id, version),
  CONSTRAINT dataset_versions_dataset_fkey FOREIGN KEY (tenant_id, dataset_id) REFERENCES core.datasets (tenant_id, id)
);

CREATE TABLE core.dataset_rows (
  tenant_id text NOT NULL,
  dataset_id text NOT NULL,
  version int NOT NULL,
  row_key text NOT NULL CHECK (char_length(row_key) BETWEEN 1 AND 512),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),
  PRIMARY KEY (tenant_id, dataset_id, version, row_key),
  CONSTRAINT dataset_rows_version_fkey FOREIGN KEY (tenant_id, dataset_id, version)
    REFERENCES core.dataset_versions (tenant_id, dataset_id, version)
);

CREATE INDEX datasets_tenant_idx ON core.datasets (tenant_id, id);

ALTER TABLE core.datasets ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.datasets FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.datasets
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.dataset_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.dataset_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.dataset_versions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.dataset_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.dataset_rows FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.dataset_rows
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT ON core.datasets, core.dataset_versions, core.dataset_rows TO wrongform_app;
GRANT INSERT (id, tenant_id, key, name, columns, row_key_column) ON core.datasets TO wrongform_app;
GRANT UPDATE (name, columns, row_key_column, revision, archived_at, updated_at) ON core.datasets TO wrongform_app;

RESET ROLE;

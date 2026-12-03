SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.dataset_search (
  tenant_id text NOT NULL,
  dataset_id text NOT NULL,
  version int NOT NULL,
  column_key text NOT NULL,
  row_key text NOT NULL,
  search_text text NOT NULL,
  PRIMARY KEY (tenant_id, dataset_id, version, column_key, row_key),
  CONSTRAINT dataset_search_row_fkey FOREIGN KEY (tenant_id, dataset_id, version, row_key)
    REFERENCES core.dataset_rows (tenant_id, dataset_id, version, row_key)
);

INSERT INTO core.dataset_search (tenant_id, dataset_id, version, column_key, row_key, search_text)
SELECT rows.tenant_id, rows.dataset_id, rows.version, cols.value->>'key', rows.row_key,
  lower(left(rows.data->>(cols.value->>'key'), 256))
FROM core.dataset_rows AS rows
JOIN core.datasets AS ds ON ds.tenant_id = rows.tenant_id AND ds.id = rows.dataset_id
CROSS JOIN LATERAL jsonb_array_elements(ds.columns) AS cols(value)
WHERE cols.value->>'type' = 'string' AND jsonb_typeof(rows.data->(cols.value->>'key')) = 'string';

CREATE INDEX dataset_search_prefix_idx
  ON core.dataset_search (tenant_id, dataset_id, version, column_key, search_text text_pattern_ops);

ALTER TABLE core.dataset_search ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.dataset_search FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.dataset_search
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.dataset_search TO wrongform_app;

RESET ROLE;

SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.form_pruned_op_ids (
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  op_id text NOT NULL,
  PRIMARY KEY (tenant_id, form_id, op_id),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
);

ALTER TABLE core.form_pruned_op_ids ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.form_pruned_op_ids FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.form_pruned_op_ids
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT ON core.form_pruned_op_ids TO wrongform_app;

RESET ROLE;

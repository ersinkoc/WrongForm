SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.form_version_media (
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  version_id text NOT NULL,
  file_id text NOT NULL,
  PRIMARY KEY (tenant_id, form_id, version_id, file_id),
  CONSTRAINT form_version_media_version_fkey FOREIGN KEY (tenant_id, form_id, version_id)
    REFERENCES core.form_versions (tenant_id, form_id, id),
  CONSTRAINT form_version_media_file_fkey FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id)
);
CREATE INDEX form_version_media_file_idx ON core.form_version_media (tenant_id, file_id);
ALTER TABLE core.form_version_media ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.form_version_media FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.form_version_media
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.form_version_media TO wrongform_app;

RESET ROLE;

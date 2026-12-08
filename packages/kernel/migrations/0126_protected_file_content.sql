SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.files ADD COLUMN content_key_version int;
ALTER TABLE core.files ADD CONSTRAINT files_content_key_version_check CHECK (content_key_version > 0);
ALTER TABLE core.files ADD CONSTRAINT files_content_key_fkey FOREIGN KEY (tenant_id, content_key_version)
  REFERENCES core.encryption_keys (tenant_id, version);
GRANT UPDATE (content_key_version) ON core.files TO wrongform_app;

RESET ROLE;

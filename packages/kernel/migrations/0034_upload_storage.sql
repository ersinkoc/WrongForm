SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.files (
  id text PRIMARY KEY CHECK (id ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  adapter text NOT NULL CHECK (adapter <> ''),
  storage_key text NOT NULL,
  name text NOT NULL CHECK (name <> ''),
  mime text NOT NULL CHECK (mime <> ''),
  size bigint NOT NULL CHECK (size >= 0),
  sha256 text CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  status text NOT NULL CHECK (status IN ('uploading','quarantined','clean','rejected','deleted')),
  owner_type text NOT NULL CHECK (owner_type IN ('respondent_session','submission','theme','template','document','export','gdpr','ai')),
  owner_id text NOT NULL CHECK (owner_id <> ''),
  respondent_session_id text,
  scan jsonb CHECK (jsonb_typeof(scan) = 'object'),
  meta jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(meta) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, id, respondent_session_id),
  UNIQUE (adapter, storage_key),
  CONSTRAINT files_respondent_session_fkey FOREIGN KEY (tenant_id, respondent_session_id) REFERENCES core.respondent_sessions (tenant_id, id),
  CONSTRAINT files_storage_key_check CHECK (storage_key ~ '^t/[^/]+/[0-9]{4}/(0[1-9]|1[0-2])/fil_[0-9A-HJKMNP-TV-Z]{26}$'
    AND split_part(storage_key, '/', 2) = tenant_id AND split_part(storage_key, '/', 5) = id),
  CONSTRAINT files_respondent_owner_check CHECK (owner_type <> 'respondent_session'
    OR (respondent_session_id IS NOT NULL AND owner_id = respondent_session_id))
);

CREATE TABLE core.uploads (
  id text PRIMARY KEY CHECK (id ~ '^upl_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  file_id text NOT NULL UNIQUE,
  length bigint NOT NULL CHECK (length BETWEEN 0 AND 2147483648),
  offset_bytes bigint NOT NULL DEFAULT 0 CHECK (offset_bytes BETWEEN 0 AND length),
  owner_session_id text,
  owner_user_id text CHECK (owner_user_id ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  metadata jsonb NOT NULL CHECK (jsonb_typeof(metadata) = 'object'),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uploads_file_fkey FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id),
  CONSTRAINT uploads_file_session_fkey FOREIGN KEY (tenant_id, file_id, owner_session_id) REFERENCES core.files (tenant_id, id, respondent_session_id),
  CONSTRAINT uploads_owner_check CHECK ((owner_session_id IS NOT NULL) <> (owner_user_id IS NOT NULL))
);

CREATE INDEX files_owner_idx ON core.files (tenant_id, owner_type, owner_id);
CREATE INDEX uploads_owner_session_idx ON core.uploads (tenant_id, owner_session_id);
CREATE INDEX uploads_expiry_idx ON core.uploads (expires_at, tenant_id, id);

ALTER TABLE core.files ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.files FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.files
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.uploads FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.uploads
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.files, core.uploads TO wrongform_app;
GRANT UPDATE (offset_bytes) ON core.uploads TO wrongform_app;

RESET ROLE;

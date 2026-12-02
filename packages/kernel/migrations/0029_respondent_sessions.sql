SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.form_versions ADD CONSTRAINT form_versions_scope_id_key UNIQUE (tenant_id, form_id, id);
ALTER TABLE core.access_links ADD CONSTRAINT access_links_scope_id_key UNIQUE (tenant_id, form_id, id);
DROP INDEX core.access_links_tenant_form_idx;

CREATE TABLE core.respondent_sessions (
  id text PRIMARY KEY CHECK (id ~ '^rs_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  form_version_id text NOT NULL,
  link_id text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  now_anchor timestamptz NOT NULL,
  initial_values jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(initial_values) = 'object'),
  locked_keys text[] NOT NULL DEFAULT '{}',
  resume_token_hash text UNIQUE CHECK (resume_token_hash ~ '^[0-9a-f]{64}$'),
  verified jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(verified) = 'object'),
  ip_hash text CHECK (ip_hash ~ '^[0-9a-f]{64}$'),
  ua_hash text CHECK (ua_hash ~ '^[0-9a-f]{64}$'),
  locale text NOT NULL,
  expires_at timestamptz NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT respondent_sessions_link_fkey FOREIGN KEY (tenant_id, form_id, link_id)
    REFERENCES core.access_links (tenant_id, form_id, id),
  CONSTRAINT respondent_sessions_version_fkey FOREIGN KEY (tenant_id, form_id, form_version_id)
    REFERENCES core.form_versions (tenant_id, form_id, id),
  CONSTRAINT respondent_sessions_times_check CHECK (last_seen_at >= started_at AND expires_at > started_at)
);

CREATE INDEX respondent_sessions_expiry_idx ON core.respondent_sessions (tenant_id, expires_at);

CREATE TABLE core.respondent_drafts (
  session_id text PRIMARY KEY,
  tenant_id text NOT NULL,
  values jsonb NOT NULL CHECK (jsonb_typeof(values) = 'object'),
  current_page_id text CHECK (current_page_id ~ '^pg_[0-9A-HJKMNP-TV-Z]{1,26}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CONSTRAINT respondent_drafts_session_fkey FOREIGN KEY (tenant_id, session_id)
    REFERENCES core.respondent_sessions (tenant_id, id)
);

ALTER TABLE core.respondent_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.respondent_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.respondent_sessions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.respondent_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.respondent_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.respondent_drafts
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.respondent_sessions, core.respondent_drafts TO wrongform_app;
GRANT UPDATE (token_hash, resume_token_hash, verified, expires_at, last_seen_at) ON core.respondent_sessions TO wrongform_app;
GRANT UPDATE (values, current_page_id, updated_at, expires_at) ON core.respondent_drafts TO wrongform_app;

RESET ROLE;

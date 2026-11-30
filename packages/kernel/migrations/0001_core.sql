-- Run inside the installation transaction before opening application pools.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'wrongform_app') THEN
    CREATE ROLE wrongform_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'wrongform_platform') THEN
    CREATE ROLE wrongform_platform LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT BYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT FROM pg_catalog.pg_roles
    WHERE rolname IN ('wrongform_app', 'wrongform_platform') AND (
      rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolinherit OR NOT rolcanlogin
      OR rolbypassrls <> (rolname = 'wrongform_platform')
    )
  ) OR EXISTS (
    SELECT FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles r ON r.oid = m.member
    WHERE r.rolname IN ('wrongform_app', 'wrongform_platform')
  ) THEN
    RAISE EXCEPTION 'Unsafe attributes or inherited memberships on WrongForm database roles';
  END IF;
END
$$;

CREATE SCHEMA core AUTHORIZATION wrongform_platform;
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA core;
SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.plans (
  id text PRIMARY KEY,
  name text NOT NULL,
  limits jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.tenants (
  id text PRIMARY KEY,
  slug text UNIQUE NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,47}$'),
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'suspended', 'deleted')),
  plan_id text NOT NULL REFERENCES core.plans (id),
  settings jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.users (
  id text PRIMARY KEY,
  email core.citext UNIQUE NOT NULL,
  name text NOT NULL,
  password_hash text,
  locale text NOT NULL DEFAULT 'en',
  is_platform_admin boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE core.roles (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  key text NOT NULL,
  name text NOT NULL,
  permissions text[] NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  UNIQUE (tenant_id, key),
  UNIQUE (tenant_id, id)
);

CREATE TABLE core.memberships (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  user_id text NOT NULL REFERENCES core.users (id),
  role_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('invited', 'active', 'removed')),
  invite_token_hash text,
  invited_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id),
  FOREIGN KEY (tenant_id, role_id) REFERENCES core.roles (tenant_id, id)
);

CREATE TABLE core.workspaces (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  parent_id text,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES core.workspaces (tenant_id, id)
);

CREATE TABLE core.workspace_grants (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workspace_id text NOT NULL,
  principal_type text NOT NULL CHECK (principal_type IN ('user', 'role')),
  principal_id text NOT NULL,
  permissions text[] NOT NULL,
  FOREIGN KEY (tenant_id, workspace_id) REFERENCES core.workspaces (tenant_id, id)
);

CREATE TABLE core.auth_identities (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES core.users (id),
  provider text NOT NULL,
  subject text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  UNIQUE (provider, subject)
);

CREATE TABLE core.sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES core.users (id),
  token_hash text UNIQUE NOT NULL,
  active_tenant_id text,
  mfa_verified_at timestamptz,
  ip inet,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE core.api_keys (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  name text NOT NULL,
  prefix text NOT NULL,
  token_hash text UNIQUE NOT NULL,
  scopes text[] NOT NULL,
  created_by text NOT NULL,
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.plugin_installations (
  plugin_id text PRIMARY KEY,
  version text NOT NULL,
  trust text NOT NULL CHECK (trust IN ('core', 'platform')),
  manifest jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('installed', 'failed', 'disabled')),
  error text,
  installed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE core.tenant_plugins (
  tenant_id text NOT NULL,
  plugin_id text NOT NULL REFERENCES core.plugin_installations (plugin_id),
  enabled boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, plugin_id)
);

CREATE TABLE core.secrets (
  id text PRIMARY KEY,
  tenant_id text,
  owner text NOT NULL,
  name text NOT NULL,
  ciphertext bytea NOT NULL,
  key_version int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (tenant_id, owner, name)
);

CREATE TABLE core.schema_migrations (
  owner text NOT NULL,
  name text NOT NULL,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner, name)
);

CREATE TABLE core.rate_limit_buckets (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count int NOT NULL,
  PRIMARY KEY (key, window_start)
);

CREATE TABLE core.audit_seq (
  tenant_key text PRIMARY KEY,
  last_seq bigint NOT NULL
);

CREATE TABLE core.outbox (
  id text PRIMARY KEY,
  tenant_id text,
  type text NOT NULL,
  version int NOT NULL,
  payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz
);

CREATE TABLE core.event_consumptions (
  consumer text NOT NULL,
  event_id text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (consumer, event_id)
);

CREATE TABLE core.audit_log (
  id text PRIMARY KEY,
  tenant_id text,
  seq bigint NOT NULL,
  occurred_at timestamptz NOT NULL,
  actor jsonb NOT NULL,
  action text NOT NULL,
  subject_type text NOT NULL,
  subject_id text,
  data jsonb NOT NULL DEFAULT '{}',
  ip inet,
  prev_hash text,
  hash text,
  UNIQUE NULLS NOT DISTINCT (tenant_id, seq)
);

CREATE INDEX outbox_pending_occurred_idx ON core.outbox (occurred_at) WHERE dispatched_at IS NULL;
CREATE INDEX audit_log_tenant_occurred_idx ON core.audit_log (tenant_id, occurred_at DESC);
CREATE INDEX audit_log_tenant_subject_idx ON core.audit_log (tenant_id, subject_type, subject_id);

DO $$
DECLARE
  scoped_table text;
BEGIN
  FOREACH scoped_table IN ARRAY ARRAY[
    'roles', 'memberships', 'workspaces', 'workspace_grants', 'api_keys',
    'tenant_plugins', 'secrets', 'outbox', 'audit_log'
  ] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', scoped_table);
    EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY', scoped_table);
    EXECUTE format($policy$
      CREATE POLICY tenant_isolation ON core.%I
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    $policy$, scoped_table);
  END LOOP;
END
$$;

ALTER TABLE core.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.tenants
  USING (id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.audit_seq ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.audit_seq FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.audit_seq
  USING (tenant_key = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_key = NULLIF(current_setting('app.tenant_id', true), ''));

CREATE FUNCTION core.reject_audit_change() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'Audit log is append-only' USING ERRCODE = '55000';
END
$$;

CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON core.audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION core.reject_audit_change();

GRANT USAGE ON SCHEMA core TO wrongform_app;
GRANT SELECT ON core.plans TO wrongform_app;
GRANT SELECT, UPDATE ON core.tenants TO wrongform_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON core.roles, core.memberships, core.workspaces,
  core.workspace_grants, core.api_keys, core.tenant_plugins, core.secrets TO wrongform_app;
GRANT SELECT, INSERT, UPDATE ON core.audit_seq TO wrongform_app;
GRANT SELECT, INSERT ON core.outbox, core.audit_log TO wrongform_app;

RESET ROLE;

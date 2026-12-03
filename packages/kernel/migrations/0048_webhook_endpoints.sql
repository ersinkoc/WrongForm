SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.webhooks (
  id text PRIMARY KEY CHECK (id ~ '^whk_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants(id),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  url text NOT NULL CHECK (url LIKE 'https://%' AND char_length(url) <= 2048),
  events text[] NOT NULL CHECK (cardinality(events) BETWEEN 1 AND 16),
  form_ids text[] CHECK (form_ids IS NULL OR cardinality(form_ids) BETWEEN 1 AND 100),
  status text NOT NULL DEFAULT 'paused' CHECK (status IN ('active', 'paused', 'disabled', 'archived')),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE INDEX webhooks_visible_idx ON core.webhooks (tenant_id, id) WHERE status <> 'archived';
CREATE INDEX webhooks_archived_idx ON core.webhooks (tenant_id, id) WHERE status = 'archived';

ALTER TABLE core.webhooks ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.webhooks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.webhooks
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.webhooks TO wrongform_app;
GRANT UPDATE (name, url, events, form_ids, status, revision, updated_at) ON core.webhooks TO wrongform_app;

RESET ROLE;

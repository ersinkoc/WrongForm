SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.themes ADD COLUMN revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991);
ALTER TABLE core.themes ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE core.themes ADD COLUMN archived_at timestamptz;

UPDATE core.themes SET updated_at = created_at;

CREATE INDEX themes_visible_idx ON core.themes (tenant_id, id) WHERE archived_at IS NULL;
CREATE INDEX themes_archived_idx ON core.themes (tenant_id, id) WHERE archived_at IS NOT NULL;

GRANT INSERT (id, tenant_id, name, tokens, custom_css) ON core.themes TO wrongform_app;
GRANT UPDATE (name, tokens, custom_css, revision, updated_at, archived_at) ON core.themes TO wrongform_app;

RESET ROLE;

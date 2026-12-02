SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.access_links (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('public', 'single_use', 'personal', 'expiring')),
  slug text CHECK (length(slug) <= 80 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  token_hash text UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  prefill jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(prefill) = 'object'),
  locked_keys text[] NOT NULL DEFAULT '{}',
  recipient jsonb CHECK (jsonb_typeof(recipient) = 'object'),
  max_submissions int CHECK (max_submissions > 0),
  used_count int NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  opens_at timestamptz,
  closes_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'revoked')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, slug),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id),
  CONSTRAINT access_links_address_check CHECK ((kind = 'public' AND slug IS NOT NULL AND token_hash IS NULL)
    OR (kind <> 'public' AND slug IS NULL AND token_hash IS NOT NULL)),
  CONSTRAINT access_links_single_use_check CHECK (kind <> 'single_use' OR max_submissions IS NOT DISTINCT FROM 1),
  CONSTRAINT access_links_expiring_check CHECK (kind <> 'expiring' OR closes_at IS NOT NULL),
  CONSTRAINT access_links_personal_check CHECK ((kind = 'personal') = (recipient IS NOT NULL)),
  CONSTRAINT access_links_window_check CHECK (opens_at IS NULL OR closes_at IS NULL OR opens_at < closes_at),
  CONSTRAINT access_links_usage_check CHECK (max_submissions IS NULL OR used_count <= max_submissions)
);

CREATE UNIQUE INDEX access_links_one_public_per_form_idx ON core.access_links (tenant_id, form_id) WHERE kind = 'public';
CREATE INDEX access_links_tenant_form_idx ON core.access_links (tenant_id, form_id, id);

ALTER TABLE core.access_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.access_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.access_links
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.access_links TO wrongform_app;
GRANT UPDATE (slug, prefill, locked_keys, recipient, max_submissions, used_count, opens_at, closes_at, status, updated_at)
  ON core.access_links TO wrongform_app;

INSERT INTO core.access_links (id, tenant_id, form_id, kind, slug, created_by, created_at, updated_at)
SELECT 'lnk_public_' || id, tenant_id, id, 'public', slug, created_by, created_at, updated_at
FROM core.forms;

CREATE FUNCTION core.sync_default_form_link() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, core
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO core.access_links (id, tenant_id, form_id, kind, slug, created_by, created_at, updated_at)
    VALUES ('lnk_public_' || NEW.id, NEW.tenant_id, NEW.id, 'public', NEW.slug, NEW.created_by, NEW.created_at, NEW.updated_at);
  ELSIF NEW.slug IS DISTINCT FROM OLD.slug THEN
    UPDATE core.access_links SET slug = NEW.slug, updated_at = clock_timestamp()
    WHERE tenant_id = NEW.tenant_id AND form_id = NEW.id AND kind = 'public';
  END IF;
  RETURN NEW;
END
$function$;

REVOKE ALL ON FUNCTION core.sync_default_form_link() FROM PUBLIC;
CREATE TRIGGER sync_default_form_link
  AFTER INSERT OR UPDATE OF slug ON core.forms
  FOR EACH ROW EXECUTE FUNCTION core.sync_default_form_link();

RESET ROLE;

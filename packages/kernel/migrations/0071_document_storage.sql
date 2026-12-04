SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.document_templates (
  id text PRIMARY KEY CHECK (id ~ '^dt_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  form_id text,
  name text NOT NULL CHECK (btrim(name) <> ''),
  kind text NOT NULL CHECK (kind IN ('auto', 'designed', 'overlay')),
  current_version int NOT NULL CHECK (current_version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT document_templates_form_fkey FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id)
);
CREATE INDEX document_templates_form_idx ON core.document_templates (tenant_id, form_id, id);

CREATE TABLE core.document_template_versions (
  tenant_id text NOT NULL,
  template_id text NOT NULL,
  version int NOT NULL CHECK (version > 0),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  base_file_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, template_id, version),
  CONSTRAINT document_template_versions_template_fkey FOREIGN KEY (tenant_id, template_id)
    REFERENCES core.document_templates (tenant_id, id),
  CONSTRAINT document_template_versions_base_file_fkey FOREIGN KEY (tenant_id, base_file_id)
    REFERENCES core.files (tenant_id, id)
);
CREATE INDEX document_template_versions_base_file_idx ON core.document_template_versions (tenant_id, base_file_id)
  WHERE base_file_id IS NOT NULL;

ALTER TABLE core.document_templates ADD CONSTRAINT document_templates_current_version_fkey
  FOREIGN KEY (tenant_id, id, current_version) REFERENCES core.document_template_versions (tenant_id, template_id, version)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE core.documents (
  id text PRIMARY KEY CHECK (id ~ '^doc_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  submission_id text NOT NULL,
  template_id text NOT NULL,
  template_version int NOT NULL,
  file_id text NOT NULL,
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  verify_code text UNIQUE NOT NULL CHECK (verify_code ~ '^[0-9A-HJKMNP-TV-Z]{10}$'),
  pdfa boolean NOT NULL DEFAULT false,
  signed jsonb CHECK (jsonb_typeof(signed) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz CHECK (revoked_at >= created_at),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, file_id),
  CONSTRAINT documents_submission_fkey FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id),
  CONSTRAINT documents_template_version_fkey FOREIGN KEY (tenant_id, template_id, template_version)
    REFERENCES core.document_template_versions (tenant_id, template_id, version),
  CONSTRAINT documents_file_fkey FOREIGN KEY (tenant_id, file_id) REFERENCES core.files (tenant_id, id)
);
CREATE INDEX documents_submission_idx ON core.documents (tenant_id, submission_id, id);
CREATE INDEX documents_template_version_idx ON core.documents (tenant_id, template_id, template_version);

CREATE FUNCTION core.check_document_sources() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  -- Response retention locks the same row before marking a response deleted.
  PERFORM s.id FROM core.submissions s
  JOIN core.document_templates t ON t.tenant_id = s.tenant_id AND t.id = NEW.template_id
    AND (t.form_id IS NULL OR t.form_id = s.form_id)
  WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.submission_id AND s.deleted_at IS NULL
  FOR SHARE OF s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document requires an active response and a matching template'
      USING ERRCODE = '23503';
  END IF;

  PERFORM f.id FROM core.files f
  WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.file_id AND f.owner_type = 'document' AND f.owner_id = NEW.id
    AND f.mime = 'application/pdf' AND f.status = 'clean' AND f.sha256 = NEW.sha256
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document requires its own clean PDF with the matching hash'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION core.check_document_sources() FROM PUBLIC;
CREATE TRIGGER documents_check_sources BEFORE INSERT ON core.documents
  FOR EACH ROW EXECUTE FUNCTION core.check_document_sources();

ALTER TABLE core.document_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.document_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.document_templates
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.document_template_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.document_template_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.document_template_versions
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

ALTER TABLE core.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.documents FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.documents
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.document_templates, core.document_template_versions, core.documents TO wrongform_app;
GRANT UPDATE (name, current_version) ON core.document_templates TO wrongform_app;
GRANT UPDATE (revoked_at) ON core.documents TO wrongform_app;

RESET ROLE;

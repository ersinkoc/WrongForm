SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.document_verification_locations (
  verify_code text PRIMARY KEY CHECK (verify_code ~ '^[0-9A-HJKMNP-TV-Z]{10}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  document_id text NOT NULL CHECK (document_id ~ '^doc_[0-9A-HJKMNP-TV-Z]{26}$'),
  UNIQUE (tenant_id, document_id)
);
ALTER TABLE core.document_verification_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.document_verification_locations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.document_verification_locations
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.document_verification_locations TO wrongform_app;

CREATE FUNCTION core.register_document_verification_location()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, core
AS $$
BEGIN
  INSERT INTO core.document_verification_locations (verify_code, tenant_id, document_id)
    VALUES (NEW.verify_code, NEW.tenant_id, NEW.id) ON CONFLICT DO NOTHING;
  IF NOT EXISTS (
    SELECT 1 FROM core.document_verification_locations
      WHERE verify_code = NEW.verify_code AND tenant_id = NEW.tenant_id AND document_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'Document verification location is already assigned' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER register_document_verification_location
AFTER INSERT OR UPDATE OF verify_code ON core.documents
FOR EACH ROW EXECUTE FUNCTION core.register_document_verification_location();

INSERT INTO core.document_verification_locations (verify_code, tenant_id, document_id)
  SELECT verify_code, tenant_id, id FROM core.documents;

RESET ROLE;

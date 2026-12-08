SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.legal_holds (
  id text PRIMARY KEY CHECK (id ~ '^lhd_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL REFERENCES core.tenants (id),
  subject_type text NOT NULL CHECK (subject_type IN ('form','submission')),
  subject_id text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) > 0 AND octet_length(reason) <= 4096),
  created_by text NOT NULL CHECK (created_by ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  released_at timestamptz,
  released_by text CHECK (released_by ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  CONSTRAINT legal_holds_release_check CHECK ((released_at IS NULL) = (released_by IS NULL) AND released_at >= created_at)
);

CREATE UNIQUE INDEX legal_holds_active_subject_unique ON core.legal_holds (tenant_id, subject_type, subject_id)
  WHERE released_at IS NULL;

ALTER TABLE core.legal_holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.legal_holds FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.legal_holds
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

CREATE FUNCTION core.check_legal_hold_subject() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.subject_type = 'form' THEN
    PERFORM 1 FROM core.forms WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id FOR KEY SHARE;
  ELSIF NEW.subject_type = 'submission' THEN
    PERFORM 1 FROM core.submissions WHERE tenant_id = NEW.tenant_id AND id = NEW.subject_id FOR KEY SHARE;
  ELSE
    RETURN NEW;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Legal hold subject does not exist in this organization' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION core.check_legal_hold_release() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL THEN
    RAISE EXCEPTION 'Legal hold release must be recorded once' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER legal_holds_check_subject BEFORE INSERT ON core.legal_holds
  FOR EACH ROW EXECUTE FUNCTION core.check_legal_hold_subject();
CREATE TRIGGER legal_holds_check_release BEFORE UPDATE ON core.legal_holds
  FOR EACH ROW EXECUTE FUNCTION core.check_legal_hold_release();

GRANT SELECT ON core.legal_holds TO wrongform_app;
GRANT INSERT (id, tenant_id, subject_type, subject_id, reason, created_by) ON core.legal_holds TO wrongform_app;
GRANT UPDATE (released_at, released_by) ON core.legal_holds TO wrongform_app;

RESET ROLE;

SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submissions ADD COLUMN protected_email_hashes text[] NOT NULL DEFAULT '{}';
ALTER TABLE core.submissions ADD CONSTRAINT submissions_protected_email_hashes_check CHECK (
  array_position(protected_email_hashes, NULL) IS NULL
  AND array_to_string(protected_email_hashes, ',') ~ '^([0-9a-f]{64}(,[0-9a-f]{64})*)?$'
  AND (anonymized_at IS NULL OR cardinality(protected_email_hashes) = 0)
);

CREATE INDEX submissions_protected_email_hashes_idx ON core.submissions USING GIN (protected_email_hashes)
  WHERE anonymized_at IS NULL;

CREATE FUNCTION core.clear_anonymized_protected_email_hashes() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.anonymized_at IS NOT NULL THEN NEW.protected_email_hashes := '{}'; END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER submissions_clear_anonymized_protected_email_hashes BEFORE UPDATE OF anonymized_at ON core.submissions
  FOR EACH ROW EXECUTE FUNCTION core.clear_anonymized_protected_email_hashes();
GRANT UPDATE (protected_email_hashes) ON core.submissions TO wrongform_app;

RESET ROLE;

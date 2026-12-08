SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submissions ADD COLUMN receipt_recipient bytea;
ALTER TABLE core.submissions ADD COLUMN receipt_recipient_key_version int;
ALTER TABLE core.submissions ADD CONSTRAINT submissions_receipt_recipient_check CHECK (
  (receipt_recipient IS NULL) = (receipt_recipient_key_version IS NULL)
  AND (receipt_recipient_key_version IS NULL OR receipt_recipient_key_version > 0)
  AND (anonymized_at IS NULL OR receipt_recipient IS NULL)
);

CREATE FUNCTION core.clear_anonymized_receipt_recipient() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.anonymized_at IS NOT NULL THEN
    NEW.receipt_recipient := NULL;
    NEW.receipt_recipient_key_version := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER submissions_clear_anonymized_receipt_recipient BEFORE UPDATE OF anonymized_at ON core.submissions
  FOR EACH ROW EXECUTE FUNCTION core.clear_anonymized_receipt_recipient();

RESET ROLE;

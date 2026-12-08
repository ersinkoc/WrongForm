SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.reject_file_key_truncate() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'Cannot truncate the canonical file key store' USING ERRCODE = '0A000';
END;
$$;
REVOKE ALL ON FUNCTION core.reject_file_key_truncate() FROM PUBLIC;

CREATE TRIGGER file_key_reference_restrict_truncate
BEFORE TRUNCATE ON core.encryption_keys
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_file_key_truncate();

RESET ROLE;

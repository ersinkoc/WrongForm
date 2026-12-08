SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.seal_legacy_submission(
  p_tenant text, p_id text, p_values jsonb, p_target int, p_envelope bytea, p_hashes text[],
  p_contact bytea, p_contact_key int
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $seal$
DECLARE
  previous_mode text := current_setting('app.response_key_rewrite', true);
  changed boolean;
BEGIN
  IF p_tenant IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '')
    OR p_values IS NULL OR p_target IS NULL OR p_envelope IS NULL
    OR (p_contact IS NULL) <> (p_contact_key IS NULL)
  THEN RETURN FALSE; END IF;
  PERFORM set_config('app.response_key_rewrite', 'enabled', true);
  UPDATE core.submissions s SET
    "values" = p_values, encrypted_values = p_envelope, key_version = p_target, protected_email_hashes = p_hashes,
    respondent_email = CASE WHEN p_contact IS NOT NULL AND s.verified_email_hash IS NULL THEN NULL ELSE s.respondent_email END,
    receipt_recipient = COALESCE(s.receipt_recipient, p_contact),
    receipt_recipient_key_version = COALESCE(s.receipt_recipient_key_version, p_contact_key)
  WHERE s.tenant_id = p_tenant AND s.id = p_id AND s.key_version IS NULL AND s.encrypted_values IS NULL
    AND s.anonymized_at IS NULL
    AND EXISTS (SELECT 1 FROM core.encryption_keys k WHERE k.tenant_id = p_tenant AND k.version = p_target AND k.retired_at IS NULL);
  changed := FOUND;
  PERFORM set_config('app.response_key_rewrite', COALESCE(previous_mode, ''), true);
  RETURN changed;
END;
$seal$;

REVOKE ALL ON FUNCTION core.seal_legacy_submission(text, text, jsonb, int, bytea, text[], bytea, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.seal_legacy_submission(text, text, jsonb, int, bytea, text[], bytea, int) TO wrongform_app;

RESET ROLE;

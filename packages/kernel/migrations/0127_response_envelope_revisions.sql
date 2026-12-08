SET LOCAL ROLE wrongform_platform;

DROP TRIGGER submissions_revision ON core.submissions;
ALTER FUNCTION core.bump_submission_content_revision() RENAME TO bump_submission_revisions;

CREATE OR REPLACE FUNCTION core.bump_submission_revisions() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $revisions$
BEGIN
  NEW.content_revision := OLD.content_revision;
  IF current_user = 'wrongform_platform' AND current_setting('app.response_key_rewrite', true) = 'enabled' THEN
    NEW.revision := OLD.revision;
    RETURN NEW;
  END IF;

  NEW.revision := OLD.revision + 1;
  IF NEW."values" IS DISTINCT FROM OLD."values"
    OR NEW.encrypted_values IS DISTINCT FROM OLD.encrypted_values
    OR NEW.form_version_id IS DISTINCT FROM OLD.form_version_id
  THEN
    NEW.content_revision := OLD.content_revision + 1;
  END IF;
  RETURN NEW;
END;
$revisions$;

CREATE FUNCTION core.rewrite_submission_envelope(p_tenant text, p_id text, p_previous int, p_target int, p_envelope bytea)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $rewrite$
DECLARE
  previous_mode text := current_setting('app.response_key_rewrite', true);
  changed boolean;
BEGIN
  IF p_tenant IS DISTINCT FROM NULLIF(current_setting('app.tenant_id', true), '') THEN RETURN FALSE; END IF;
  PERFORM set_config('app.response_key_rewrite', 'enabled', true);
  UPDATE core.submissions s SET encrypted_values = p_envelope, key_version = p_target
  WHERE s.tenant_id = p_tenant AND s.id = p_id AND s.key_version = p_previous AND p_previous < p_target
    AND EXISTS (SELECT 1 FROM core.encryption_keys k WHERE k.tenant_id = p_tenant AND k.version = p_target AND k.retired_at IS NULL);
  changed := FOUND;
  PERFORM set_config('app.response_key_rewrite', COALESCE(previous_mode, ''), true);
  RETURN changed;
END;
$rewrite$;

REVOKE ALL ON FUNCTION core.rewrite_submission_envelope(text, text, int, int, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.rewrite_submission_envelope(text, text, int, int, bytea) TO wrongform_app;

RESET ROLE;

SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.respondent_sessions
  ADD COLUMN resume_locator_hash text,
  ADD COLUMN resume_expires_at timestamptz,
  ADD COLUMN resume_recipient_ciphertext bytea,
  ADD COLUMN resume_key_version int;

ALTER TABLE core.respondent_sessions ADD CONSTRAINT respondent_sessions_resume_recovery_check CHECK (
  (resume_locator_hash IS NULL AND resume_recipient_ciphertext IS NULL AND resume_key_version IS NULL AND resume_expires_at IS NULL)
  OR (resume_locator_hash IS NOT NULL AND resume_locator_hash ~ '^[0-9a-f]{64}$'
    AND resume_recipient_ciphertext IS NOT NULL AND resume_key_version IS NOT NULL AND resume_key_version > 0
    AND ((resume_token_hash IS NULL AND resume_expires_at IS NULL) OR (resume_token_hash IS NOT NULL AND resume_expires_at IS NOT NULL)))
);

GRANT UPDATE (resume_locator_hash, resume_expires_at, resume_recipient_ciphertext, resume_key_version)
  ON core.respondent_sessions TO wrongform_app;

-- Existing privacy and retention operations close sessions even when they keep the row.
CREATE FUNCTION core.clear_closed_respondent_resume() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.resume_locator_hash IS NOT NULL AND NEW.expires_at <= GREATEST(clock_timestamp(), NEW.started_at + interval '1 microsecond') THEN
    NEW.resume_token_hash := NULL;
    NEW.resume_locator_hash := NULL;
    NEW.resume_expires_at := NULL;
    NEW.resume_recipient_ciphertext := NULL;
    NEW.resume_key_version := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER closed_respondent_resume BEFORE UPDATE OF expires_at ON core.respondent_sessions
  FOR EACH ROW EXECUTE FUNCTION core.clear_closed_respondent_resume();
REVOKE ALL ON FUNCTION core.clear_closed_respondent_resume() FROM PUBLIC;

RESET ROLE;

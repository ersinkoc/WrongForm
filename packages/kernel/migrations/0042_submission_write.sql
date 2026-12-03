SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.submissions ADD COLUMN verified_email_hash text CHECK (verified_email_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE core.submissions ADD COLUMN verified_phone_hash text CHECK (verified_phone_hash ~ '^[0-9a-f]{64}$');

CREATE INDEX submissions_session_limit_idx ON core.submissions (tenant_id, form_id, session_id) WHERE session_id IS NOT NULL;
CREATE INDEX submissions_verified_email_limit_idx ON core.submissions (tenant_id, form_id, verified_email_hash) WHERE verified_email_hash IS NOT NULL;
CREATE INDEX submissions_verified_phone_limit_idx ON core.submissions (tenant_id, form_id, verified_phone_hash) WHERE verified_phone_hash IS NOT NULL;

CREATE FUNCTION core.attach_submitted_files(tenant text, submission text, session text, file_ids text[])
RETURNS TABLE (file_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $attach$
  UPDATE core.files AS f
  SET owner_type = 'submission', owner_id = s.id, expires_at = NULL
  FROM core.submissions AS s
  WHERE s.tenant_id = tenant AND s.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')
    AND s.id = submission AND s.session_id = session AND s.xmin = pg_current_xact_id()::xid
    AND f.tenant_id = s.tenant_id AND f.owner_type = 'respondent_session' AND f.owner_id = session
    AND f.respondent_session_id = session AND f.status IN ('clean', 'quarantined')
    AND f.id = ANY(file_ids)
  RETURNING f.id
$attach$;

REVOKE ALL ON FUNCTION core.attach_submitted_files(text, text, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.attach_submitted_files(text, text, text, text[]) TO wrongform_app;

RESET ROLE;

SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.remove_submitted_respondent_draft()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $remove$
BEGIN
  DELETE FROM core.respondent_drafts AS draft
  USING core.submissions AS submission, core.respondent_sessions AS respondent
  WHERE draft.tenant_id = NEW.tenant_id
    AND draft.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')
    AND submission.tenant_id = draft.tenant_id
    AND submission.id = (NEW.payload->'subject'->>'id')
    AND submission.session_id = draft.session_id
    AND submission.xmin = pg_current_xact_id()::xid
    AND respondent.tenant_id = submission.tenant_id
    AND respondent.id = submission.session_id
    AND respondent.form_id = submission.form_id
    AND respondent.form_version_id = submission.form_version_id
    AND respondent.link_id = submission.link_id
    AND NEW.payload->'subject'->>'type' = 'submission'
    AND NEW.payload->'actor'->>'type' = 'respondent'
    AND NEW.payload->'actor'->>'id' = respondent.id;
  RETURN NEW;
END
$remove$;

REVOKE ALL ON FUNCTION core.remove_submitted_respondent_draft() FROM PUBLIC;

CREATE TRIGGER outbox_remove_completed_respondent_draft
AFTER INSERT ON core.outbox
FOR EACH ROW WHEN (NEW.type = 'submission.created' AND NEW.tenant_id IS NOT NULL)
EXECUTE FUNCTION core.remove_submitted_respondent_draft();

RESET ROLE;

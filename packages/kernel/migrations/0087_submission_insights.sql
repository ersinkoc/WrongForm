SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submission_insights (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  submission_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('extract', 'summary', 'classification')),
  data jsonb NOT NULL,
  model text NOT NULL,
  job_id text NOT NULL,
  applied_at timestamptz,
  applied_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX submission_insights_response_idx ON core.submission_insights (tenant_id, submission_id);
ALTER TABLE core.submission_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.submission_insights FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.submission_insights
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));
GRANT SELECT, INSERT ON core.submission_insights TO wrongform_app;

CREATE FUNCTION core.require_insight_response()
RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $response$
BEGIN
  -- The foreign key's key-share lock alone would allow an anonymization update.
  PERFORM id FROM core.submissions
  WHERE tenant_id = NEW.tenant_id AND id = NEW.submission_id AND anonymized_at IS NULL
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The response is unavailable for analysis' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$response$;
REVOKE ALL ON FUNCTION core.require_insight_response() FROM PUBLIC;
CREATE TRIGGER submission_insights_require_response
  BEFORE INSERT OR UPDATE OF tenant_id, submission_id ON core.submission_insights
  FOR EACH ROW EXECUTE FUNCTION core.require_insight_response();

CREATE FUNCTION core.erase_anonymized_response_insights()
RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog
AS $erase$
BEGIN
  DELETE FROM core.submission_insights
  WHERE tenant_id = NEW.tenant_id AND submission_id = NEW.id;
  RETURN NEW;
END
$erase$;
REVOKE ALL ON FUNCTION core.erase_anonymized_response_insights() FROM PUBLIC;
CREATE TRIGGER submissions_erase_anonymized_insights
  AFTER UPDATE OF anonymized_at ON core.submissions
  FOR EACH ROW WHEN (OLD.anonymized_at IS NULL AND NEW.anonymized_at IS NOT NULL)
  EXECUTE FUNCTION core.erase_anonymized_response_insights();

RESET ROLE;

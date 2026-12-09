SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.submission_monthly_usage (
  tenant_id text NOT NULL,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  accepted_count bigint NOT NULL CHECK (accepted_count BETWEEN 1 AND 9007199254740991),
  PRIMARY KEY (tenant_id, period)
);

ALTER TABLE core.submission_monthly_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.submission_monthly_usage FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.submission_monthly_usage
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

REVOKE ALL ON core.submission_monthly_usage FROM PUBLIC, wrongform_app;
GRANT SELECT ON core.submission_monthly_usage TO wrongform_app;

CREATE FUNCTION core.count_monthly_submission() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO core.submission_monthly_usage AS usage (tenant_id, period, accepted_count)
  VALUES (NEW.tenant_id, to_char(NEW.created_at AT TIME ZONE 'UTC', 'YYYY-MM'), 1)
  ON CONFLICT (tenant_id, period) DO UPDATE SET accepted_count = usage.accepted_count + 1;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION core.count_monthly_submission() FROM PUBLIC, wrongform_app;

CREATE TRIGGER submission_monthly_usage_insert AFTER INSERT ON core.submissions
FOR EACH ROW WHEN (NEW.tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
EXECUTE FUNCTION core.count_monthly_submission();

WITH month AS (
  SELECT date_trunc('month', statement_timestamp() AT TIME ZONE 'UTC') AS utc
)
INSERT INTO core.submission_monthly_usage (tenant_id, period, accepted_count)
SELECT response.tenant_id, to_char(month.utc, 'YYYY-MM'), count(*)
FROM core.submissions response CROSS JOIN month
WHERE response.created_at >= month.utc AT TIME ZONE 'UTC'
  AND response.created_at < (month.utc + INTERVAL '1 month') AT TIME ZONE 'UTC'
GROUP BY response.tenant_id, month.utc;

ALTER FUNCTION core.cutover_submissions() RENAME TO cutover_submissions_without_monthly_usage;

CREATE FUNCTION core.cutover_submissions() RETURNS boolean
LANGUAGE plpgsql SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT core.cutover_submissions_without_monthly_usage() THEN
    RETURN false;
  END IF;
  DROP TRIGGER submission_monthly_usage_insert ON core.submissions_previous;
  CREATE TRIGGER submission_monthly_usage_insert AFTER INSERT ON core.submissions
  FOR EACH ROW WHEN (NEW.tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  EXECUTE FUNCTION core.count_monthly_submission();
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION core.cutover_submissions() FROM PUBLIC, wrongform_app;

RESET ROLE;

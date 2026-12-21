CREATE INDEX events_session_activity_idx
  ON plugin_analytics.events (tenant_id, form_id, form_version_id, session_id, occurred_at DESC);

CREATE FUNCTION plugin_analytics.purge_expired_events(
  organization text, cutoff date, batch_limit integer, after_day date DEFAULT NULL
) RETURNS TABLE (day date, deleted integer)
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $purge$
DECLARE
  target_day date;
  protection_floor date;
  removed integer;
BEGIN
  IF organization IS DISTINCT FROM NULLIF(pg_catalog.current_setting('app.tenant_id', true), '') THEN
    RETURN;
  END IF;
  -- Sessions a pending day's rollup can still probe into, and sessions still active inside the
  -- retention window, keep their whole history; both needs start at the earliest of the two floors.
  SELECT pg_catalog.min(later.day) INTO protection_floor FROM plugin_analytics.rollup_days AS later
  WHERE later.tenant_id = organization AND later.pending;
  protection_floor := least(cutoff, COALESCE(protection_floor, 'infinity'::date));
  SELECT rollup.day INTO target_day FROM plugin_analytics.rollup_days AS rollup
  WHERE rollup.tenant_id = organization AND NOT rollup.pending AND rollup.day < cutoff
    AND rollup.day < (pg_catalog.now() AT TIME ZONE 'UTC')::date
    AND (after_day IS NULL OR rollup.day > after_day)
    AND EXISTS (
      SELECT 1 FROM plugin_analytics.events AS candidate
      WHERE candidate.tenant_id = organization
        AND candidate.occurred_at >= rollup.day::timestamp AT TIME ZONE 'UTC'
        AND candidate.occurred_at < (rollup.day + 1)::timestamp AT TIME ZONE 'UTC'
        AND NOT EXISTS (
          SELECT 1 FROM plugin_analytics.events AS recent
          WHERE recent.tenant_id = candidate.tenant_id
            AND recent.form_id = candidate.form_id
            AND recent.form_version_id = candidate.form_version_id
            AND recent.session_id = candidate.session_id
            AND recent.occurred_at >= protection_floor::timestamp AT TIME ZONE 'UTC'))
  ORDER BY rollup.day
  LIMIT 1
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  WITH candidates AS MATERIALIZED (
    SELECT victim.tenant_id, victim.form_id, victim.form_version_id, victim.session_id, victim.occurred_at, victim.id
    FROM plugin_analytics.events AS victim
    WHERE victim.tenant_id = organization
      AND victim.occurred_at >= target_day::timestamp AT TIME ZONE 'UTC'
      AND victim.occurred_at < (target_day + 1)::timestamp AT TIME ZONE 'UTC'
      AND NOT EXISTS (
        SELECT 1 FROM plugin_analytics.events AS recent
        WHERE recent.tenant_id = victim.tenant_id
          AND recent.form_id = victim.form_id
          AND recent.form_version_id = victim.form_version_id
          AND recent.session_id = victim.session_id
          AND recent.occurred_at >= protection_floor::timestamp AT TIME ZONE 'UTC')
    ORDER BY victim.occurred_at, victim.id
    LIMIT batch_limit
  )
  DELETE FROM plugin_analytics.events AS event
  USING candidates AS candidate
  WHERE event.tenant_id = candidate.tenant_id
    AND event.form_id = candidate.form_id
    AND event.form_version_id = candidate.form_version_id
    AND event.session_id = candidate.session_id
    AND event.occurred_at = candidate.occurred_at
    AND event.id = candidate.id;
  GET DIAGNOSTICS removed = ROW_COUNT;
  day := target_day;
  deleted := removed;
  RETURN NEXT;
END
$purge$;

REVOKE ALL ON FUNCTION plugin_analytics.purge_expired_events(text, date, integer, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plugin_analytics.purge_expired_events(text, date, integer, date) TO wrongform_app;
GRANT DELETE ON plugin_analytics.events TO wrongform_app;

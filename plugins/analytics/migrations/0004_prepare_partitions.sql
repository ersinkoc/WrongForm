CREATE FUNCTION plugin_analytics.prepare_event_partitions()
RETURNS TABLE (created integer, skipped integer)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC'
SET lock_timeout = '500ms'
AS $partitions$
DECLARE
  first_month date := date_trunc('month', statement_timestamp())::date;
  range_start timestamptz;
  range_end timestamptz;
  child text;
BEGIN
  created := 0;
  skipped := 0;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('wrongform:partition:plugin_analytics.events', 0)) THEN
    RETURN NEXT;
    RETURN;
  END IF;

  FOR offset_month IN 1..3 LOOP
    range_start := first_month + make_interval(months => offset_month);
    range_end := range_start + interval '1 month';
    IF EXISTS (
      SELECT 1 FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
      WHERE i.inhparent = 'plugin_analytics.events'::regclass
        AND pg_get_expr(c.relpartbound, c.oid) = format('FOR VALUES FROM (%L) TO (%L)', range_start, range_end)
    ) THEN
      CONTINUE;
    END IF;

    child := 'events_' || to_char(range_start, 'YYYYMM');
    BEGIN
      EXECUTE format('CREATE TABLE plugin_analytics.%I (LIKE plugin_analytics.events
        INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
        CHECK (occurred_at >= %L::timestamptz AND occurred_at < %L::timestamptz))', child, range_start, range_end);
      EXECUTE format('REVOKE ALL ON TABLE plugin_analytics.%I FROM PUBLIC, wrongform_app', child);
      EXECUTE format('ALTER TABLE plugin_analytics.%I ENABLE ROW LEVEL SECURITY', child);
      EXECUTE format('ALTER TABLE plugin_analytics.%I FORCE ROW LEVEL SECURITY', child);
      EXECUTE format('CREATE POLICY tenant_isolation ON plugin_analytics.%I
        USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))
        WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))', child);
      EXECUTE format('ALTER TABLE plugin_analytics.events ATTACH PARTITION plugin_analytics.%I FOR VALUES FROM (%L) TO (%L)',
        child, range_start, range_end);
      created := created + 1;
    EXCEPTION WHEN check_violation THEN
      skipped := skipped + 1;
    END;
  END LOOP;

  RETURN NEXT;
END
$partitions$;

REVOKE ALL ON FUNCTION plugin_analytics.prepare_event_partitions() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plugin_analytics.prepare_event_partitions() TO wrongform_platform;

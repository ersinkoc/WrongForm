CREATE TABLE plugin_analytics.events (
  tenant_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  id uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid(),
  form_id text NOT NULL,
  form_version_id text NOT NULL,
  session_id text NOT NULL,
  kind text NOT NULL,
  page_id text,
  node_id text,
  duration_ms integer,
  had_error boolean,
  validation_code text,
  PRIMARY KEY (tenant_id, occurred_at, id),
  CHECK (kind IN ('view', 'start', 'page_enter', 'page_leave', 'field_focus', 'field_blur', 'validation_error', 'abandon', 'submit')),
  CHECK ((page_id IS NOT NULL) = (kind IN ('page_enter', 'page_leave', 'abandon'))),
  CHECK ((node_id IS NOT NULL) = (kind IN ('field_focus', 'field_blur', 'validation_error'))),
  CHECK ((duration_ms IS NOT NULL) = (kind IN ('page_leave', 'field_blur'))),
  CHECK (duration_ms BETWEEN 0 AND 86400000),
  CHECK ((had_error IS NOT NULL) = (kind = 'field_blur')),
  CHECK ((validation_code IS NOT NULL) = (kind = 'validation_error')),
  CHECK (validation_code IN ('core.required', 'invalid'))
) PARTITION BY RANGE (occurred_at);

CREATE INDEX events_form_time_idx ON plugin_analytics.events (tenant_id, form_id, occurred_at);

CREATE TABLE plugin_analytics.events_default PARTITION OF plugin_analytics.events DEFAULT;

DO $partitions$
DECLARE
  month_start date;
  partition_name text;
BEGIN
  FOR offset_month IN -1..2 LOOP
    month_start := (pg_catalog.date_trunc('month', pg_catalog.now() AT TIME ZONE 'UTC')
      + pg_catalog.make_interval(months => offset_month))::date;
    partition_name := 'events_' || pg_catalog.to_char(month_start, 'YYYYMM');
    EXECUTE pg_catalog.format('CREATE TABLE plugin_analytics.%I PARTITION OF plugin_analytics.events FOR VALUES FROM (%L) TO (%L)',
      partition_name, month_start::text || ' 00:00:00+00', (month_start + interval '1 month')::date::text || ' 00:00:00+00');
  END LOOP;
  FOR partition_name IN
    SELECT relation.relname FROM pg_catalog.pg_class AS relation
    WHERE relation.oid = 'plugin_analytics.events'::regclass
      OR relation.oid IN (SELECT inhrelid FROM pg_catalog.pg_inherits WHERE inhparent = 'plugin_analytics.events'::regclass)
  LOOP
    EXECUTE pg_catalog.format('ALTER TABLE plugin_analytics.%I ENABLE ROW LEVEL SECURITY', partition_name);
    EXECUTE pg_catalog.format('ALTER TABLE plugin_analytics.%I FORCE ROW LEVEL SECURITY', partition_name);
    EXECUTE pg_catalog.format(
      'CREATE POLICY tenant_isolation ON plugin_analytics.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))
       WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))', partition_name);
  END LOOP;
END
$partitions$;

CREATE FUNCTION plugin_analytics.append_events(
  organization text, form text, publication text, respondent text, occurred timestamptz, batch jsonb
) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  INSERT INTO plugin_analytics.events (tenant_id, form_id, form_version_id, session_id, occurred_at,
    kind, page_id, node_id, duration_ms, had_error, validation_code)
  SELECT organization, form, publication, respondent, occurred,
    event.kind, event."pageId", event."nodeId", event."durationMs", event."hadError", event.code
  FROM pg_catalog.jsonb_to_recordset(batch) AS event(kind text, "pageId" text, "nodeId" text,
    "durationMs" integer, "hadError" boolean, code text)
  WHERE organization = NULLIF(pg_catalog.current_setting('app.tenant_id', true), '');
END;

REVOKE ALL ON FUNCTION plugin_analytics.append_events(text, text, text, text, timestamptz, jsonb) FROM PUBLIC;
GRANT USAGE ON SCHEMA plugin_analytics TO wrongform_app, wrongform_platform;
GRANT SELECT, INSERT ON plugin_analytics.events TO wrongform_app, wrongform_platform;
GRANT EXECUTE ON FUNCTION plugin_analytics.append_events(text, text, text, text, timestamptz, jsonb) TO wrongform_app;

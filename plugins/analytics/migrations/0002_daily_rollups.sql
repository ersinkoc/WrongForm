ALTER TABLE plugin_analytics.events
  ADD COLUMN batch_id uuid,
  ADD COLUMN batch_position integer NOT NULL DEFAULT 0 CHECK (batch_position BETWEEN 0 AND 64),
  ADD COLUMN locale text NOT NULL DEFAULT 'und',
  ADD COLUMN device text NOT NULL DEFAULT 'unknown' CHECK (device IN ('desktop', 'mobile', 'tablet', 'unknown'));

CREATE INDEX events_session_interaction_idx
  ON plugin_analytics.events (tenant_id, form_id, form_version_id, session_id, occurred_at DESC)
  WHERE kind IN ('field_focus', 'field_blur');

CREATE TABLE plugin_analytics.rollup_state (
  tenant_id text PRIMARY KEY
);

CREATE TABLE plugin_analytics.rollup_days (
  tenant_id text NOT NULL,
  day date NOT NULL,
  pending boolean NOT NULL,
  PRIMARY KEY (tenant_id, day)
);

CREATE INDEX rollup_days_pending_idx ON plugin_analytics.rollup_days (tenant_id, day) WHERE pending;

CREATE TABLE plugin_analytics.daily_form (
  tenant_id text NOT NULL,
  day date NOT NULL,
  form_id text NOT NULL,
  form_version_id text NOT NULL,
  locale text NOT NULL,
  device text NOT NULL,
  views bigint NOT NULL,
  starts bigint NOT NULL,
  submissions bigint NOT NULL,
  PRIMARY KEY (tenant_id, day, form_id, form_version_id, locale, device)
);

CREATE TABLE plugin_analytics.daily_page (
  tenant_id text NOT NULL,
  day date NOT NULL,
  form_id text NOT NULL,
  form_version_id text NOT NULL,
  page_id text NOT NULL,
  entries bigint NOT NULL,
  exits bigint NOT NULL,
  duration_ms bigint NOT NULL,
  abandons bigint NOT NULL,
  PRIMARY KEY (tenant_id, day, form_id, form_version_id, page_id)
);

CREATE TABLE plugin_analytics.daily_field (
  tenant_id text NOT NULL,
  day date NOT NULL,
  form_id text NOT NULL,
  form_version_id text NOT NULL,
  node_id text NOT NULL,
  focuses bigint NOT NULL,
  blurs bigint NOT NULL,
  duration_ms bigint NOT NULL,
  error_blurs bigint NOT NULL,
  validation_errors bigint NOT NULL,
  abandons bigint NOT NULL,
  PRIMARY KEY (tenant_id, day, form_id, form_version_id, node_id)
);

DO $policies$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['rollup_state', 'rollup_days', 'daily_form', 'daily_page', 'daily_field'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE plugin_analytics.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE pg_catalog.format('ALTER TABLE plugin_analytics.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE pg_catalog.format(
      'CREATE POLICY tenant_isolation ON plugin_analytics.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))
       WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))', relation);
    EXECUTE pg_catalog.format('GRANT SELECT, INSERT ON plugin_analytics.%I TO wrongform_app, wrongform_platform', relation);
    EXECUTE pg_catalog.format('GRANT UPDATE ON plugin_analytics.%I TO wrongform_app', relation);
  END LOOP;
END
$policies$;

CREATE FUNCTION plugin_analytics.append_events(
  organization text, form text, publication text, respondent text, occurred timestamptz, batch jsonb,
  event_locale text, event_device text
) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  WITH receipt AS MATERIALIZED (SELECT pg_catalog.gen_random_uuid() AS id),
  inserted AS (
    INSERT INTO plugin_analytics.events (tenant_id, form_id, form_version_id, session_id, occurred_at,
      kind, page_id, node_id, duration_ms, had_error, validation_code, batch_id, batch_position, locale, device)
    SELECT organization, form, publication, respondent, occurred, event.kind, event."pageId", event."nodeId",
      event."durationMs", event."hadError", event.code, receipt.id, item.position::integer, event_locale, event_device
    FROM receipt CROSS JOIN pg_catalog.jsonb_array_elements(batch) WITH ORDINALITY AS item(payload, position)
    CROSS JOIN LATERAL pg_catalog.jsonb_to_record(item.payload) AS event(kind text, "pageId" text, "nodeId" text,
      "durationMs" integer, "hadError" boolean, code text)
    WHERE organization = NULLIF(pg_catalog.current_setting('app.tenant_id', true), '')
    RETURNING 1
  )
  INSERT INTO plugin_analytics.rollup_days AS day (tenant_id, day, pending)
  SELECT organization, (occurred AT TIME ZONE 'UTC')::date, true WHERE EXISTS (SELECT FROM inserted)
  ON CONFLICT (tenant_id, day) DO UPDATE SET pending = true WHERE NOT day.pending;
END;

CREATE OR REPLACE FUNCTION plugin_analytics.append_events(
  organization text, form text, publication text, respondent text, occurred timestamptz, batch jsonb
) RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, pg_temp
BEGIN ATOMIC
  SELECT plugin_analytics.append_events(organization, form, publication, respondent, occurred, batch, 'und', 'unknown');
END;

CREATE FUNCTION plugin_analytics.roll_up_next_day(organization text, cutoff date) RETURNS date
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $rollup$
DECLARE
  rolled_day date;
  since timestamptz;
  until_day timestamptz;
BEGIN
  IF organization IS DISTINCT FROM NULLIF(pg_catalog.current_setting('app.tenant_id', true), '') THEN
    RETURN NULL;
  END IF;
  IF NOT EXISTS (SELECT FROM plugin_analytics.rollup_state WHERE tenant_id = organization) THEN
    INSERT INTO plugin_analytics.rollup_state VALUES (organization) ON CONFLICT DO NOTHING;
    IF FOUND THEN
      INSERT INTO plugin_analytics.rollup_days (tenant_id, day, pending)
      SELECT organization, (occurred_at AT TIME ZONE 'UTC')::date, true
      FROM plugin_analytics.events WHERE tenant_id = organization
      GROUP BY (occurred_at AT TIME ZONE 'UTC')::date
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;
  SELECT day INTO rolled_day FROM plugin_analytics.rollup_days
  WHERE tenant_id = organization AND pending AND day < cutoff
  ORDER BY day LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN NULL; END IF;
  since := rolled_day::timestamp AT TIME ZONE 'UTC';
  until_day := (rolled_day + 1)::timestamp AT TIME ZONE 'UTC';

  UPDATE plugin_analytics.daily_form SET views = 0, starts = 0, submissions = 0
  WHERE tenant_id = organization AND day = rolled_day;
  UPDATE plugin_analytics.daily_page SET entries = 0, exits = 0, duration_ms = 0, abandons = 0
  WHERE tenant_id = organization AND day = rolled_day;
  UPDATE plugin_analytics.daily_field
  SET focuses = 0, blurs = 0, duration_ms = 0, error_blurs = 0, validation_errors = 0, abandons = 0
  WHERE tenant_id = organization AND day = rolled_day;

  WITH events AS MATERIALIZED (
    SELECT * FROM plugin_analytics.events
    WHERE tenant_id = organization AND occurred_at >= since AND occurred_at < until_day
  ), first_interactions AS (
    SELECT DISTINCT ON (form_id, form_version_id, session_id) form_id, form_version_id, session_id, locale, device
    FROM events ORDER BY form_id, form_version_id, session_id, occurred_at, COALESCE(batch_id, id), batch_position, id
  ), funnel AS (
    SELECT form_id, form_version_id, session_id,
      bool_or(kind = 'view') AS viewed, bool_or(kind = 'start') AS started, bool_or(kind = 'submit') AS submitted
    FROM events GROUP BY form_id, form_version_id, session_id
  )
  INSERT INTO plugin_analytics.daily_form (tenant_id, day, form_id, form_version_id, locale, device, views, starts, submissions)
  SELECT organization, rolled_day, form_id, form_version_id, locale, device,
    count(*) FILTER (WHERE viewed), count(*) FILTER (WHERE started), count(*) FILTER (WHERE submitted)
  FROM first_interactions JOIN funnel USING (form_id, form_version_id, session_id)
  GROUP BY form_id, form_version_id, locale, device
  ON CONFLICT (tenant_id, day, form_id, form_version_id, locale, device)
  DO UPDATE SET views = EXCLUDED.views, starts = EXCLUDED.starts, submissions = EXCLUDED.submissions;

  WITH events AS MATERIALIZED (
    SELECT * FROM plugin_analytics.events
    WHERE tenant_id = organization AND occurred_at >= since AND occurred_at < until_day
  ), final_activity AS (
    SELECT DISTINCT ON (form_id, form_version_id, session_id) *
    FROM events WHERE kind IN ('abandon', 'submit')
    ORDER BY form_id, form_version_id, session_id, (kind = 'submit') DESC, occurred_at DESC,
      COALESCE(batch_id, id) DESC, batch_position DESC, id DESC
  ), page_events AS (
    SELECT form_id, form_version_id, page_id, kind, duration_ms
    FROM events WHERE kind IN ('page_enter', 'page_leave')
    UNION ALL SELECT form_id, form_version_id, page_id, kind, NULL FROM final_activity WHERE kind = 'abandon'
  ), field_events AS (
    SELECT form_id, form_version_id, node_id, kind, duration_ms, had_error
    FROM events WHERE node_id IS NOT NULL
    UNION ALL
    SELECT final.form_id, final.form_version_id, last_field.node_id, final.kind, NULL, NULL
    FROM final_activity AS final
    CROSS JOIN LATERAL (
      SELECT field.node_id FROM plugin_analytics.events AS field
      WHERE field.tenant_id = organization AND field.form_id = final.form_id AND field.form_version_id = final.form_version_id
        AND field.session_id = final.session_id AND field.kind IN ('field_focus', 'field_blur')
        AND (field.occurred_at, COALESCE(field.batch_id, field.id), field.batch_position, field.id)
          < (final.occurred_at, COALESCE(final.batch_id, final.id), final.batch_position, final.id)
      ORDER BY field.occurred_at DESC, COALESCE(field.batch_id, field.id) DESC, field.batch_position DESC, field.id DESC
      LIMIT 1
    ) AS last_field
    WHERE final.kind = 'abandon'
  ), pages_written AS (
    INSERT INTO plugin_analytics.daily_page (tenant_id, day, form_id, form_version_id, page_id, entries, exits, duration_ms, abandons)
    SELECT organization, rolled_day, form_id, form_version_id, page_id,
      count(*) FILTER (WHERE kind = 'page_enter'), count(*) FILTER (WHERE kind = 'page_leave'),
      COALESCE(sum(duration_ms), 0), count(*) FILTER (WHERE kind = 'abandon')
    FROM page_events GROUP BY form_id, form_version_id, page_id
    ON CONFLICT (tenant_id, day, form_id, form_version_id, page_id)
    DO UPDATE SET entries = EXCLUDED.entries, exits = EXCLUDED.exits, duration_ms = EXCLUDED.duration_ms, abandons = EXCLUDED.abandons
    RETURNING 1
  )
  INSERT INTO plugin_analytics.daily_field (tenant_id, day, form_id, form_version_id, node_id,
    focuses, blurs, duration_ms, error_blurs, validation_errors, abandons)
  SELECT organization, rolled_day, form_id, form_version_id, node_id,
    count(*) FILTER (WHERE kind = 'field_focus'), count(*) FILTER (WHERE kind = 'field_blur'),
    COALESCE(sum(duration_ms), 0), count(*) FILTER (WHERE had_error),
    count(*) FILTER (WHERE kind = 'validation_error'), count(*) FILTER (WHERE kind = 'abandon')
  FROM field_events GROUP BY form_id, form_version_id, node_id
  ON CONFLICT (tenant_id, day, form_id, form_version_id, node_id)
  DO UPDATE SET focuses = EXCLUDED.focuses, blurs = EXCLUDED.blurs, duration_ms = EXCLUDED.duration_ms,
    error_blurs = EXCLUDED.error_blurs, validation_errors = EXCLUDED.validation_errors, abandons = EXCLUDED.abandons;

  UPDATE plugin_analytics.rollup_days SET pending = false WHERE tenant_id = organization AND day = rolled_day;
  RETURN rolled_day;
END
$rollup$;

REVOKE ALL ON FUNCTION plugin_analytics.append_events(text, text, text, text, timestamptz, jsonb, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION plugin_analytics.roll_up_next_day(text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plugin_analytics.append_events(text, text, text, text, timestamptz, jsonb, text, text) TO wrongform_app;
GRANT EXECUTE ON FUNCTION plugin_analytics.roll_up_next_day(text, date) TO wrongform_app;

CREATE FUNCTION plugin_analytics.lock_tenant_copy() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $copy$
BEGIN
  LOCK TABLE plugin_analytics.events, plugin_analytics.rollup_state, plugin_analytics.rollup_days,
    plugin_analytics.daily_form, plugin_analytics.daily_page, plugin_analytics.daily_field IN SHARE ROW EXCLUSIVE MODE;
END
$copy$;

REVOKE ALL ON FUNCTION plugin_analytics.lock_tenant_copy() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION plugin_analytics.lock_tenant_copy() TO wrongform_platform;

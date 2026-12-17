ALTER TABLE plugin_analytics.dashboards
  ADD COLUMN report_schedule jsonb,
  ADD COLUMN report_schedule_revision bigint NOT NULL DEFAULT 1 CHECK (report_schedule_revision > 0),
  ADD COLUMN next_report_at timestamptz,
  ADD CONSTRAINT dashboards_report_schedule_valid CHECK (
    (report_schedule IS NULL AND next_report_at IS NULL) OR (
      report_schedule IS NOT NULL AND jsonb_typeof(report_schedule) = 'object'
      AND (report_schedule->'enabled' = to_jsonb(next_report_at IS NOT NULL)) IS TRUE
    )
  );

CREATE INDEX dashboards_due_reports_idx ON plugin_analytics.dashboards (next_report_at, id) WHERE next_report_at IS NOT NULL;

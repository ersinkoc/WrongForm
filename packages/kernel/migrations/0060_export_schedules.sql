SET LOCAL ROLE wrongform_platform;

CREATE FUNCTION core.valid_export_schedule_recipients(ids text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT cardinality(ids) BETWEEN 1 AND 20 AND array_ndims(ids) = 1
    AND cardinality(ids) = (SELECT count(DISTINCT selected.id) FROM unnest(ids) AS selected(id))
$$;
REVOKE ALL ON FUNCTION core.valid_export_schedule_recipients(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.valid_export_schedule_recipients(text[]) TO wrongform_app;

CREATE TABLE core.export_schedules (
  id text PRIMARY KEY CHECK (id ~ '^esc_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  created_by text NOT NULL CHECK (created_by <> ''),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  cron text NOT NULL CHECK (char_length(cron) BETWEEN 1 AND 120),
  time_zone text NOT NULL CHECK (char_length(time_zone) BETWEEN 1 AND 80),
  format text NOT NULL CHECK (format IN ('csv', 'json', 'xlsx', 'zip')),
  query jsonb NOT NULL CHECK (jsonb_typeof(query) = 'object'),
  recipient_ids text[] NOT NULL CHECK (core.valid_export_schedule_recipients(recipient_ids)),
  enabled boolean NOT NULL DEFAULT true,
  next_at timestamptz,
  last_run_at timestamptz,
  last_queued_count int CHECK (last_queued_count BETWEEN 0 AND 20),
  last_failure_code text CHECK (last_failure_code <> ''),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 9007199254740991),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CONSTRAINT export_schedules_form_fkey FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id),
  CONSTRAINT export_schedules_state_check CHECK (enabled = (next_at IS NOT NULL)
    AND ((last_run_at IS NULL) = (last_queued_count IS NULL))
    AND (last_failure_code IS NULL OR (last_run_at IS NOT NULL AND last_queued_count = 0)))
);

CREATE INDEX export_schedules_form_idx ON core.export_schedules (tenant_id, form_id, id DESC);
CREATE INDEX export_schedules_due_idx ON core.export_schedules (next_at, id) WHERE enabled;
CREATE TRIGGER export_schedules_revision BEFORE UPDATE ON core.export_schedules
  FOR EACH ROW EXECUTE FUNCTION core.bump_resource_revision();

ALTER TABLE core.export_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE core.export_schedules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON core.export_schedules
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT ON core.export_schedules TO wrongform_app;
GRANT UPDATE (name, cron, time_zone, format, query, recipient_ids, enabled, next_at, last_run_at, last_queued_count, last_failure_code, updated_at)
  ON core.export_schedules TO wrongform_app;

RESET ROLE;

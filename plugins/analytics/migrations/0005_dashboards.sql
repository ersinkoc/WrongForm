CREATE TABLE plugin_analytics.dashboards (
  id text PRIMARY KEY CHECK (id ~ '^dsh_[0-9A-HJKMNP-TV-Z]{26}$'),
  tenant_id text NOT NULL,
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  created_by text NOT NULL CHECK (created_by ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX dashboards_tenant_idx ON plugin_analytics.dashboards (tenant_id, id);

ALTER TABLE plugin_analytics.dashboards ENABLE ROW LEVEL SECURITY;
ALTER TABLE plugin_analytics.dashboards FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON plugin_analytics.dashboards
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''));

GRANT SELECT, INSERT, UPDATE ON plugin_analytics.dashboards TO wrongform_app, wrongform_platform;

CREATE OR REPLACE FUNCTION plugin_analytics.lock_tenant_copy() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $copy$
BEGIN
  LOCK TABLE plugin_analytics.events, plugin_analytics.rollup_state, plugin_analytics.rollup_days, plugin_analytics.daily_form,
    plugin_analytics.daily_page, plugin_analytics.daily_field, plugin_analytics.dashboards IN SHARE ROW EXCLUSIVE MODE;
END
$copy$;

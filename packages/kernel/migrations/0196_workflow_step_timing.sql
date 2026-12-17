SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.workflow_runs
  ADD COLUMN step_started_at jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD CONSTRAINT workflow_runs_step_started_at_check CHECK (jsonb_typeof(step_started_at) = 'object');

CREATE INDEX workflow_runs_analytics_idx
  ON core.workflow_runs (tenant_id, workflow_id, workflow_version, completed_at);

GRANT UPDATE (step_started_at) ON core.workflow_runs TO wrongform_app;

RESET ROLE;

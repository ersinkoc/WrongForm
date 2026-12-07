SET LOCAL ROLE wrongform_platform;

CREATE TABLE core.workflows (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  form_id text NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  current_version integer,
  draft jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object'),
  revision bigint NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, form_id) REFERENCES core.forms (tenant_id, id),
  CHECK (status <> 'published' OR current_version IS NOT NULL)
);
CREATE INDEX workflow_forms_idx ON core.workflows (tenant_id, form_id, status);

CREATE TABLE core.workflow_versions (
  tenant_id text NOT NULL,
  workflow_id text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  published_by text NOT NULL,
  published_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (tenant_id, workflow_id, version),
  FOREIGN KEY (tenant_id, workflow_id) REFERENCES core.workflows (tenant_id, id)
);
ALTER TABLE core.workflows ADD CONSTRAINT workflow_current_version
  FOREIGN KEY (tenant_id, id, current_version) REFERENCES core.workflow_versions (tenant_id, workflow_id, version);

CREATE TABLE core.workflow_runs (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  workflow_id text NOT NULL,
  workflow_version integer NOT NULL,
  submission_id text NOT NULL,
  trigger_key text NOT NULL CHECK (length(trigger_key) > 0),
  status text NOT NULL CHECK (status IN ('running', 'waiting', 'completed', 'cancelled', 'failed')),
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object'),
  started_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  completed_at timestamptz,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, workflow_id, trigger_key),
  FOREIGN KEY (tenant_id, workflow_id, workflow_version) REFERENCES core.workflow_versions (tenant_id, workflow_id, version)
);
CREATE INDEX workflow_runs_submission_idx ON core.workflow_runs (tenant_id, submission_id, started_at);

CREATE TABLE core.workflow_tasks (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  run_id text NOT NULL,
  token_id text NOT NULL,
  step_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('approval', 'review', 'task')),
  assignee_type text NOT NULL CHECK (assignee_type IN ('user', 'role', 'email')),
  assignee_id text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'cancelled', 'expired', 'escalated')),
  spec jsonb NOT NULL CHECK (jsonb_typeof(spec) = 'object'),
  decision text,
  comment text,
  due_at timestamptz,
  reminded_at timestamptz,
  action_token_hash text UNIQUE,
  completed_by text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  FOREIGN KEY (tenant_id, run_id) REFERENCES core.workflow_runs (tenant_id, id)
);
CREATE INDEX workflow_tasks_run_idx ON core.workflow_tasks (tenant_id, run_id, token_id);
CREATE INDEX workflow_tasks_assignee_idx ON core.workflow_tasks (tenant_id, assignee_type, assignee_id, status);
CREATE INDEX workflow_tasks_due_idx ON core.workflow_tasks (status, due_at) WHERE due_at IS NOT NULL;

CREATE TABLE core.workflow_waits (
  id text PRIMARY KEY,
  tenant_id text NOT NULL,
  run_id text NOT NULL,
  token_id text NOT NULL,
  event_type text NOT NULL,
  closed_at timestamptz,
  subject_id text,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  UNIQUE NULLS NOT DISTINCT (tenant_id, run_id, token_id, event_type, subject_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES core.workflow_runs (tenant_id, id)
);
CREATE INDEX workflow_waits_event_idx ON core.workflow_waits (tenant_id, event_type, subject_id) WHERE closed_at IS NULL;

CREATE TABLE core.workflow_run_inputs (
  ordinal bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  tenant_id text NOT NULL,
  run_id text NOT NULL,
  input_key text NOT NULL,
  input jsonb NOT NULL CHECK (jsonb_typeof(input) = 'object'),
  processed_at timestamptz,
  PRIMARY KEY (tenant_id, run_id, input_key),
  FOREIGN KEY (tenant_id, run_id) REFERENCES core.workflow_runs (tenant_id, id)
);
CREATE INDEX workflow_inputs_pending_idx ON core.workflow_run_inputs (tenant_id, run_id, ordinal)
  WHERE processed_at IS NULL;

DO $workflow_rls$
DECLARE
  relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['workflows', 'workflow_versions', 'workflow_runs', 'workflow_tasks', 'workflow_waits', 'workflow_run_inputs']
  LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', relation);
    EXECUTE format('ALTER TABLE core.%I FORCE ROW LEVEL SECURITY', relation);
    EXECUTE format('CREATE POLICY tenant_isolation ON core.%I USING
      (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))
      WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))', relation);
  END LOOP;
END
$workflow_rls$;

GRANT SELECT, INSERT ON core.workflows, core.workflow_versions, core.workflow_runs, core.workflow_tasks,
  core.workflow_waits, core.workflow_run_inputs TO wrongform_app;
GRANT UPDATE (name, status, current_version, draft, revision) ON core.workflows TO wrongform_app;
GRANT UPDATE (status, state, completed_at) ON core.workflow_runs TO wrongform_app;
GRANT UPDATE (assignee_type, assignee_id, status, decision, comment, due_at, reminded_at, action_token_hash,
  completed_by, completed_at) ON core.workflow_tasks TO wrongform_app;
GRANT UPDATE (processed_at) ON core.workflow_run_inputs TO wrongform_app;
GRANT UPDATE (closed_at) ON core.workflow_waits TO wrongform_app;

RESET ROLE;

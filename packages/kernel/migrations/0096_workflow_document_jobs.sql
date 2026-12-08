ALTER TABLE core.document_render_jobs ADD COLUMN workflow_run_id text;
ALTER TABLE core.document_render_jobs ADD COLUMN workflow_token_id text;
ALTER TABLE core.document_render_jobs ADD COLUMN workflow_step_id text;
ALTER TABLE core.document_render_jobs
  ADD CONSTRAINT document_render_jobs_workflow_fkey
    FOREIGN KEY (tenant_id, workflow_run_id) REFERENCES core.workflow_runs (tenant_id, id),
  ADD CONSTRAINT document_render_jobs_workflow_token_key UNIQUE (tenant_id, workflow_run_id, workflow_token_id),
  ADD CONSTRAINT document_render_jobs_workflow_scope_check CHECK (
    (workflow_run_id IS NULL AND workflow_token_id IS NULL AND workflow_step_id IS NULL)
    OR (workflow_run_id IS NOT NULL AND workflow_token_id IS NOT NULL AND workflow_step_id IS NOT NULL
      AND requested_by_kind IN ('user', 'apiKey') AND NOT receipt_public AND receipt_email_event_id IS NULL)
  );

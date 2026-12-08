ALTER TABLE core.workflow_tasks
  ADD CONSTRAINT workflow_tasks_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE core.submission_correction_requests ADD COLUMN workflow_task_id text UNIQUE;
ALTER TABLE core.submission_correction_requests
  ADD CONSTRAINT correction_requests_workflow_task_fkey
  FOREIGN KEY (tenant_id, workflow_task_id) REFERENCES core.workflow_tasks (tenant_id, id);

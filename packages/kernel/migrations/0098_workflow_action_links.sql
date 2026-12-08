ALTER TABLE core.workflow_tasks ADD COLUMN action_token_expires_at timestamptz;
ALTER TABLE core.workflow_tasks
  ADD CONSTRAINT workflow_tasks_action_link_scope_check CHECK (
    action_token_expires_at IS NULL OR (
      action_token_hash IS NOT NULL AND action_token_hash ~ '^[0-9a-f]{64}$'
      AND kind = 'approval' AND assignee_type = 'email'
    )
  );

SET LOCAL ROLE wrongform_platform;

ALTER TABLE core.workflow_tasks
  ADD COLUMN action_authorization_nonce text,
  ADD COLUMN action_authorization_digest text,
  ADD COLUMN action_authorization_expires_at timestamptz;

ALTER TABLE core.workflow_tasks ADD CONSTRAINT workflow_action_authorization_check CHECK (
  (action_authorization_nonce IS NULL AND action_authorization_digest IS NULL AND action_authorization_expires_at IS NULL)
  OR (kind = 'approval' AND assignee_type = 'email' AND action_token_expires_at IS NOT NULL
    AND action_authorization_nonce IS NOT NULL AND action_authorization_nonce ~ '^[A-Za-z0-9_-]{43}$'
    AND action_authorization_digest IS NOT NULL AND action_authorization_digest ~ '^[0-9a-f]{64}$'
    AND action_authorization_expires_at IS NOT NULL AND action_authorization_expires_at <= action_token_expires_at)
);
GRANT UPDATE (action_authorization_nonce, action_authorization_digest, action_authorization_expires_at)
  ON core.workflow_tasks TO wrongform_app;

RESET ROLE;

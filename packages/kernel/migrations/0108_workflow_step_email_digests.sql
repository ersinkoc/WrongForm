ALTER TABLE core.workflow_email_digest_items
  DROP CONSTRAINT workflow_email_digest_items_notice_check,
  ADD CONSTRAINT workflow_email_digest_items_notice_check CHECK (notice IN (
    'task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'workflow_notice'
  ));

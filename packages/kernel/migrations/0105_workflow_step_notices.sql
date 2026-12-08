ALTER TABLE core.notifications
  DROP CONSTRAINT notifications_kind_check,
  ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
    'task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'note_mentioned', 'workflow_notice'
  ));

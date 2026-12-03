SET LOCAL ROLE wrongform_platform;

CREATE INDEX outbox_submission_notification_idx
  ON core.outbox (tenant_id, ((payload->'subject'->>'id')), type)
  WHERE type IN ('submission.created', 'core.notify_team_requested', 'core.notify_team_completed', 'core.notify_receipt_completed');

RESET ROLE;

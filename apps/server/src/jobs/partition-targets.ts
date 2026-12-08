export const partitionTargets = [
  { table: 'submissions', column: 'created_at' },
  { table: 'submission_events', column: 'created_at' },
  { table: 'audit_log', column: 'occurred_at' },
  { table: 'outbox', column: 'occurred_at' },
  { table: 'webhook_deliveries', column: 'created_at' },
] as const

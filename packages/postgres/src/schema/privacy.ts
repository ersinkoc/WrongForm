import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'
import { submissions } from './submissions.js'
import { files } from './uploads.js'

export const gdprRequests = core.table('gdpr_requests', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  kind: text('kind').notNull(),
  subjectEmailHash: text('subject_email_hash').notNull(),
  status: text('status').notNull().default('recorded'),
  resultFileId: text('result_file_id'),
  requestedBy: text('requested_by').notNull(),
  requestedByKind: text('requested_by_kind').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  completedAt: timestamptz('completed_at'),
  preparedBy: text('prepared_by'),
  preparedByKind: text('prepared_by_kind'),
  attemptId: text('attempt_id'),
  eraseEventId: text('erase_event_id'),
  eraseAppliedAt: timestamptz('erase_applied_at'),
  eraseFileCursor: text('erase_file_cursor'),
  protectedWorkspaces: text('protected_workspaces').array().notNull().default(sql`'{}'`),
}, table => [
  check('gdpr_requests_id_check', sql`${table.id} ~ '^gdr_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('gdpr_requests_kind_check', sql`${table.kind} IN ('export', 'erase')`),
  check('gdpr_requests_subject_email_hash_check', sql`${table.subjectEmailHash} ~ '^[0-9a-f]{64}$'`),
  check('gdpr_requests_status_check', sql`${table.status} IN ('recorded', 'processing', 'completed', 'failed')`),
  check('gdpr_requests_requested_by_check', sql`${table.requestedBy} <> ''`),
  check('gdpr_requests_requested_by_kind_check', sql`${table.requestedByKind} IN ('user', 'apiKey')`),
  check('gdpr_requests_completion_check', sql`(${table.status} IN ('completed', 'failed')) = (${table.completedAt} IS NOT NULL)`),
  check('gdpr_requests_result_check', sql`${table.resultFileId} IS NULL OR (${table.kind} = 'export' AND ${table.status} = 'completed')`),
  check('gdpr_requests_protected_workspaces_check', sql`array_position(${table.protectedWorkspaces}, NULL) IS NULL
    AND (cardinality(${table.protectedWorkspaces}) = 0 OR (${table.kind} = 'export' AND ${table.status} = 'completed' AND ${table.resultFileId} IS NOT NULL))`),
  check('gdpr_requests_prepared_by_check', sql`${table.preparedBy} <> ''`),
  check('gdpr_requests_prepared_by_kind_check', sql`${table.preparedByKind} IN ('user', 'apiKey')`),
  check('gdpr_requests_attempt_id_check', sql`${table.attemptId} ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('gdpr_requests_preparation_check', sql`(${table.preparedBy} IS NULL) = (${table.preparedByKind} IS NULL)`),
  check('gdpr_requests_attempt_check', sql`${table.attemptId} IS NULL OR ${table.status} = 'processing'`),
  foreignKey({ name: 'gdpr_requests_file_fkey', columns: [table.tenantId, table.resultFileId], foreignColumns: [files.tenantId, files.id] }),
  unique('gdpr_requests_tenant_id_key').on(table.tenantId, table.id),
  check('gdpr_requests_erase_event_id_check', sql`${table.eraseEventId} ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('gdpr_requests_erase_file_cursor_check', sql`${table.eraseFileCursor} ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('gdpr_requests_erase_state_check', sql`(${table.eraseEventId} IS NULL OR ${table.kind} = 'erase')
    AND (${table.eraseAppliedAt} IS NULL OR ${table.eraseEventId} IS NOT NULL)
    AND (${table.eraseFileCursor} IS NULL OR ${table.eraseAppliedAt} IS NOT NULL)`),
  index('gdpr_requests_tenant_order_idx').on(table.tenantId, table.id.desc()),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const gdprEraseTargets = core.table('gdpr_erase_targets', {
  tenantId: text('tenant_id').notNull(),
  requestId: text('request_id').notNull(),
  submissionId: text('submission_id').notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.requestId, table.submissionId] }),
  check('gdpr_erase_targets_revision_check', sql`${table.revision} > 0`),
  foreignKey({ name: 'gdpr_erase_targets_tenant_id_request_id_fkey', columns: [table.tenantId, table.requestId],
    foreignColumns: [gdprRequests.tenantId, gdprRequests.id] }),
  foreignKey({ name: 'gdpr_erase_targets_tenant_id_submission_id_fkey', columns: [table.tenantId, table.submissionId],
    foreignColumns: [submissions.tenantId, submissions.id] }),
  index('gdpr_erase_targets_submission_idx').on(table.tenantId, table.submissionId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const submissionRetentionRuns = core.table('submission_retention_runs', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  submissionId: text('submission_id').notNull(),
  formId: text('form_id').notNull(),
  publicationId: text('publication_id').notNull(),
  action: text('action').notNull(),
  afterDays: bigint('after_days', { mode: 'bigint' }).notNull(),
  startedAt: timestamptz('started_at').notNull().defaultNow(),
  fileCursor: text('file_cursor'),
  completedAt: timestamptz('completed_at'),
}, table => [
  primaryKey({ columns: [table.tenantId, table.submissionId, table.action] }),
  check('submission_retention_runs_action_check', sql`${table.action} IN ('anonymize', 'delete')`),
  check('submission_retention_runs_after_days_check', sql`${table.afterDays} BETWEEN 1 AND 9007199254740991`),
  index('submission_retention_pending_idx').on(table.submissionId, table.tenantId).where(sql`${table.completedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

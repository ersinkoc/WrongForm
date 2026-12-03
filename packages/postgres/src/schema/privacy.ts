import { sql } from 'drizzle-orm'
import { check, foreignKey, index, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'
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
}, table => [
  check('gdpr_requests_id_check', sql`${table.id} ~ '^gdr_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('gdpr_requests_kind_check', sql`${table.kind} IN ('export', 'erase')`),
  check('gdpr_requests_subject_email_hash_check', sql`${table.subjectEmailHash} ~ '^[0-9a-f]{64}$'`),
  check('gdpr_requests_status_check', sql`${table.status} IN ('recorded', 'processing', 'completed', 'failed')`),
  check('gdpr_requests_requested_by_check', sql`${table.requestedBy} <> ''`),
  check('gdpr_requests_requested_by_kind_check', sql`${table.requestedByKind} IN ('user', 'apiKey')`),
  check('gdpr_requests_completion_check', sql`(${table.status} IN ('completed', 'failed')) = (${table.completedAt} IS NOT NULL)`),
  check('gdpr_requests_result_check', sql`${table.resultFileId} IS NULL OR (${table.kind} = 'export' AND ${table.status} = 'completed')`),
  check('gdpr_requests_prepared_by_check', sql`${table.preparedBy} <> ''`),
  check('gdpr_requests_prepared_by_kind_check', sql`${table.preparedByKind} IN ('user', 'apiKey')`),
  check('gdpr_requests_attempt_id_check', sql`${table.attemptId} ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('gdpr_requests_preparation_check', sql`(${table.preparedBy} IS NULL) = (${table.preparedByKind} IS NULL)`),
  check('gdpr_requests_attempt_check', sql`${table.attemptId} IS NULL OR ${table.status} = 'processing'`),
  foreignKey({ name: 'gdpr_requests_file_fkey', columns: [table.tenantId, table.resultFileId], foreignColumns: [files.tenantId, files.id] }),
  index('gdpr_requests_tenant_order_idx').on(table.tenantId, table.id.desc()),
  tenantPolicy(table.tenantId),
]).enableRLS()

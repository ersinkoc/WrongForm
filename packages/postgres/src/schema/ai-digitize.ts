import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, integer, jsonb, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'
import { forms } from './builder.js'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants, workspaces } from './identity.js'
import { files } from './uploads.js'

export const aiDigitizeJobs = core.table('ai_digitize_jobs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  workspaceId: text('workspace_id').notNull(),
  fileId: text('file_id').notNull(),
  requestedBy: text('requested_by').notNull(),
  requestedByKind: text('requested_by_kind', { enum: ['user', 'apiKey'] }).notNull(),
  locale: text('locale').notNull(),
  mode: text('mode', { enum: ['single', 'wizard'] }).notNull(),
  status: text('status', { enum: ['queued', 'running', 'ready', 'failed'] }).notNull().default('queued'),
  attemptId: text('attempt_id'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  processedPages: integer('processed_pages').notNull().default(0),
  totalPages: integer('total_pages'),
  result: jsonb('result'),
  failureCode: text('failure_code'),
  createdAt: timestamptz('created_at').notNull(),
  completedAt: timestamptz('completed_at'),
  appliedFormId: text('applied_form_id'),
}, table => [
  check('ai_digitize_jobs_id_check', sql`${table.id} ~ '^aij_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('ai_digitize_jobs_requested_by_kind_check', sql`${table.requestedByKind} IN ('user', 'apiKey')`),
  check('ai_digitize_jobs_mode_check', sql`${table.mode} IN ('single', 'wizard')`),
  check('ai_digitize_jobs_status_check', sql`${table.status} IN ('queued', 'running', 'ready', 'failed')`),
  check('ai_digitize_jobs_attempt_id_check', sql`${table.attemptId} ~ '^aij_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('ai_digitize_jobs_revision_check', sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  check('ai_digitize_jobs_processed_pages_check', sql`${table.processedPages} BETWEEN 0 AND 20`),
  check('ai_digitize_jobs_total_pages_check', sql`${table.totalPages} BETWEEN 1 AND 20`),
  check('ai_digitize_jobs_result_check', sql`jsonb_typeof(${table.result}) = 'object' AND octet_length(${table.result}::text) <= 3145728`),
  check('ai_digitize_jobs_failure_code_check', sql`${table.failureCode} ~ '^[a-z][a-z0-9_]*[.][a-z][a-z0-9_]*$'`),
  check('ai_digitize_jobs_running_check', sql`(${table.status} = 'running') = (${table.attemptId} IS NOT NULL)`),
  check('ai_digitize_jobs_ready_result_check', sql`(${table.status} = 'ready') = (${table.result} IS NOT NULL)`),
  check('ai_digitize_jobs_failed_code_check', sql`(${table.status} = 'failed') = (${table.failureCode} IS NOT NULL)`),
  check('ai_digitize_jobs_completion_check', sql`(${table.status} IN ('ready', 'failed')) = (${table.completedAt} IS NOT NULL)`),
  check('ai_digitize_jobs_page_progress_check', sql`(${table.totalPages} IS NULL AND ${table.processedPages} = 0)
    OR (${table.totalPages} IS NOT NULL AND ${table.processedPages} <= ${table.totalPages})`),
  check('ai_digitize_jobs_ready_pages_check', sql`${table.status} <> 'ready' OR (${table.totalPages} IS NOT NULL AND ${table.processedPages} = ${table.totalPages})`),
  unique('ai_digitize_jobs_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'ai_digitize_jobs_tenant_id_workspace_id_fkey', columns: [table.tenantId, table.workspaceId],
    foreignColumns: [workspaces.tenantId, workspaces.id] }),
  foreignKey({ name: 'ai_digitize_jobs_tenant_id_file_id_fkey', columns: [table.tenantId, table.fileId],
    foreignColumns: [files.tenantId, files.id] }),
  foreignKey({ name: 'ai_digitize_jobs_applied_form_fkey', columns: [table.tenantId, table.appliedFormId],
    foreignColumns: [forms.tenantId, forms.id] }),
  check('ai_digitize_jobs_applied_form_check', sql`${table.appliedFormId} IS NULL OR ${table.status} = 'ready'`),
  uniqueIndex('ai_digitize_jobs_applied_form_idx').on(table.tenantId, table.appliedFormId).where(sql`${table.appliedFormId} IS NOT NULL`),
  index('ai_digitize_jobs_file_idx').on(table.tenantId, table.fileId),
  tenantPolicy(table.tenantId),
]).enableRLS()

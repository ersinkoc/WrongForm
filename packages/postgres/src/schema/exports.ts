import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, text, unique } from 'drizzle-orm/pg-core'
import { formVersions } from './builder.js'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { files } from './uploads.js'

export const responseExports = core.table('exports', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  formVersionId: text('form_version_id').notNull(),
  format: text('format').notNull(),
  locale: text('locale').notNull(),
  query: jsonObject('query').notNull(),
  latestNumber: bigint('latest_number', { mode: 'number' }).notNull(),
  requestedBy: text('requested_by').notNull(),
  requestedByKind: text('requested_by_kind', { enum: ['user', 'apiKey'] }).notNull(),
  status: text('status', { enum: ['queued', 'running', 'ready', 'failed'] }).notNull().default('queued'),
  attemptId: text('attempt_id'),
  processedCount: bigint('processed_count', { mode: 'number' }).notNull().default(0),
  fileId: text('file_id'),
  rowCount: bigint('row_count', { mode: 'number' }),
  failureCode: text('failure_code'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  completedAt: timestamptz('completed_at'),
}, table => [
  check('exports_id_check', sql`${table.id} ~ '^exp_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('exports_format_check', sql`${table.format} <> ''`),
  check('exports_locale_check', sql`${table.locale} <> ''`),
  check('exports_query_check', sql`jsonb_typeof(${table.query}) = 'object'`),
  check('exports_latest_number_check', sql`${table.latestNumber} BETWEEN 0 AND 9007199254740991`),
  check('exports_requested_by_check', sql`${table.requestedBy} <> ''`),
  check('exports_requested_by_kind_check', sql`${table.requestedByKind} IN ('user', 'apiKey')`),
  check('exports_status_check', sql`${table.status} IN ('queued', 'running', 'ready', 'failed')`),
  check('exports_attempt_id_check', sql`${table.attemptId} <> ''`),
  check('exports_processed_count_check', sql`${table.processedCount} BETWEEN 0 AND ${table.latestNumber}`),
  check('exports_row_count_check', sql`${table.rowCount} BETWEEN 0 AND 9007199254740991`),
  check('exports_failure_code_check', sql`${table.failureCode} <> ''`),
  check('exports_state_check', sql`((${table.status} = 'running') = (${table.attemptId} IS NOT NULL))
    AND ((${table.status} = 'ready') = (${table.fileId} IS NOT NULL))
    AND ((${table.status} = 'ready') = (${table.rowCount} IS NOT NULL))
    AND ((${table.status} = 'failed') = (${table.failureCode} IS NOT NULL))
    AND ((${table.status} IN ('ready', 'failed')) = (${table.completedAt} IS NOT NULL))`),
  unique('exports_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'exports_publication_fkey', columns: [table.tenantId, table.formId, table.formVersionId],
    foreignColumns: [formVersions.tenantId, formVersions.formId, formVersions.id] }),
  foreignKey({ name: 'exports_file_fkey', columns: [table.tenantId, table.fileId], foreignColumns: [files.tenantId, files.id] }),
  index('exports_form_created_idx').on(table.tenantId, table.formId, table.createdAt.desc(), table.id.desc()),
  tenantPolicy(table.tenantId),
]).enableRLS()

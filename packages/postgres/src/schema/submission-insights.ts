import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, jsonb, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { submissions } from './submissions.js'

export const submissionInsights = core.table('submission_insights', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  submissionId: text('submission_id').notNull(),
  kind: text('kind', { enum: ['extract', 'summary', 'classification'] }).notNull(),
  data: jsonb('data').notNull(),
  model: text('model').notNull(),
  jobId: text('job_id').notNull(),
  appliedAt: timestamptz('applied_at'),
  appliedBy: text('applied_by'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  responseRevision: bigint('response_revision', { mode: 'bigint' }),
  sourceFileId: text('source_file_id'),
  sourceSha256: text('source_sha256'),
  contentRevision: bigint('content_revision', { mode: 'bigint' }),
}, table => [
  check('submission_insights_kind_check', sql`${table.kind} IN ('extract', 'summary', 'classification')`),
  foreignKey({ name: 'submission_insights_tenant_id_submission_id_fkey', columns: [table.tenantId, table.submissionId],
    foreignColumns: [submissions.tenantId, submissions.id] }).onDelete('cascade'),
  check('submission_insights_response_revision_check', sql`${table.responseRevision} > 0`),
  check('submission_insights_source_file_id_check', sql`${table.sourceFileId} IS NULL OR ${table.kind} = 'extract'`),
  check('submission_insights_source_sha256_check', sql`${table.sourceSha256} IS NULL OR (${table.sourceFileId} IS NOT NULL AND ${table.sourceSha256} ~ '^[0-9a-f]{64}$')`),
  check('submission_insights_content_revision_check', sql`${table.contentRevision} > 0`),
  index('submission_insights_response_idx').on(table.tenantId, table.submissionId),
  tenantPolicy(table.tenantId),
]).enableRLS()

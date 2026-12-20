import { sql } from 'drizzle-orm'
import { boolean, check, foreignKey, index, integer, primaryKey, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import type { PgTableExtraConfigValue } from 'drizzle-orm/pg-core'
import { forms } from './builder.js'
import { bytea, core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'
import { submissions } from './submissions.js'
import { files } from './uploads.js'
import { workflowRuns } from './workflows.js'

export const documentTemplates = core.table('document_templates', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  formId: text('form_id'),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['auto', 'designed', 'overlay'] }).notNull(),
  currentVersion: integer('current_version').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  archivedAt: timestamptz('archived_at'),
  archiveRevision: integer('archive_revision').notNull().default(0),
}, (table): PgTableExtraConfigValue[] => [
  check('document_templates_id_check', sql`${table.id} ~ '^dt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('document_templates_name_check', sql`btrim(${table.name}) <> ''`),
  check('document_templates_kind_check', sql`${table.kind} IN ('auto', 'designed', 'overlay')`),
  check('document_templates_archive_revision_check', sql`${table.archiveRevision} >= 0`),
  check('document_templates_current_version_check', sql`${table.currentVersion} > 0`),
  unique('document_templates_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'document_templates_form_fkey', columns: [table.tenantId, table.formId], foreignColumns: [forms.tenantId, forms.id] }),
  // PostgreSQL declares this constraint deferred in the core migration.
  foreignKey({ name: 'document_templates_current_version_fkey', columns: [table.tenantId, table.id, table.currentVersion],
    foreignColumns: [documentTemplateVersions.tenantId, documentTemplateVersions.templateId, documentTemplateVersions.version] }),
  index('document_templates_form_idx').on(table.tenantId, table.formId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const documentTemplateVersions = core.table('document_template_versions', {
  tenantId: text('tenant_id').notNull(),
  templateId: text('template_id').notNull(),
  version: integer('version').notNull(),
  definition: jsonObject('definition').notNull(),
  baseFileId: text('base_file_id'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  signingPolicy: jsonObject('signing_policy'),
}, (table): PgTableExtraConfigValue[] => [
  primaryKey({ columns: [table.tenantId, table.templateId, table.version] }),
  check('document_template_versions_version_check', sql`${table.version} > 0`),
  check('document_template_versions_definition_check', sql`jsonb_typeof(${table.definition}) = 'object'`),
  check('document_template_versions_signing_policy_check', sql`${table.signingPolicy} IS NULL OR jsonb_typeof(${table.signingPolicy}) = 'object'`),
  foreignKey({ name: 'document_template_versions_template_fkey', columns: [table.tenantId, table.templateId],
    foreignColumns: [documentTemplates.tenantId, documentTemplates.id] }),
  foreignKey({ name: 'document_template_versions_base_file_fkey', columns: [table.tenantId, table.baseFileId], foreignColumns: [files.tenantId, files.id] }),
  index('document_template_versions_base_file_idx').on(table.tenantId, table.baseFileId).where(sql`${table.baseFileId} IS NOT NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const documentVerificationLocations = core.table('document_verification_locations', {
  verifyCode: text('verify_code').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  documentId: text('document_id').notNull(),
}, table => [
  check('document_verification_locations_verify_code_check', sql`${table.verifyCode} ~ '^[0-9A-HJKMNP-TV-Z]{10}$'`),
  check('document_verification_locations_document_id_check', sql`${table.documentId} ~ '^doc_[0-9A-HJKMNP-TV-Z]{26}$'`),
  unique('document_verification_locations_tenant_id_document_id_key').on(table.tenantId, table.documentId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const documents = core.table('documents', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  submissionId: text('submission_id').notNull(),
  templateId: text('template_id').notNull(),
  templateVersion: integer('template_version').notNull(),
  fileId: text('file_id').notNull(),
  sha256: text('sha256').notNull(),
  verifyCode: text('verify_code').notNull().unique(),
  pdfa: boolean('pdfa').notNull().default(false),
  signed: jsonObject('signed'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  revokedAt: timestamptz('revoked_at'),
}, table => [
  check('documents_id_check', sql`${table.id} ~ '^doc_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('documents_sha256_check', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
  check('documents_verify_code_check', sql`${table.verifyCode} ~ '^[0-9A-HJKMNP-TV-Z]{10}$'`),
  check('documents_signed_check', sql`jsonb_typeof(${table.signed}) = 'object'`),
  check('documents_revoked_at_check', sql`${table.revokedAt} >= ${table.createdAt}`),
  unique('documents_tenant_id_id_key').on(table.tenantId, table.id),
  unique('documents_tenant_id_file_id_key').on(table.tenantId, table.fileId),
  foreignKey({ name: 'documents_submission_fkey', columns: [table.tenantId, table.submissionId],
    foreignColumns: [submissions.tenantId, submissions.id] }),
  foreignKey({ name: 'documents_template_version_fkey', columns: [table.tenantId, table.templateId, table.templateVersion],
    foreignColumns: [documentTemplateVersions.tenantId, documentTemplateVersions.templateId, documentTemplateVersions.version] }),
  foreignKey({ name: 'documents_file_fkey', columns: [table.tenantId, table.fileId], foreignColumns: [files.tenantId, files.id] }),
  index('documents_submission_idx').on(table.tenantId, table.submissionId, table.id),
  index('documents_template_version_idx').on(table.tenantId, table.templateId, table.templateVersion),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const documentBulkJobs = core.table('document_bulk_jobs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  formId: text('form_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  requestedBy: text('requested_by').notNull(),
  requestedByKind: text('requested_by_kind', { enum: ['user', 'apiKey'] }).notNull(),
  requestedAt: timestamptz('requested_at').notNull(),
  merge: boolean('merge').notNull(),
  total: integer('total').notNull(),
  fileId: text('file_id').notNull().unique(),
  status: text('status', { enum: ['queued', 'ready', 'failed'] }).notNull().default('queued'),
  completedAt: timestamptz('completed_at'),
}, table => [
  check('document_bulk_jobs_id_check', sql`${table.id} ~ '^dbt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('document_bulk_jobs_requested_by_kind_check', sql`${table.requestedByKind} IN ('user', 'apiKey')`),
  check('document_bulk_jobs_total_check', sql`${table.total} BETWEEN 1 AND 1000`),
  check('document_bulk_jobs_file_id_check', sql`${table.fileId} ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('document_bulk_jobs_status_check', sql`${table.status} IN ('queued', 'ready', 'failed')`),
  check('document_bulk_jobs_check', sql`(${table.status} = 'queued') = (${table.completedAt} IS NULL)`),
  unique('document_bulk_jobs_tenant_id_id_key').on(table.tenantId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const documentRenderJobs = core.table('document_render_jobs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  submissionId: text('submission_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  revision: text('revision').notNull(),
  templateId: text('template_id').notNull(),
  templateVersion: integer('template_version').notNull(),
  fileId: text('file_id').notNull().unique(),
  requestedBy: text('requested_by').notNull(),
  requestedByKind: text('requested_by_kind', { enum: ['user', 'apiKey', 'respondent'] }).notNull(),
  locale: text('locale').notNull(),
  status: text('status', { enum: ['queued', 'ready', 'failed'] }).notNull().default('queued'),
  requestedAt: timestamptz('requested_at').notNull(),
  completedAt: timestamptz('completed_at'),
  pdfa: boolean('pdfa').notNull().default(false),
  receiptPublic: boolean('receipt_public').notNull().default(false),
  receiptEmailEventId: text('receipt_email_event_id'),
  bulkId: text('bulk_id'),
  bulkPosition: integer('bulk_position'),
  workflowRunId: text('workflow_run_id'),
  workflowTokenId: text('workflow_token_id'),
  workflowStepId: text('workflow_step_id'),
  failureCode: text('failure_code', { enum: ['signing_identity_unavailable'] }),
}, table => [
  check('document_render_jobs_id_check', sql`${table.id} ~ '^doc_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('document_render_jobs_file_id_check', sql`${table.fileId} ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('document_render_jobs_revision_check', sql`${table.revision} ~ '^[1-9][0-9]{0,18}$'`),
  check('document_render_jobs_requested_by_kind_check', sql`${table.requestedByKind} IN ('user', 'apiKey', 'respondent')`),
  unique('document_render_jobs_workflow_token_key').on(table.tenantId, table.workflowRunId, table.workflowTokenId),
  foreignKey({ name: 'document_render_jobs_workflow_fkey', columns: [table.tenantId, table.workflowRunId],
    foreignColumns: [workflowRuns.tenantId, workflowRuns.id] }),
  check('document_render_jobs_workflow_scope_check', sql`(
    ${table.workflowRunId} IS NULL AND ${table.workflowTokenId} IS NULL AND ${table.workflowStepId} IS NULL
  ) OR (
    ${table.workflowRunId} IS NOT NULL AND ${table.workflowTokenId} IS NOT NULL AND ${table.workflowStepId} IS NOT NULL
    AND ${table.requestedByKind} IN ('user','apiKey') AND NOT ${table.receiptPublic} AND ${table.receiptEmailEventId} IS NULL
  )`),
  check('document_render_jobs_receipt_scope_check', sql`(${table.requestedByKind} = 'respondent') = (${table.receiptPublic} OR ${table.receiptEmailEventId} IS NOT NULL)`),
  check('document_render_jobs_receipt_event_check', sql`${table.receiptEmailEventId} IS NULL OR ${table.receiptEmailEventId} ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  uniqueIndex('document_render_jobs_receipt_idx').on(table.tenantId, table.submissionId).where(sql`${table.requestedByKind} = 'respondent'`),
  check('document_render_jobs_status_check', sql`${table.status} IN ('queued', 'ready', 'failed')`),
  check('document_render_jobs_check', sql`(${table.status} = 'queued') = (${table.completedAt} IS NULL)`),
  check('document_render_jobs_failure_code_check', sql`${table.failureCode} IS NULL OR (${table.status} = 'failed' AND ${table.failureCode} = 'signing_identity_unavailable')`),
  foreignKey({ name: 'document_render_jobs_template_fkey', columns: [table.tenantId, table.templateId, table.templateVersion],
    foreignColumns: [documentTemplateVersions.tenantId, documentTemplateVersions.templateId, documentTemplateVersions.version] }),
  foreignKey({ name: 'document_render_jobs_bulk_fkey', columns: [table.tenantId, table.bulkId],
    foreignColumns: [documentBulkJobs.tenantId, documentBulkJobs.id] }),
  check('document_render_jobs_bulk_position_check', sql`(${table.bulkId} IS NULL AND ${table.bulkPosition} IS NULL)
    OR (${table.bulkId} IS NOT NULL AND ${table.bulkPosition} IS NOT NULL AND ${table.bulkPosition} BETWEEN 1 AND 1000
      AND ${table.requestedByKind} IN ('user', 'apiKey'))`),
  uniqueIndex('document_render_jobs_bulk_position_idx').on(table.tenantId, table.bulkId, table.bulkPosition).where(sql`${table.bulkId} IS NOT NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const documentPreviewJobs = core.table('document_preview_jobs', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  id: uuid('id').notNull(),
  status: text('status', { enum: ['queued', 'running', 'ready', 'failed'] }).notNull().default('queued'),
  input: bytea('input'),
  inputVersion: integer('input_version'),
  output: bytea('output'),
  outputVersion: integer('output_version'),
  expiresAt: timestamptz('expires_at').notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.id] }),
  check('document_preview_jobs_status_check', sql`${table.status} IN ('queued', 'running', 'ready', 'failed')`),
  check('document_preview_jobs_check', sql`(${table.status} IN ('queued', 'running')) = (${table.input} IS NOT NULL AND ${table.inputVersion} IS NOT NULL)`),
  check('document_preview_jobs_check1', sql`(${table.status} = 'ready') = (${table.output} IS NOT NULL AND ${table.outputVersion} IS NOT NULL)`),
  index('document_preview_jobs_expiry').on(table.expiresAt, table.tenantId, table.id),
  index('document_preview_jobs_queued').on(table.expiresAt, table.tenantId, table.id).where(sql`${table.status} = 'queued'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

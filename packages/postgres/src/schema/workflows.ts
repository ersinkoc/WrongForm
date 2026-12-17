import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, integer, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import type { PgTableExtraConfigValue } from 'drizzle-orm/pg-core'
import { forms } from './builder.js'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const workflowActionLocations = core.table('workflow_action_locations', {
  routeDigest: text('route_digest').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
}, table => [
  check('workflow_action_locations_route_digest_check', sql`${table.routeDigest} ~ '^[0-9a-f]{64}$'`),
  index('workflow_action_locations_tenant_idx').on(table.tenantId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflows = core.table('workflows', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  name: text('name').notNull(),
  status: text('status', { enum: ['draft', 'published', 'archived'] }).notNull().default('draft'),
  currentVersion: integer('current_version'),
  draft: jsonObject('draft').notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
}, (table): PgTableExtraConfigValue[] => [
  check('workflows_name_check', sql`length(btrim(${table.name})) > 0`),
  check('workflows_status_check', sql`${table.status} IN ('draft', 'published', 'archived')`),
  check('workflows_draft_check', sql`jsonb_typeof(${table.draft}) = 'object'`),
  check('workflows_revision_check', sql`${table.revision} > 0`),
  check('workflows_check', sql`${table.status} <> 'published' OR ${table.currentVersion} IS NOT NULL`),
  unique('workflows_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'workflows_tenant_id_form_id_fkey', columns: [table.tenantId, table.formId], foreignColumns: [forms.tenantId, forms.id] }),
  foreignKey({ name: 'workflow_current_version', columns: [table.tenantId, table.id, table.currentVersion],
    foreignColumns: [workflowVersions.tenantId, workflowVersions.workflowId, workflowVersions.version] }),
  index('workflow_forms_idx').on(table.tenantId, table.formId, table.status),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowVersions = core.table('workflow_versions', {
  tenantId: text('tenant_id').notNull(),
  workflowId: text('workflow_id').notNull(),
  version: integer('version').notNull(),
  definition: jsonObject('definition').notNull(),
  publishedBy: text('published_by').notNull(),
  publishedAt: timestamptz('published_at').notNull().default(sql`statement_timestamp()`),
  scriptLock: jsonObject('script_lock').notNull().default({}),
}, (table): PgTableExtraConfigValue[] => [
  check('workflow_versions_version_check', sql`${table.version} > 0`),
  check('workflow_versions_definition_check', sql`jsonb_typeof(${table.definition}) = 'object'`),
  check('workflow_versions_script_lock_check', sql`jsonb_typeof(${table.scriptLock}) = 'object'`),
  primaryKey({ columns: [table.tenantId, table.workflowId, table.version] }),
  foreignKey({ name: 'workflow_versions_tenant_id_workflow_id_fkey', columns: [table.tenantId, table.workflowId],
    foreignColumns: [workflows.tenantId, workflows.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowRuns = core.table('workflow_runs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  workflowId: text('workflow_id').notNull(),
  workflowVersion: integer('workflow_version').notNull(),
  submissionId: text('submission_id').notNull(),
  triggerKey: text('trigger_key').notNull(),
  status: text('status', { enum: ['running', 'waiting', 'completed', 'cancelled', 'failed'] }).notNull(),
  state: jsonObject('state').notNull(),
  startedAt: timestamptz('started_at').notNull().default(sql`statement_timestamp()`),
  completedAt: timestamptz('completed_at'),
  stepStartedAt: jsonObject('step_started_at').notNull().default(sql`'{}'::jsonb`),
}, table => [
  check('workflow_runs_trigger_key_check', sql`length(${table.triggerKey}) > 0`),
  check('workflow_runs_status_check', sql`${table.status} IN ('running', 'waiting', 'completed', 'cancelled', 'failed')`),
  check('workflow_runs_step_started_at_check', sql`jsonb_typeof(${table.stepStartedAt}) = 'object'`),
  check('workflow_runs_state_check', sql`jsonb_typeof(${table.state}) = 'object'`),
  unique('workflow_runs_tenant_id_id_key').on(table.tenantId, table.id),
  unique('workflow_runs_tenant_id_workflow_id_trigger_key_key').on(table.tenantId, table.workflowId, table.triggerKey),
  foreignKey({ name: 'workflow_runs_tenant_id_workflow_id_workflow_version_fkey', columns: [table.tenantId, table.workflowId, table.workflowVersion],
    foreignColumns: [workflowVersions.tenantId, workflowVersions.workflowId, workflowVersions.version] }),
  index('workflow_runs_analytics_idx').on(table.tenantId, table.workflowId, table.workflowVersion, table.completedAt),
  index('workflow_runs_submission_idx').on(table.tenantId, table.submissionId, table.startedAt),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowTasks = core.table('workflow_tasks', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  runId: text('run_id').notNull(),
  tokenId: text('token_id').notNull(),
  stepId: text('step_id').notNull(),
  kind: text('kind', { enum: ['approval', 'review', 'task'] }).notNull(),
  assigneeType: text('assignee_type', { enum: ['user', 'role', 'email'] }).notNull(),
  assigneeId: text('assignee_id').notNull(),
  status: text('status', { enum: ['open', 'completed', 'cancelled', 'expired', 'escalated'] }).notNull().default('open'),
  spec: jsonObject('spec').notNull(),
  decision: text('decision'),
  comment: text('comment'),
  dueAt: timestamptz('due_at'),
  remindedAt: timestamptz('reminded_at'),
  actionTokenHash: text('action_token_hash').unique(),
  completedBy: text('completed_by'),
  completedAt: timestamptz('completed_at'),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  actionTokenExpiresAt: timestamptz('action_token_expires_at'),
  actionAuthorizationNonce: text('action_authorization_nonce'),
  actionAuthorizationDigest: text('action_authorization_digest'),
  actionAuthorizationExpiresAt: timestamptz('action_authorization_expires_at'),
}, table => [
  unique('workflow_tasks_tenant_id_id_key').on(table.tenantId, table.id),
  check('workflow_tasks_action_link_scope_check', sql`${table.actionTokenExpiresAt} IS NULL OR (
    ${table.actionTokenHash} IS NOT NULL AND ${table.actionTokenHash} ~ '^[0-9a-f]{64}$'
    AND ${table.kind} = 'approval' AND ${table.assigneeType} = 'email'
  )`),
  check('workflow_action_authorization_check', sql`
    (${table.actionAuthorizationNonce} IS NULL AND ${table.actionAuthorizationDigest} IS NULL AND ${table.actionAuthorizationExpiresAt} IS NULL)
    OR (${table.kind} = 'approval' AND ${table.assigneeType} = 'email' AND ${table.actionTokenExpiresAt} IS NOT NULL
      AND ${table.actionAuthorizationNonce} IS NOT NULL AND ${table.actionAuthorizationNonce} ~ '^[A-Za-z0-9_-]{43}$'
      AND ${table.actionAuthorizationDigest} IS NOT NULL AND ${table.actionAuthorizationDigest} ~ '^[0-9a-f]{64}$'
      AND ${table.actionAuthorizationExpiresAt} IS NOT NULL AND ${table.actionAuthorizationExpiresAt} <= ${table.actionTokenExpiresAt})`),
  check('workflow_tasks_kind_check', sql`${table.kind} IN ('approval', 'review', 'task')`),
  check('workflow_tasks_assignee_type_check', sql`${table.assigneeType} IN ('user', 'role', 'email')`),
  check('workflow_tasks_status_check', sql`${table.status} IN ('open', 'completed', 'cancelled', 'expired', 'escalated')`),
  check('workflow_tasks_spec_check', sql`jsonb_typeof(${table.spec}) = 'object'`),
  foreignKey({ name: 'workflow_tasks_tenant_id_run_id_fkey', columns: [table.tenantId, table.runId], foreignColumns: [workflowRuns.tenantId, workflowRuns.id] }),
  index('workflow_tasks_run_idx').on(table.tenantId, table.runId, table.tokenId),
  index('workflow_tasks_assignee_idx').on(table.tenantId, table.assigneeType, table.assigneeId, table.status),
  index('workflow_tasks_due_idx').on(table.status, table.dueAt).where(sql`${table.dueAt} IS NOT NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowWaits = core.table('workflow_waits', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  runId: text('run_id').notNull(),
  tokenId: text('token_id').notNull(),
  eventType: text('event_type').notNull(),
  closedAt: timestamptz('closed_at'),
  subjectId: text('subject_id'),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
}, table => [
  unique().on(table.tenantId, table.runId, table.tokenId, table.eventType, table.subjectId).nullsNotDistinct(),
  foreignKey({ name: 'workflow_waits_tenant_id_run_id_fkey', columns: [table.tenantId, table.runId], foreignColumns: [workflowRuns.tenantId, workflowRuns.id] }),
  index('workflow_waits_event_idx').on(table.tenantId, table.eventType, table.subjectId).where(sql`${table.closedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowRunInputs = core.table('workflow_run_inputs', {
  ordinal: bigint('ordinal', { mode: 'bigint' }).generatedAlwaysAsIdentity().unique(),
  tenantId: text('tenant_id').notNull(),
  runId: text('run_id').notNull(),
  inputKey: text('input_key').notNull(),
  input: jsonObject('input').notNull(),
  processedAt: timestamptz('processed_at'),
}, table => [
  check('workflow_run_inputs_input_check', sql`jsonb_typeof(${table.input}) = 'object'`),
  primaryKey({ columns: [table.tenantId, table.runId, table.inputKey] }),
  foreignKey({ name: 'workflow_run_inputs_tenant_id_run_id_fkey', columns: [table.tenantId, table.runId], foreignColumns: [workflowRuns.tenantId, workflowRuns.id] }),
  index('workflow_inputs_pending_idx').on(table.tenantId, table.runId, table.ordinal).where(sql`${table.processedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowWebhookRequests = core.table('workflow_webhook_requests', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  runId: text('run_id').notNull(),
  tokenId: text('token_id').notNull(),
  webhookId: text('webhook_id').notNull(),
  targetHash: text('target_hash').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  contentRevision: bigint('content_revision', { mode: 'bigint' }),
}, table => [
  unique().on(table.tenantId, table.runId, table.tokenId),
  check('workflow_webhook_requests_target_hash_check', sql`${table.targetHash} ~ '^[0-9a-f]{64}$'`),
  foreignKey({ name: 'workflow_webhook_requests_tenant_id_run_id_fkey', columns: [table.tenantId, table.runId], foreignColumns: [workflowRuns.tenantId, workflowRuns.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowClassificationRequests = core.table('workflow_classification_requests', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  runId: text('run_id').notNull(),
  tokenId: text('token_id').notNull(),
  contentRevision: bigint('content_revision', { mode: 'bigint' }).notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
}, table => [
  unique().on(table.tenantId, table.runId, table.tokenId),
  check('workflow_classification_requests_content_revision_check', sql`${table.contentRevision} > 0`),
  foreignKey({ name: 'workflow_classification_requests_tenant_id_run_id_fkey', columns: [table.tenantId, table.runId], foreignColumns: [workflowRuns.tenantId, workflowRuns.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

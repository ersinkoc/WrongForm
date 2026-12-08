import { sql } from 'drizzle-orm'
import { check, foreignKey, index, text, unique } from 'drizzle-orm/pg-core'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'
import { tenantUserReferences } from './tenant-user-references.js'

export const notifications = core.table('notifications', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  userId: text('user_id').notNull(),
  kind: text('kind', { enum: ['task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'note_mentioned', 'workflow_notice'] }).notNull(),
  sourceEventId: text('source_event_id').notNull(),
  data: jsonObject('data').notNull(),
  readAt: timestamptz('read_at'),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
}, table => [
  foreignKey({ name: 'notifications_recipient_fkey', columns: [table.tenantId, table.userId],
    foreignColumns: [tenantUserReferences.tenantId, tenantUserReferences.userId] }),
  check('notifications_kind_check', sql`${table.kind} IN ('task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'note_mentioned', 'workflow_notice')`),
  check('notifications_data_check', sql`jsonb_typeof(${table.data}) = 'object'`),
  unique('notifications_tenant_id_user_id_source_event_id_key').on(table.tenantId, table.userId, table.sourceEventId),
  index('notifications_inbox_idx').on(table.tenantId, table.userId, table.createdAt.desc(), table.id.desc()),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowEmailDigests = core.table('workflow_email_digests', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  userId: text('user_id').notNull(),
  dueAt: timestamptz('due_at').notNull(),
  requestedAt: timestamptz('requested_at'),
}, table => [
  foreignKey({ name: 'workflow_email_digests_recipient_fkey', columns: [table.tenantId, table.userId],
    foreignColumns: [tenantUserReferences.tenantId, tenantUserReferences.userId] }),
  unique().on(table.tenantId, table.id),
  unique().on(table.tenantId, table.userId, table.dueAt),
  index('workflow_email_digests_due_idx').on(table.dueAt, table.id).where(sql`${table.requestedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const workflowEmailDigestItems = core.table('workflow_email_digest_items', {
  sourceEventId: text('source_event_id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  digestId: text('digest_id').notNull(),
  notice: text('notice', { enum: ['task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'workflow_notice'] }).notNull(),
  subjectId: text('subject_id').notNull(),
}, table => [
  foreignKey({ name: 'workflow_email_digest_items_tenant_id_digest_id_fkey', columns: [table.tenantId, table.digestId],
    foreignColumns: [workflowEmailDigests.tenantId, workflowEmailDigests.id] }),
  check('workflow_email_digest_items_notice_check', sql`${table.notice} IN ('task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'workflow_notice')`),
  index('workflow_email_digest_items_digest_idx').on(table.tenantId, table.digestId),
  tenantPolicy(table.tenantId),
]).enableRLS()

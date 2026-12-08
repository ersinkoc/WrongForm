import { sql } from 'drizzle-orm'
import { check, index, text, unique } from 'drizzle-orm/pg-core'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { tenants, users } from './identity.js'

export const notifications = core.table('notifications', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  userId: text('user_id').notNull().references(() => users.id),
  kind: text('kind', { enum: ['task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'note_mentioned'] }).notNull(),
  sourceEventId: text('source_event_id').notNull(),
  data: jsonObject('data').notNull(),
  readAt: timestamptz('read_at'),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
}, table => [
  check('notifications_kind_check', sql`${table.kind} IN ('task_assigned', 'task_reminded', 'task_reassigned', 'task_escalated', 'run_failed', 'note_mentioned')`),
  check('notifications_data_check', sql`jsonb_typeof(${table.data}) = 'object'`),
  unique('notifications_tenant_id_user_id_source_event_id_key').on(table.tenantId, table.userId, table.sourceEventId),
  index('notifications_inbox_idx').on(table.tenantId, table.userId, table.createdAt.desc(), table.id.desc()),
  tenantPolicy(table.tenantId),
]).enableRLS()

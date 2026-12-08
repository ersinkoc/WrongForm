import { sql } from 'drizzle-orm'
import { boolean, check, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'

export const outboxEventKeys = core.table('outbox_event_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  occurredAt: timestamptz('occurred_at').notNull(),
}, table => [tenantPolicy(table.tenantId)]).enableRLS()

export const outboxPartitionState = core.table('outbox_partition_state', {
  singleton: boolean('singleton').primaryKey(),
  sourceOid: text('source_oid').notNull(),
  shadowOid: text('shadow_oid').notNull(),
  lastEventId: text('last_event_id'),
  copyComplete: boolean('copy_complete').notNull().default(false),
  startedAt: timestamptz('started_at').notNull().defaultNow(),
}, table => [check('outbox_partition_state_singleton_check', sql`${table.singleton}`)])

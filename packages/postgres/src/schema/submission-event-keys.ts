import { sql } from 'drizzle-orm'
import { boolean, check, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'

export const submissionEventKeys = core.table('submission_event_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  createdAt: timestamptz('created_at').notNull(),
}, table => [
  check('submission_event_keys_id_check', sql`${table.id} ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  unique('submission_event_keys_tenant_id_id_created_at_key').on(table.tenantId, table.id, table.createdAt),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const submissionEventPartitionState = core.table('submission_event_partition_state', {
  singleton: boolean('singleton').primaryKey(),
  sourceOid: text('source_oid').notNull(),
  shadowOid: text('shadow_oid').notNull(),
  lastEventId: text('last_event_id'),
  copyComplete: boolean('copy_complete').notNull().default(false),
  startedAt: timestamptz('started_at').notNull().defaultNow(),
}, table => [check('submission_event_partition_state_singleton_check', sql`${table.singleton}`)])

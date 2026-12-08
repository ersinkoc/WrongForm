import { sql } from 'drizzle-orm'
import { bigint, boolean, check, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'

export const auditLogEventKeys = core.table('audit_log_event_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  seq: bigint('seq', { mode: 'bigint' }).notNull(),
  occurredAt: timestamptz('occurred_at').notNull(),
  sourceEventId: text('source_event_id'),
}, table => [
  unique('audit_log_event_keys_tenant_id_seq_key').on(table.tenantId, table.seq).nullsNotDistinct(),
  unique('audit_log_event_keys_source_event_id_key').on(table.sourceEventId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const auditPartitionState = core.table('audit_partition_state', {
  singleton: boolean('singleton').primaryKey(),
  sourceOid: text('source_oid').notNull(),
  shadowOid: text('shadow_oid').notNull(),
  lastEventId: text('last_event_id'),
  copyComplete: boolean('copy_complete').notNull().default(false),
  startedAt: timestamptz('started_at').notNull().defaultNow(),
}, table => [check('audit_partition_state_singleton_check', sql`${table.singleton}`)])

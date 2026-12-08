import { bigint, text, unique } from 'drizzle-orm/pg-core'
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

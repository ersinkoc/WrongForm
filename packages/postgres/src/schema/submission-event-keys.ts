import { sql } from 'drizzle-orm'
import { check, text, unique } from 'drizzle-orm/pg-core'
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

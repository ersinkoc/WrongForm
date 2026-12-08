import { text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'

export const outboxEventKeys = core.table('outbox_event_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  occurredAt: timestamptz('occurred_at').notNull(),
}, table => [tenantPolicy(table.tenantId)]).enableRLS()

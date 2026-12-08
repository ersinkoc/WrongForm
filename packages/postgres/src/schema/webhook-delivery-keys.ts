import { sql } from 'drizzle-orm'
import { check, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'

export const webhookDeliveryKeys = core.table('webhook_delivery_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  webhookId: text('webhook_id').notNull(),
  eventId: text('event_id').notNull(),
  createdAt: timestamptz('created_at').notNull(),
  replayOf: text('replay_of'),
}, table => [
  check('webhook_delivery_keys_id_check', sql`${table.id} ~ '^dlv_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhook_delivery_keys_event_id_check', sql`${table.eventId} ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  unique('webhook_delivery_keys_tenant_id_id_key').on(table.tenantId, table.id),
  uniqueIndex('webhook_delivery_keys_initial_event_idx').on(table.tenantId, table.webhookId, table.eventId).where(sql`${table.replayOf} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

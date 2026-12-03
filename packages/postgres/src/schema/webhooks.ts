import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const webhooks = core.table('webhooks', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  name: text('name').notNull(),
  url: text('url').notNull(),
  events: text('events').array().notNull(),
  formIds: text('form_ids').array(),
  status: text('status').notNull().default('paused'),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
}, table => [
  check('webhooks_id_check', sql`${table.id} ~ '^whk_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhooks_name_check', sql`char_length(btrim(${table.name})) BETWEEN 1 AND 120`),
  check('webhooks_url_check', sql`${table.url} LIKE 'https://%' AND char_length(${table.url}) <= 2048`),
  check('webhooks_events_check', sql`cardinality(${table.events}) BETWEEN 1 AND 16`),
  check('webhooks_form_ids_check', sql`${table.formIds} IS NULL OR cardinality(${table.formIds}) BETWEEN 1 AND 100`),
  check('webhooks_status_check', sql`${table.status} IN ('active', 'paused', 'disabled', 'archived')`),
  check('webhooks_revision_check', sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  unique('webhooks_tenant_id_id_key').on(table.tenantId, table.id),
  index('webhooks_visible_idx').on(table.tenantId, table.id).where(sql`${table.status} <> 'archived'`),
  index('webhooks_archived_idx').on(table.tenantId, table.id).where(sql`${table.status} = 'archived'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const webhookDeliveries = core.table('webhook_deliveries', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  webhookId: text('webhook_id').notNull(),
  eventId: text('event_id').notNull(),
  eventType: text('event_type').notNull(),
  formId: text('form_id'),
  targetHash: text('target_hash').notNull(),
  payload: text('payload').notNull(),
  status: text('status').notNull().default('pending'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  check('webhook_deliveries_id_check', sql`${table.id} ~ '^dlv_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhook_deliveries_event_id_check', sql`${table.eventId} ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhook_deliveries_event_type_check', sql`${table.eventType} <> ''`),
  check('webhook_deliveries_form_id_check', sql`${table.formId} ~ '^frm_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhook_deliveries_target_hash_check', sql`${table.targetHash} ~ '^[0-9a-f]{64}$'`),
  check('webhook_deliveries_payload_check', sql`octet_length(${table.payload}) <= 1048576 AND jsonb_typeof(${table.payload}::jsonb) = 'object'`),
  check('webhook_deliveries_status_check', sql`${table.status} IN ('pending', 'succeeded', 'failed', 'dead', 'cancelled')`),
  unique('webhook_deliveries_tenant_id_webhook_id_event_id_key').on(table.tenantId, table.webhookId, table.eventId),
  foreignKey({ name: 'webhook_deliveries_endpoint_fkey', columns: [table.tenantId, table.webhookId],
    foreignColumns: [webhooks.tenantId, webhooks.id] }),
  index('webhook_deliveries_pending_idx').on(table.tenantId, table.createdAt, table.id).where(sql`${table.status} = 'pending'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

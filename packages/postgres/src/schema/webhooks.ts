import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, integer, primaryKey, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'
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
  deadStreak: integer('dead_streak').notNull().default(0),
}, table => [
  check('webhooks_id_check', sql`${table.id} ~ '^whk_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhooks_name_check', sql`char_length(btrim(${table.name})) BETWEEN 1 AND 120`),
  check('webhooks_url_check', sql`${table.url} LIKE 'https://%' AND char_length(${table.url}) <= 2048`),
  check('webhooks_events_check', sql`cardinality(${table.events}) BETWEEN 1 AND 16`),
  check('webhooks_form_ids_check', sql`${table.formIds} IS NULL OR cardinality(${table.formIds}) BETWEEN 1 AND 100`),
  check('webhooks_status_check', sql`${table.status} IN ('active', 'paused', 'disabled', 'archived')`),
  check('webhooks_revision_check', sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  check('webhooks_dead_streak_check', sql`${table.deadStreak} BETWEEN 0 AND 10`),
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
  attemptCount: integer('attempt_count').notNull().default(0),
  preparedPayload: text('prepared_payload'),
  nextAttemptAt: timestamptz('next_attempt_at').defaultNow(),
  enqueuedAt: timestamptz('enqueued_at'),
  replayOf: text('replay_of'),
}, table => [
  check('webhook_deliveries_id_check', sql`${table.id} ~ '^dlv_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhook_deliveries_event_id_check', sql`${table.eventId} ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhook_deliveries_event_type_check', sql`${table.eventType} <> ''`),
  check('webhook_deliveries_form_id_check', sql`${table.formId} ~ '^frm_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('webhook_deliveries_target_hash_check', sql`${table.targetHash} ~ '^[0-9a-f]{64}$'`),
  check('webhook_deliveries_payload_check', sql`octet_length(${table.payload}) <= 1048576 AND jsonb_typeof(${table.payload}::jsonb) = 'object'`),
  check('webhook_deliveries_status_check', sql`${table.status} IN ('pending', 'succeeded', 'failed', 'dead', 'cancelled')`),
  check('webhook_deliveries_attempt_count_check', sql`${table.attemptCount} BETWEEN 0 AND 10`),
  check('webhook_deliveries_prepared_payload_check', sql`octet_length(${table.preparedPayload}) <= 1048576 AND jsonb_typeof(${table.preparedPayload}::jsonb) = 'object'`),
  check('webhook_delivery_retry_state', sql`(${table.status} IN ('pending', 'failed')) = (${table.nextAttemptAt} IS NOT NULL)`),
  uniqueIndex('webhook_deliveries_initial_event_idx').on(table.tenantId, table.webhookId, table.eventId).where(sql`${table.replayOf} IS NULL`),
  unique('webhook_deliveries_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'webhook_deliveries_endpoint_fkey', columns: [table.tenantId, table.webhookId],
    foreignColumns: [webhooks.tenantId, webhooks.id] }),
  foreignKey({ name: 'webhook_deliveries_source_fkey', columns: [table.tenantId, table.replayOf], foreignColumns: [table.tenantId, table.id] }),
  index('webhook_deliveries_pending_idx').on(table.tenantId, table.createdAt, table.id).where(sql`${table.status} = 'pending'`),
  index('webhook_deliveries_due_idx').on(table.nextAttemptAt, table.id).where(sql`${table.status} IN ('pending', 'failed')`),
  index('webhook_deliveries_endpoint_history_idx').on(table.tenantId, table.webhookId, table.id.desc()),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const webhookDeliveryAttempts = core.table('webhook_delivery_attempts', {
  tenantId: text('tenant_id').notNull(),
  deliveryId: text('delivery_id').notNull(),
  attempt: integer('attempt').notNull(),
  outcome: text('outcome').notNull(),
  statusCode: integer('status_code'),
  elapsedMs: integer('elapsed_ms').notNull(),
  startedAt: timestamptz('started_at').notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.deliveryId, table.attempt] }),
  foreignKey({ name: 'webhook_attempts_delivery_fkey', columns: [table.tenantId, table.deliveryId],
    foreignColumns: [webhookDeliveries.tenantId, webhookDeliveries.id] }),
  check('webhook_delivery_attempts_attempt_check', sql`${table.attempt} BETWEEN 1 AND 10`),
  check('webhook_delivery_attempts_outcome_check', sql`${table.outcome} IN ('succeeded', 'http_error', 'network_error', 'secret_unavailable')`),
  check('webhook_delivery_attempts_status_code_check', sql`${table.statusCode} BETWEEN 100 AND 599`),
  check('webhook_delivery_attempts_elapsed_ms_check', sql`${table.elapsedMs} >= 0`),
  check('webhook_attempts_outcome_status', sql`
    (${table.outcome} = 'succeeded' AND ${table.statusCode} IS NOT NULL AND ${table.statusCode} BETWEEN 200 AND 299)
    OR (${table.outcome} = 'http_error' AND ${table.statusCode} IS NOT NULL AND ${table.statusCode} NOT BETWEEN 200 AND 299)
    OR (${table.outcome} IN ('network_error', 'secret_unavailable') AND ${table.statusCode} IS NULL)
  `),
  tenantPolicy(table.tenantId),
]).enableRLS()

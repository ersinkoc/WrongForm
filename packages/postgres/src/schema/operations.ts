import { sql } from 'drizzle-orm'
import { bigint, boolean, check, index, inet, integer, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'

export const installationSettings = core.table('installation_settings', {
  singleton: boolean('singleton').primaryKey().default(true),
  publicUrl: text('public_url').notNull(),
}, table => [check('installation_settings_singleton_check', sql`${table.singleton}`)])

export const rateLimitBuckets = core.table('rate_limit_buckets', {
  key: text('key').notNull(),
  windowStart: timestamptz('window_start').notNull(),
  count: integer('count').notNull(),
}, table => [primaryKey({ name: 'rate_limit_buckets_pkey', columns: [table.key, table.windowStart] })])

export const platformCreationRequests = core.table('platform_creation_requests', {
  actorId: text('actor_id').notNull(),
  operation: text('operation').notNull(),
  keyHash: text('key_hash').notNull(),
  requestHash: text('request_hash').notNull(),
  response: jsonObject('response'),
  expiresAt: timestamptz('expires_at').notNull(),
}, table => [
  primaryKey({ name: 'platform_creation_requests_pkey', columns: [table.actorId, table.operation, table.keyHash] }),
  index('platform_creation_requests_expiry_idx').on(table.expiresAt),
])

export const tenantCreationRequests = core.table('tenant_creation_requests', {
  tenantId: text('tenant_id').notNull(),
  actorId: text('actor_id').notNull(),
  operation: text('operation').notNull(),
  keyHash: text('key_hash').notNull(),
  requestHash: text('request_hash').notNull(),
  response: jsonObject('response'),
  expiresAt: timestamptz('expires_at').notNull(),
}, table => [
  primaryKey({ name: 'tenant_creation_requests_pkey', columns: [table.tenantId, table.actorId, table.operation, table.keyHash] }),
  index('tenant_creation_requests_expiry_idx').on(table.tenantId, table.expiresAt),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const auditSeq = core.table('audit_seq', {
  tenantKey: text('tenant_key').primaryKey(),
  lastSeq: bigint('last_seq', { mode: 'bigint' }).notNull(),
}, table => [tenantPolicy(table.tenantKey)]).enableRLS()

export const outbox = core.table('outbox', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  type: text('type').notNull(),
  version: integer('version').notNull(),
  payload: jsonObject('payload').notNull(),
  occurredAt: timestamptz('occurred_at').notNull().defaultNow(),
  dispatchedAt: timestamptz('dispatched_at'),
}, table => [
  index('outbox_pending_occurred_idx').on(table.occurredAt).where(sql`${table.dispatchedAt} IS NULL`),
  index('outbox_submission_notification_idx').on(table.tenantId, sql`(${table.payload}->'subject'->>'id')`, table.type)
    .where(sql`${table.type} IN ('submission.created', 'core.notify_team_requested', 'core.notify_team_completed', 'core.notify_receipt_completed')`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const outboxEventKeys = core.table('outbox_event_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  occurredAt: timestamptz('occurred_at').notNull(),
}, table => [tenantPolicy(table.tenantId)]).enableRLS()

export const eventConsumptions = core.table('event_consumptions', {
  consumer: text('consumer').notNull(),
  eventId: text('event_id').notNull(),
  processedAt: timestamptz('processed_at').notNull().defaultNow(),
  tenantId: text('tenant_id'),
}, table => [
  primaryKey({ name: 'event_consumptions_pkey', columns: [table.consumer, table.eventId] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const eventDeliveries = core.table('event_deliveries', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  consumer: text('consumer').notNull(),
  eventId: text('event_id').notNull(),
  generation: integer('generation').notNull(),
  attempt: integer('attempt').notNull(),
  status: text('status', { enum: ['queued', 'retry_wait', 'dead', 'finished'] }).notNull(),
  nextAttemptAt: timestamptz('next_attempt_at'),
  event: jsonObject('event'),
}, table => [
  unique('event_deliveries_consumer_event_id_key').on(table.consumer, table.eventId),
  check('event_deliveries_generation_check', sql`${table.generation} >= 0`),
  check('event_deliveries_attempt_check', sql`${table.attempt} BETWEEN 1 AND 10`),
  check('event_deliveries_status_check', sql`${table.status} IN ('queued', 'retry_wait', 'dead', 'finished')`),
  check('event_deliveries_check', sql`(${table.status} = 'retry_wait') = (${table.nextAttemptAt} IS NOT NULL)`),
  check('event_deliveries_check1', sql`(${table.status} = 'finished') = (${table.event} IS NULL)`),
  index('event_deliveries_due_idx').on(table.nextAttemptAt, table.id).where(sql`${table.status} = 'retry_wait'`),
  index('event_deliveries_dead_idx').on(table.id).where(sql`${table.status} = 'dead'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const auditLog = core.table('audit_log', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  seq: bigint('seq', { mode: 'bigint' }).notNull(),
  occurredAt: timestamptz('occurred_at').notNull(),
  actor: jsonObject('actor').notNull(),
  action: text('action').notNull(),
  subjectType: text('subject_type').notNull(),
  subjectId: text('subject_id'),
  data: jsonObject('data').notNull().default({}),
  ip: inet('ip'),
  prevHash: text('prev_hash'),
  hash: text('hash'),
  sourceEventId: text('source_event_id').unique('audit_log_source_event_id_key'),
}, table => [
  unique('audit_log_tenant_id_seq_key').on(table.tenantId, table.seq).nullsNotDistinct(),
  index('audit_log_tenant_occurred_idx').on(table.tenantId, table.occurredAt.desc()),
  index('audit_log_tenant_subject_idx').on(table.tenantId, table.subjectType, table.subjectId),
  tenantPolicy(table.tenantId),
]).enableRLS()

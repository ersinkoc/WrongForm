import { sql } from 'drizzle-orm'
import { bigint, boolean, check, index, integer, jsonb, primaryKey, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const usageCounters = core.table('usage_counters', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  period: text('period').notNull(),
  metric: text('metric').notNull(),
  value: bigint('value', { mode: 'bigint' }).notNull(),
}, table => [
  primaryKey({ name: 'usage_counters_pkey', columns: [table.tenantId, table.period, table.metric] }),
  check('usage_counters_period_check', sql`${table.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check('usage_counters_value_check', sql`${table.value} >= 0`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const aiUsage = core.table('ai_usage', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  jobId: text('job_id'),
  feature: text('feature').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  requestId: text('request_id').notNull(),
  period: text('period').notNull(),
  reservedInputTokens: integer('reserved_input_tokens').notNull(),
  reservedOutputTokens: integer('reserved_output_tokens').notNull(),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  costMicros: bigint('cost_micros', { mode: 'bigint' }).notNull().default(0n),
  status: text('status', { enum: ['reserved', 'completed', 'failed', 'cancelled'] }).notNull().default('reserved'),
  usageReported: boolean('usage_reported').notNull().default(false),
  priced: boolean('priced').notNull().default(false),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  settledAt: timestamptz('settled_at'),
  usesTenantKey: boolean('uses_tenant_key').notNull().default(false),
  quotaExempt: boolean('quota_exempt').notNull().default(false),
}, table => [
  check('ai_usage_period_check', sql`${table.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check('ai_usage_reserved_input_tokens_check', sql`${table.reservedInputTokens} >= 0`),
  check('ai_usage_reserved_output_tokens_check', sql`${table.reservedOutputTokens} >= 0`),
  check('ai_usage_input_tokens_check', sql`${table.inputTokens} >= 0`),
  check('ai_usage_output_tokens_check', sql`${table.outputTokens} >= 0`),
  check('ai_usage_cost_micros_check', sql`${table.costMicros} >= 0`),
  check('ai_usage_status_check', sql`${table.status} IN ('reserved', 'completed', 'failed', 'cancelled')`),
  check('ai_usage_quota_key_check', sql`NOT ${table.quotaExempt} OR ${table.usesTenantKey}`),
  index('ai_usage_tenant_period_idx').on(table.tenantId, table.period, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const aiPricing = core.table('ai_pricing', {
  singleton: boolean('singleton').primaryKey().default(true),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  overrides: jsonb('overrides').notNull().default([]),
}, table => [
  check('ai_pricing_singleton_check', sql`${table.singleton}`),
  check('ai_pricing_revision_check', sql`${table.revision} > 0`),
  check('ai_pricing_overrides_check', sql`jsonb_typeof(${table.overrides}) = 'array' AND jsonb_array_length(${table.overrides}) <= 250`),
])

import { sql } from 'drizzle-orm'
import { bigint, boolean, check, foreignKey, index, integer, jsonb, primaryKey, text, unique } from 'drizzle-orm/pg-core'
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

export const aiJobs = core.table('ai_jobs', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  feature: text('feature').notNull(),
  requestId: text('request_id').notNull(),
  provider: text('provider').notNull(),
  model: text('model').notNull(),
  promptId: text('prompt_id'),
  promptVersion: integer('prompt_version'),
  status: text('status', { enum: ['reserved', 'completed', 'failed', 'cancelled'] }).notNull().default('reserved'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  completedAt: timestamptz('completed_at'),
}, table => [
  check('ai_jobs_id_check', sql`${table.id} ~ '^aij_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('ai_jobs_status_check', sql`${table.status} IN ('reserved', 'completed', 'failed', 'cancelled')`),
  check('ai_jobs_prompt_check', sql`(${table.promptId} IS NULL AND ${table.promptVersion} IS NULL) OR
    (${table.promptId} IS NOT NULL AND ${table.promptId} ~ '^[a-z][a-z0-9._-]{0,127}$'
      AND ${table.promptVersion} IS NOT NULL AND ${table.promptVersion} > 0)`),
  check('ai_jobs_completion_check', sql`(${table.status} = 'reserved') = (${table.completedAt} IS NULL)`),
  unique('ai_jobs_tenant_id_id_key').on(table.tenantId, table.id),
  index('ai_jobs_request_idx').on(table.tenantId, table.requestId, table.id),
  index('ai_jobs_reserved_tenant_idx').on(table.tenantId, table.createdAt).where(sql`${table.status} = 'reserved'`),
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
  foreignKey({ name: 'ai_usage_job_fkey', columns: [table.tenantId, table.jobId], foreignColumns: [aiJobs.tenantId, aiJobs.id] }),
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

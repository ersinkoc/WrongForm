import { sql } from 'drizzle-orm'
import { bigint, check, pgPolicy, primaryKey, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'

export const auditChain = core.table('audit_chain', {
  tenantId: text('tenant_id'),
  tenantKey: text('tenant_key').generatedAlwaysAs(sql`COALESCE(tenant_id, '')`),
  seq: bigint('seq', { mode: 'bigint' }).notNull(),
  previousHash: text('previous_hash').notNull(),
  hash: text('hash').notNull(),
}, table => [
  primaryKey({ columns: [table.tenantKey, table.seq] }),
  check('audit_chain_previous_hash_check', sql`${table.previousHash} ~ '^[0-9a-f]{64}$'`),
  check('audit_chain_hash_check', sql`${table.hash} ~ '^[0-9a-f]{64}$'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const auditChainChecks = core.table('audit_chain_checks', {
  tenantId: text('tenant_id'),
  tenantKey: text('tenant_key').generatedAlwaysAs(sql`COALESCE(tenant_id, '')`),
  checkedAt: timestamptz('checked_at').notNull(),
  firstBrokenSeq: bigint('first_broken_seq', { mode: 'bigint' }),
}, table => [
  primaryKey({ columns: [table.tenantKey] }),
  check('audit_chain_checks_first_broken_seq_check', sql`${table.firstBrokenSeq} > 0`),
  pgPolicy('tenant_isolation', { using: sql`false`, withCheck: sql`false` }),
]).enableRLS()

export const auditChainCheckRuns = core.table('audit_chain_check_runs', {
  id: text('id').primaryKey(),
  checkedAt: timestamptz('checked_at').notNull().default(sql`clock_timestamp()`),
})

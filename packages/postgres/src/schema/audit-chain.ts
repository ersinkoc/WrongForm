import { sql } from 'drizzle-orm'
import { bigint, check, primaryKey, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy } from './common.js'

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

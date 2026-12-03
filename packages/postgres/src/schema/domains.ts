import { sql } from 'drizzle-orm'
import { bigint, check, index, text, uniqueIndex } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const tenantDomains = core.table('tenant_domains', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  hostname: text('hostname').notNull(),
  verificationTokenHash: text('verification_token_hash').notNull(),
  verifiedAt: timestamptz('verified_at'),
  tlsStatus: text('tls_status').notNull().default('pending'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  archivedAt: timestamptz('archived_at'),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
}, table => [
  check('tenant_domains_id_check', sql`${table.id} ~ '^dom_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('tenant_domains_hostname_check', sql`char_length(${table.hostname}) <= 253 AND ${table.hostname} ~ '^[a-z0-9-]+([.][a-z0-9-]+)+$'`),
  check('tenant_domains_verification_token_hash_check', sql`${table.verificationTokenHash} ~ '^[0-9a-f]{64}$'`),
  check('tenant_domains_tls_status_check', sql`${table.tlsStatus} IN ('pending', 'issued', 'failed')`),
  check('tenant_domains_revision_check', sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  uniqueIndex('tenant_domains_active_hostname_idx').on(table.hostname).where(sql`${table.archivedAt} IS NULL`),
  index('tenant_domains_tenant_idx').on(table.tenantId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

import { sql } from 'drizzle-orm'
import { check, integer, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core'
import { bytea, core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const encryptionKeys = core.table('encryption_keys', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  version: integer('version').notNull(),
  wrappedDek: bytea('wrapped_dek').notNull(),
  kekRef: text('kek_ref').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`clock_timestamp()`),
  retiredAt: timestamptz('retired_at'),
}, table => [
  primaryKey({ columns: [table.tenantId, table.version] }),
  check('encryption_keys_version_check', sql`${table.version} > 0`),
  check('encryption_keys_wrapped_dek_check', sql`octet_length(${table.wrappedDek}) > 0`),
  check('encryption_keys_kek_ref_check', sql`${table.kekRef} <> ''`),
  check('encryption_keys_retired_at_check', sql`${table.retiredAt} IS NULL OR ${table.retiredAt} >= ${table.createdAt}`),
  uniqueIndex('encryption_keys_active_idx').on(table.tenantId).where(sql`${table.retiredAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const fileKeyReferences = core.table('file_key_references', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  version: integer('version').notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.version] }),
  check('file_key_references_version_check', sql`${table.version} > 0`),
  tenantPolicy(table.tenantId),
]).enableRLS()

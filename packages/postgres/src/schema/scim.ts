import { sql } from 'drizzle-orm'
import { check, index, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const scimCredentials = core.table('scim_credentials', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  name: text('name').notNull(),
  prefix: text('prefix').notNull(),
  tokenHash: text('token_hash').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  expiresAt: timestamptz('expires_at'),
  lastUsedAt: timestamptz('last_used_at'),
  revokedAt: timestamptz('revoked_at'),
}, table => [
  check('scim_credentials_id_check', sql`${table.id} ~ '^sct_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('scim_credentials_name_check', sql`length(${table.name}) BETWEEN 1 AND 120`),
  check('scim_credentials_prefix_check', sql`${table.prefix} ~ '^wf_scim_[A-Za-z0-9_-]{6}$'`),
  check('scim_credentials_token_hash_check', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check('scim_credentials_created_by_check', sql`${table.createdBy} ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('scim_credentials_expires_at_check', sql`${table.expiresAt} IS NULL OR ${table.expiresAt} > ${table.createdAt}`),
  check('scim_credentials_last_used_at_check', sql`${table.lastUsedAt} IS NULL OR ${table.lastUsedAt} >= ${table.createdAt}`),
  check('scim_credentials_revoked_at_check', sql`${table.revokedAt} IS NULL OR ${table.revokedAt} >= ${table.createdAt}`),
  unique('scim_credentials_tenant_hash_key').on(table.tenantId, table.tokenHash),
  index('scim_credentials_tenant_idx').on(table.tenantId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

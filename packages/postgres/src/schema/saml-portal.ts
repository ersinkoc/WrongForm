import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { samlProviders } from './identity.js'

export const samlPortalApprovals = core.table('saml_portal_approvals', {
  tenantId: text('tenant_id').notNull(),
  providerId: text('provider_id').notNull(),
  providerRevision: bigint('provider_revision', { mode: 'bigint' }).notNull(),
  assertionHash: text('assertion_hash').notNull(),
  approvalHash: text('approval_hash').notNull(),
  browserHash: text('browser_hash').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  expiresAt: timestamptz('expires_at').notNull(),
  consumedAt: timestamptz('consumed_at'),
}, table => [
  primaryKey({ columns: [table.tenantId, table.providerId, table.assertionHash], name: 'saml_portal_approvals_pkey' }),
  unique('saml_portal_approvals_tenant_id_approval_hash_key').on(table.tenantId, table.approvalHash),
  foreignKey({ name: 'saml_portal_provider_fkey', columns: [table.tenantId, table.providerId], foreignColumns: [samlProviders.tenantId, samlProviders.id] }),
  check('saml_portal_approvals_provider_revision_check', sql`${table.providerRevision} > 0`),
  check('saml_portal_approvals_assertion_hash_check', sql`${table.assertionHash} ~ '^[0-9a-f]{64}$'`),
  check('saml_portal_approvals_approval_hash_check', sql`${table.approvalHash} ~ '^[0-9a-f]{64}$'`),
  check('saml_portal_approvals_browser_hash_check', sql`${table.browserHash} ~ '^[0-9a-f]{64}$'`),
  check('saml_portal_approval_window', sql`${table.expiresAt} > ${table.createdAt} AND ${table.expiresAt} <= ${table.createdAt} + INTERVAL '5 minutes'
    AND (${table.consumedAt} IS NULL OR (${table.consumedAt} >= ${table.createdAt} AND ${table.consumedAt} < ${table.expiresAt}))`),
  tenantPolicy(table.tenantId),
]).enableRLS()

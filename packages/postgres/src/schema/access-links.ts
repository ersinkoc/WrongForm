import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'
import { forms } from './builder.js'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const accessLinkLocations = core.table('access_link_locations', {
  routeDigest: text('route_digest').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  linkId: text('link_id').notNull(),
}, table => [
  check('access_link_locations_route_digest_check', sql`${table.routeDigest} ~ '^[0-9a-f]{64}$'`),
  check('access_link_locations_link_id_check', sql`${table.linkId} ~ '^lnk_[0-9A-HJKMNP-TV-Z]{26}$'`),
  index('access_link_locations_tenant_idx').on(table.tenantId, table.linkId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const accessLinks = core.table('access_links', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  kind: text('kind', { enum: ['public', 'single_use', 'personal', 'expiring'] }).notNull(),
  slug: text('slug'),
  tokenHash: text('token_hash'),
  prefill: jsonObject('prefill').notNull().default({}),
  lockedKeys: text('locked_keys').array().notNull().default(sql`'{}'`),
  recipient: jsonObject('recipient'),
  maxSubmissions: integer('max_submissions'),
  usedCount: integer('used_count').notNull().default(0),
  opensAt: timestamptz('opens_at'),
  closesAt: timestamptz('closes_at'),
  status: text('status', { enum: ['active', 'paused', 'revoked'] }).notNull().default('active'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
}, table => [
  check('access_links_kind_check', sql`${table.kind} IN ('public', 'single_use', 'personal', 'expiring')`),
  check('access_links_slug_check', sql`length(${table.slug}) <= 80 AND ${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  check('access_links_token_hash_check', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check('access_links_prefill_check', sql`jsonb_typeof(${table.prefill}) = 'object'`),
  check('access_links_recipient_check', sql`jsonb_typeof(${table.recipient}) = 'object'`),
  check('access_links_max_submissions_check', sql`${table.maxSubmissions} > 0`),
  check('access_links_used_count_check', sql`${table.usedCount} >= 0`),
  check('access_links_status_check', sql`${table.status} IN ('active', 'paused', 'revoked')`),
  check('access_links_address_check', sql`(${table.kind} = 'public' AND ${table.slug} IS NOT NULL AND ${table.tokenHash} IS NULL)
    OR (${table.kind} <> 'public' AND ${table.slug} IS NULL AND ${table.tokenHash} IS NOT NULL)`),
  check('access_links_single_use_check', sql`${table.kind} <> 'single_use' OR ${table.maxSubmissions} IS NOT DISTINCT FROM 1`),
  check('access_links_expiring_check', sql`${table.kind} <> 'expiring' OR ${table.closesAt} IS NOT NULL`),
  check('access_links_personal_check', sql`(${table.kind} = 'personal') = (${table.recipient} IS NOT NULL)`),
  check('access_links_window_check', sql`${table.opensAt} IS NULL OR ${table.closesAt} IS NULL OR ${table.opensAt} < ${table.closesAt}`),
  check('access_links_usage_check', sql`${table.maxSubmissions} IS NULL OR ${table.usedCount} <= ${table.maxSubmissions}`),
  unique('access_links_token_hash_key').on(table.tokenHash),
  unique('access_links_tenant_id_id_key').on(table.tenantId, table.id),
  unique('access_links_tenant_id_slug_key').on(table.tenantId, table.slug),
  foreignKey({ name: 'access_links_tenant_id_form_id_fkey', columns: [table.tenantId, table.formId], foreignColumns: [forms.tenantId, forms.id] }),
  uniqueIndex('access_links_one_public_per_form_idx').on(table.tenantId, table.formId).where(sql`${table.kind} = 'public'`),
  unique('access_links_scope_id_key').on(table.tenantId, table.formId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

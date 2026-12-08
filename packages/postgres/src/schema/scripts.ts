import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, integer, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import type { PgTableExtraConfigValue } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const tenantScripts = core.table('tenant_scripts', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  status: text('status').notNull().default('draft'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  updatedAt: timestamptz('updated_at').notNull().default(sql`statement_timestamp()`),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  activeVersion: integer('active_version'),
}, (table): PgTableExtraConfigValue[] => [
  check('tenant_scripts_id_check', sql`${table.id} ~ '^tsc_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('tenant_scripts_kind_check', sql`${table.kind} IN ('function','validator','export','condition')`),
  check('tenant_scripts_name_check', sql`${table.name} ~ '^[a-z][a-z0-9_]{0,62}$'`),
  check('tenant_scripts_status_check', sql`${table.status} IN ('draft','active','archived')`),
  check('tenant_scripts_active_version_status', sql`(${table.status} = 'active') = (${table.activeVersion} IS NOT NULL)`),
  foreignKey({ name: 'tenant_scripts_active_version_fkey',
    columns: [table.tenantId, table.id, table.activeVersion],
    foreignColumns: [tenantScriptVersions.tenantId, tenantScriptVersions.scriptId, tenantScriptVersions.version] }),
  check('tenant_scripts_created_by_check', sql`${table.createdBy} ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('tenant_scripts_revision_check', sql`${table.revision} > 0`),
  unique('tenant_scripts_tenant_id_kind_name_key').on(table.tenantId, table.kind, table.name),
  unique('tenant_scripts_tenant_id_id_key').on(table.tenantId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const tenantScriptVersions = core.table('tenant_script_versions', {
  tenantId: text('tenant_id').notNull(),
  scriptId: text('script_id').notNull(),
  version: integer('version').notNull(),
  source: text('source').notNull(),
  sourceHash: text('source_hash').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
}, (table): PgTableExtraConfigValue[] => [
  primaryKey({ columns: [table.tenantId, table.scriptId, table.version] }),
  foreignKey({ name: 'tenant_script_versions_tenant_id_script_id_fkey',
    columns: [table.tenantId, table.scriptId], foreignColumns: [tenantScripts.tenantId, tenantScripts.id] }),
  check('tenant_script_versions_version_check', sql`${table.version} > 0`),
  check('tenant_script_versions_source_check', sql`octet_length(${table.source}) BETWEEN 1 AND 32768`),
  check('tenant_script_versions_source_hash_check', sql`${table.sourceHash} = encode(sha256(convert_to(${table.source}, 'UTF8')), 'hex')`),
  check('tenant_script_versions_created_by_check', sql`${table.createdBy} ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

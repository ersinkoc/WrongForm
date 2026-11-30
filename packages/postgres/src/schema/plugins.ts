import { sql } from 'drizzle-orm'
import { boolean, check, integer, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { bytea, core, jsonObject, tenantPolicy, timestamptz } from './common.js'

export const pluginInstallations = core.table('plugin_installations', {
  pluginId: text('plugin_id').primaryKey(),
  version: text('version').notNull(),
  trust: text('trust', { enum: ['core', 'platform'] }).notNull(),
  manifest: jsonObject('manifest').notNull(),
  status: text('status', { enum: ['installed', 'failed', 'disabled'] }).notNull(),
  error: text('error'),
  installedAt: timestamptz('installed_at').notNull().defaultNow(),
  packageName: text('package_name'),
  approvedPermissions: text('approved_permissions').array().notNull().default(sql`'{}'`),
  candidateDigest: text('candidate_digest'),
  permissionApprovalDigest: text('permission_approval_digest'),
}, table => [
  check('plugin_installations_trust_check', sql`${table.trust} IN ('core', 'platform')`),
  check('plugin_installations_status_check', sql`${table.status} IN ('installed', 'failed', 'disabled')`),
])

export const tenantPlugins = core.table('tenant_plugins', {
  tenantId: text('tenant_id').notNull(),
  pluginId: text('plugin_id').notNull().references(() => pluginInstallations.pluginId),
  enabled: boolean('enabled').notNull().default(false),
  config: jsonObject('config').notNull().default({}),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
}, table => [
  primaryKey({ name: 'tenant_plugins_pkey', columns: [table.tenantId, table.pluginId] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const secrets = core.table('secrets', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  owner: text('owner').notNull(),
  name: text('name').notNull(),
  ciphertext: bytea('ciphertext').notNull(),
  keyVersion: integer('key_version').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  unique('secrets_tenant_id_owner_name_key').on(table.tenantId, table.owner, table.name).nullsNotDistinct(),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const schemaMigrations = core.table('schema_migrations', {
  owner: text('owner').notNull(),
  name: text('name').notNull(),
  checksum: text('checksum').notNull(),
  appliedAt: timestamptz('applied_at').notNull().defaultNow(),
}, table => [primaryKey({ name: 'schema_migrations_pkey', columns: [table.owner, table.name] })])

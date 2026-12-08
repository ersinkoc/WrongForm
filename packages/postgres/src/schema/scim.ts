import { sql } from 'drizzle-orm'
import { bigint, boolean, check, foreignKey, index, jsonb, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { citext, core, tenantPolicy, timestamptz } from './common.js'
import { memberships, tenants } from './identity.js'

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

export const scimUsers = core.table('scim_users', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  userId: text('user_id').notNull(),
  userName: citext('user_name').notNull(),
  externalId: text('external_id'),
  displayName: text('display_name'),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  updatedAt: timestamptz('updated_at').notNull().default(sql`statement_timestamp()`),
  deletedAt: timestamptz('deleted_at'),
  directoryManagesRole: boolean('directory_manages_role').notNull().default(true),
}, table => [
  check('scim_users_id_check', sql`${table.id} ~ '^scu_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('scim_users_user_name_check',
    sql`length(${table.userName}::text) BETWEEN 3 AND 254 AND ${table.userName}::text = lower(${table.userName}::text)`),
  check('scim_users_external_id_check', sql`${table.externalId} IS NULL OR length(${table.externalId}) BETWEEN 1 AND 255`),
  check('scim_users_display_name_check', sql`${table.displayName} IS NULL OR length(${table.displayName}) BETWEEN 1 AND 200`),
  check('scim_users_updated_at_check', sql`${table.updatedAt} >= ${table.createdAt}`),
  check('scim_users_deleted_at_check', sql`${table.deletedAt} IS NULL OR ${table.deletedAt} >= ${table.createdAt}`),
  foreignKey({ name: 'scim_users_membership_fkey', columns: [table.tenantId, table.userId], foreignColumns: [memberships.tenantId, memberships.userId] }),
  unique('scim_users_tenant_id_key').on(table.tenantId, table.id),
  unique('scim_users_tenant_user_key').on(table.tenantId, table.userId),
  unique('scim_users_tenant_name_key').on(table.tenantId, table.userName),
  unique('scim_users_tenant_external_key').on(table.tenantId, table.externalId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const scimGroups = core.table('scim_groups', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  displayName: citext('display_name').notNull(),
  externalId: text('external_id'),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  updatedAt: timestamptz('updated_at').notNull().default(sql`statement_timestamp()`),
  deletedAt: timestamptz('deleted_at'),
}, table => [
  check('scim_groups_id_check', sql`${table.id} ~ '^scg_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('scim_groups_display_name_check', sql`length(${table.displayName}::text) BETWEEN 1 AND 200`),
  check('scim_groups_external_id_check', sql`${table.externalId} IS NULL OR length(${table.externalId}) BETWEEN 1 AND 255`),
  check('scim_groups_updated_at_check', sql`${table.updatedAt} >= ${table.createdAt}`),
  check('scim_groups_deleted_at_check', sql`${table.deletedAt} IS NULL OR ${table.deletedAt} >= ${table.createdAt}`),
  unique('scim_groups_tenant_id_key').on(table.tenantId, table.id),
  unique('scim_groups_tenant_name_key').on(table.tenantId, table.displayName),
  unique('scim_groups_tenant_external_key').on(table.tenantId, table.externalId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const scimGroupMembers = core.table('scim_group_members', {
  tenantId: text('tenant_id').notNull(),
  groupId: text('group_id').notNull(),
  directoryUserId: text('directory_user_id').notNull(),
  addedAt: timestamptz('added_at').notNull().default(sql`statement_timestamp()`),
  removedAt: timestamptz('removed_at'),
}, table => [
  primaryKey({ columns: [table.tenantId, table.groupId, table.directoryUserId] }),
  check('scim_group_members_removed_at_check', sql`${table.removedAt} IS NULL OR ${table.removedAt} >= ${table.addedAt}`),
  foreignKey({ name: 'scim_group_members_group_fkey', columns: [table.tenantId, table.groupId], foreignColumns: [scimGroups.tenantId, scimGroups.id] }),
  foreignKey({ name: 'scim_group_members_user_fkey', columns: [table.tenantId, table.directoryUserId], foreignColumns: [scimUsers.tenantId, scimUsers.id] }),
  index('scim_group_members_user_idx').on(table.tenantId, table.directoryUserId, table.groupId).where(sql`${table.removedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const scimRoleMappings = core.table('scim_role_mappings', {
  tenantId: text('tenant_id').primaryKey().references(() => tenants.id),
  rules: jsonb('rules').$type<readonly unknown[]>().notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  updatedAt: timestamptz('updated_at').notNull().default(sql`statement_timestamp()`),
}, table => [
  check('scim_role_mappings_rules_check', sql`jsonb_typeof(${table.rules}) = 'array'`),
  check('scim_role_mappings_revision_check', sql`${table.revision} > 0`),
  tenantPolicy(table.tenantId),
]).enableRLS()

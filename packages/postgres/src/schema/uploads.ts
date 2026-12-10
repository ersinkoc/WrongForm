import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, integer, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { formVersions } from './builder.js'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { fileKeyReferences } from './encryption.js'
import { tenants, workspaces } from './identity.js'
import { respondentSessions } from './respondent.js'

export const fileStorageUsage = core.table('file_storage_usage', {
  tenantId: text('tenant_id').primaryKey(),
  retainedBytes: bigint('retained_bytes', { mode: 'bigint' }).notNull(),
}, table => [
  check('file_storage_usage_retained_bytes_check', sql`${table.retainedBytes} > 0`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const files = core.table('files', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  adapter: text('adapter').notNull(),
  storageKey: text('storage_key').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: bigint('size', { mode: 'bigint' }).notNull(),
  sha256: text('sha256'),
  status: text('status', { enum: ['uploading', 'quarantined', 'clean', 'rejected', 'deleted'] }).notNull(),
  ownerType: text('owner_type', { enum: ['respondent_session', 'submission', 'theme', 'template', 'document', 'export', 'gdpr', 'ai', 'form_media', 'document_bulk'] }).notNull(),
  ownerId: text('owner_id').notNull(),
  respondentSessionId: text('respondent_session_id'),
  scan: jsonObject('scan'),
  meta: jsonObject('meta').notNull().default({}),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  expiresAt: timestamptz('expires_at'),
  mediaWorkspaceId: text('media_workspace_id'),
  contentKeyVersion: integer('content_key_version'),
}, table => [
  check('files_id_check', sql`${table.id} ~ '^fil_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('files_adapter_check', sql`${table.adapter} <> ''`),
  check('files_name_check', sql`${table.name} <> ''`),
  check('files_mime_check', sql`${table.mime} <> ''`),
  check('files_content_key_version_check', sql`${table.contentKeyVersion} > 0`),
  check('files_size_check', sql`${table.size} >= 0`),
  check('files_sha256_check', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
  check('files_status_check', sql`${table.status} IN ('uploading','quarantined','clean','rejected','deleted')`),
  check('files_owner_type_check', sql`${table.ownerType} IN ('respondent_session','submission','theme','template','document','export','gdpr','ai','form_media','document_bulk')`),
  check('files_owner_id_check', sql`${table.ownerId} <> ''`),
  check('files_scan_check', sql`jsonb_typeof(${table.scan}) = 'object'`),
  check('files_meta_check', sql`jsonb_typeof(${table.meta}) = 'object'`),
  check('files_storage_key_check', sql`${table.storageKey} ~ '^t/[^/]+/[0-9]{4}/(0[1-9]|1[0-2])/fil_[0-9A-HJKMNP-TV-Z]{26}$'
    AND split_part(${table.storageKey}, '/', 2) = ${table.tenantId} AND split_part(${table.storageKey}, '/', 5) = ${table.id}`),
  check('files_respondent_owner_check', sql`${table.ownerType} <> 'respondent_session'
    OR (${table.respondentSessionId} IS NOT NULL AND ${table.ownerId} = ${table.respondentSessionId})`),
  unique('files_tenant_id_id_key').on(table.tenantId, table.id),
  unique('files_tenant_id_id_respondent_session_id_key').on(table.tenantId, table.id, table.respondentSessionId),
  unique('files_adapter_storage_key_key').on(table.adapter, table.storageKey),
  foreignKey({ name: 'files_content_key_fkey', columns: [table.tenantId, table.contentKeyVersion],
    foreignColumns: [fileKeyReferences.tenantId, fileKeyReferences.version] }),
  foreignKey({ name: 'files_respondent_session_fkey', columns: [table.tenantId, table.respondentSessionId],
    foreignColumns: [respondentSessions.tenantId, respondentSessions.id] }),
  check('files_media_owner_check', sql`(${table.ownerType} <> 'form_media' AND ${table.mediaWorkspaceId} IS NULL)
    OR (${table.ownerType} = 'form_media' AND ${table.mediaWorkspaceId} IS NOT NULL AND ${table.ownerId} = ${table.mediaWorkspaceId}
      AND ${table.respondentSessionId} IS NULL AND ${table.expiresAt} IS NULL)`),
  foreignKey({ name: 'files_media_workspace_fkey', columns: [table.tenantId, table.mediaWorkspaceId],
    foreignColumns: [workspaces.tenantId, workspaces.id] }),
  index('files_owner_idx').on(table.tenantId, table.ownerType, table.ownerId),
  index('files_clean_media_workspace_idx').on(table.tenantId, table.mediaWorkspaceId, table.id)
    .where(sql`${table.ownerType} = 'form_media' AND ${table.status} = 'clean'`),
  index('files_export_expiry_idx').on(table.expiresAt, table.id).where(sql`${table.ownerType} = 'export' AND ${table.status} = 'clean'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const uploads = core.table('uploads', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  fileId: text('file_id').notNull(),
  length: bigint('length', { mode: 'number' }).notNull(),
  offsetBytes: bigint('offset_bytes', { mode: 'number' }).notNull().default(0),
  ownerSessionId: text('owner_session_id'),
  ownerUserId: text('owner_user_id'),
  metadata: jsonObject('metadata').notNull(),
  expiresAt: timestamptz('expires_at').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  stagedDeletedAt: timestamptz('staged_deleted_at'),
}, table => [
  check('uploads_id_check', sql`${table.id} ~ '^upl_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('uploads_length_check', sql`${table.length} BETWEEN 0 AND 2147483648`),
  check('uploads_offset_bytes_check', sql`${table.offsetBytes} BETWEEN 0 AND ${table.length}`),
  check('uploads_owner_user_id_check', sql`${table.ownerUserId} ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('uploads_metadata_check', sql`jsonb_typeof(${table.metadata}) = 'object'`),
  check('uploads_owner_check', sql`(${table.ownerSessionId} IS NOT NULL) <> (${table.ownerUserId} IS NOT NULL)`),
  unique('uploads_file_id_key').on(table.fileId),
  foreignKey({ name: 'uploads_file_fkey', columns: [table.tenantId, table.fileId], foreignColumns: [files.tenantId, files.id] }),
  foreignKey({ name: 'uploads_file_session_fkey', columns: [table.tenantId, table.fileId, table.ownerSessionId],
    foreignColumns: [files.tenantId, files.id, files.respondentSessionId] }),
  index('uploads_owner_session_idx').on(table.tenantId, table.ownerSessionId),
  index('uploads_expiry_idx').on(table.expiresAt, table.tenantId, table.id),
  index('uploads_tenant_expiry_idx').on(table.tenantId, table.expiresAt),
  index('uploads_pending_stage_cleanup_idx').on(table.id).where(sql`${table.stagedDeletedAt} IS NULL AND ${table.offsetBytes} = ${table.length}`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const formVersionMedia = core.table('form_version_media', {
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  versionId: text('version_id').notNull(),
  fileId: text('file_id').notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.formId, table.versionId, table.fileId] }),
  foreignKey({ name: 'form_version_media_version_fkey', columns: [table.tenantId, table.formId, table.versionId],
    foreignColumns: [formVersions.tenantId, formVersions.formId, formVersions.id] }),
  foreignKey({ name: 'form_version_media_file_fkey', columns: [table.tenantId, table.fileId],
    foreignColumns: [files.tenantId, files.id] }),
  index('form_version_media_file_idx').on(table.tenantId, table.fileId),
  tenantPolicy(table.tenantId),
]).enableRLS()

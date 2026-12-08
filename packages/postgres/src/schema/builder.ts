import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, integer, jsonb, pgPolicy, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { workspaces } from './identity.js'

export const themes = core.table('themes', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  tokens: jsonObject('tokens').notNull(),
  logoFileId: text('logo_file_id'),
  customCss: text('custom_css'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  archivedAt: timestamptz('archived_at'),
}, table => [
  unique('themes_tenant_id_id_key').on(table.tenantId, table.id),
  check('themes_revision_check', sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  index('themes_visible_idx').on(table.tenantId, table.id).where(sql`${table.archivedAt} IS NULL`),
  index('themes_archived_idx').on(table.tenantId, table.id).where(sql`${table.archivedAt} IS NOT NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const forms = core.table('forms', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  slug: text('slug').notNull(),
  title: text('title').notNull(),
  status: text('status', { enum: ['draft', 'published', 'closed', 'archived'] }).notNull(),
  draftSchema: jsonObject('draft_schema').notNull(),
  draftRev: bigint('draft_rev', { mode: 'bigint' }).notNull().default(0n),
  currentVersionId: text('current_version_id'),
  themeId: text('theme_id'),
  createdBy: text('created_by').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  deletedAt: timestamptz('deleted_at'),
}, table => [
  check('forms_slug_check', sql`length(${table.slug}) <= 80 AND ${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  check('forms_status_check', sql`${table.status} IN ('draft', 'published', 'closed', 'archived')`),
  check('forms_draft_rev_check', sql`${table.draftRev} >= 0`),
  unique('forms_tenant_id_id_key').on(table.tenantId, table.id),
  unique('forms_tenant_id_slug_key').on(table.tenantId, table.slug),
  foreignKey({ name: 'forms_tenant_id_workspace_id_fkey', columns: [table.tenantId, table.workspaceId], foreignColumns: [workspaces.tenantId, workspaces.id] }),
  foreignKey({ name: 'forms_tenant_id_theme_id_fkey', columns: [table.tenantId, table.themeId], foreignColumns: [themes.tenantId, themes.id] }),
  index('forms_live_workspace_idx').on(table.tenantId, table.workspaceId).where(sql`${table.deletedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const formOps = core.table('form_ops', {
  formId: text('form_id').notNull(),
  rev: bigint('rev', { mode: 'bigint' }).notNull(),
  tenantId: text('tenant_id').notNull(),
  opId: text('op_id').notNull(),
  txId: text('tx_id').notNull(),
  source: text('source', { enum: ['user', 'ai', 'mcp', 'system', 'import'] }).notNull(),
  actorId: text('actor_id'),
  kind: text('kind').notNull(),
  payload: jsonObject('payload').notNull(),
  inverse: jsonb('inverse').$type<readonly unknown[]>().notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  primaryKey({ name: 'form_ops_pkey', columns: [table.formId, table.rev] }),
  unique('form_ops_tenant_id_form_id_op_id_key').on(table.tenantId, table.formId, table.opId),
  check('form_ops_rev_check', sql`${table.rev} > 0`),
  check('form_ops_source_check', sql`${table.source} IN ('user', 'ai', 'mcp', 'system', 'import')`),
  foreignKey({ name: 'form_ops_tenant_id_form_id_fkey', columns: [table.tenantId, table.formId], foreignColumns: [forms.tenantId, forms.id] }),
  index('form_ops_created_idx').on(table.formId, table.createdAt),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const formTransactions = core.table('form_transactions', {
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  txId: text('tx_id').notNull(),
  actorKind: text('actor_kind', { enum: ['user', 'apiKey'] }).notNull(),
  actorId: text('actor_id').notNull(),
  requestHash: text('request_hash').notNull(),
  idempotencyKeyHash: text('idempotency_key_hash'),
  response: jsonObject('response').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  primaryKey({ name: 'form_transactions_pkey', columns: [table.tenantId, table.formId, table.txId] }),
  check('form_transactions_actor_kind_check', sql`${table.actorKind} IN ('user', 'apiKey')`),
  unique('form_transactions_idempotency_key').on(table.tenantId, table.formId, table.actorKind, table.actorId, table.idempotencyKeyHash),
  foreignKey({ name: 'form_transactions_tenant_id_form_id_fkey', columns: [table.tenantId, table.formId], foreignColumns: [forms.tenantId, forms.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const formPrunedOpIds = core.table('form_pruned_op_ids', {
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  opId: text('op_id').notNull(),
}, table => [
  primaryKey({ name: 'form_pruned_op_ids_pkey', columns: [table.tenantId, table.formId, table.opId] }),
  foreignKey({ name: 'form_pruned_op_ids_tenant_id_form_id_fkey', columns: [table.tenantId, table.formId], foreignColumns: [forms.tenantId, forms.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const formVersions = core.table('form_versions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  version: integer('version').notNull(),
  schema: jsonObject('schema').notNull(),
  schemaHash: text('schema_hash').notNull(),
  pluginLock: jsonObject('plugin_lock').notNull(),
  draftRev: bigint('draft_rev', { mode: 'bigint' }).notNull(),
  notes: text('notes'),
  publishedBy: text('published_by').notNull(),
  publishedAt: timestamptz('published_at').notNull().defaultNow(),
  scriptLock: jsonObject('script_lock').notNull().default(sql`'{}'::jsonb`),
}, table => [
  check('form_versions_script_lock_check', sql`jsonb_typeof(${table.scriptLock}) = 'object'`),
  unique('form_versions_form_id_version_key').on(table.formId, table.version),
  unique('form_versions_scope_id_key').on(table.tenantId, table.formId, table.id),
  foreignKey({ name: 'form_versions_tenant_id_form_id_fkey', columns: [table.tenantId, table.formId], foreignColumns: [forms.tenantId, forms.id] }),
  index('form_versions_privacy_scan_idx').on(table.tenantId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const blocks = core.table('blocks', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  currentVersion: integer('current_version').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  archivedAt: timestamptz('archived_at'),
}, table => [
  unique('blocks_tenant_id_id_key').on(table.tenantId, table.id),
  index('blocks_active_tenant_idx').on(table.tenantId, table.id).where(sql`${table.archivedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const blockVersions = core.table('block_versions', {
  blockId: text('block_id').notNull(),
  version: integer('version').notNull(),
  tenantId: text('tenant_id').notNull(),
  fragment: jsonObject('fragment').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  primaryKey({ name: 'block_versions_pkey', columns: [table.blockId, table.version] }),
  foreignKey({ name: 'block_versions_tenant_id_block_id_fkey', columns: [table.tenantId, table.blockId], foreignColumns: [blocks.tenantId, blocks.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const templates = core.table('templates', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id'),
  name: text('name').notNull(),
  category: text('category').notNull(),
  locale: text('locale').notNull(),
  schema: jsonObject('schema').notNull(),
  previewFileId: text('preview_file_id'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  tenantPolicy(table.tenantId), pgPolicy('system_template_reads', { for: 'select', using: sql`${table.tenantId} IS NULL` }),
]).enableRLS()

export const comments = core.table('comments', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  subjectType: text('subject_type', { enum: ['form', 'submission'] }).notNull(),
  subjectId: text('subject_id').notNull(),
  anchor: jsonObject('anchor'),
  parentId: text('parent_id'),
  body: text('body').notNull(),
  authorId: text('author_id').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  resolvedAt: timestamptz('resolved_at'),
}, table => [
  check('comments_subject_type_check', sql`${table.subjectType} IN ('form', 'submission')`),
  unique('comments_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'comments_tenant_id_parent_id_fkey', columns: [table.tenantId, table.parentId], foreignColumns: [table.tenantId, table.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

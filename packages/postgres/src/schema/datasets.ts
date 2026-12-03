import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, integer, jsonb, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const datasets = core.table('datasets', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  key: text('key').notNull(),
  name: text('name').notNull(),
  columns: jsonb('columns').notNull(),
  rowKeyColumn: text('row_key_column').notNull(),
  activeVersion: integer('active_version').notNull().default(0),
  rowCount: integer('row_count').notNull().default(0),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  archivedAt: timestamptz('archived_at'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
}, table => [
  check('datasets_id_check', sql`${table.id} ~ '^ds_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('datasets_name_check', sql`char_length(btrim(${table.name})) BETWEEN 1 AND 120`),
  check('datasets_columns_check', sql`jsonb_typeof(${table.columns}) = 'array'`),
  check('datasets_active_version_check', sql`${table.activeVersion} >= 0`),
  check('datasets_row_count_check', sql`${table.rowCount} BETWEEN 0 AND 100000`),
  check('datasets_revision_check', sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  unique('datasets_tenant_id_key_key').on(table.tenantId, table.key),
  unique('datasets_tenant_id_id_key').on(table.tenantId, table.id),
  index('datasets_tenant_idx').on(table.tenantId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const datasetVersions = core.table('dataset_versions', {
  tenantId: text('tenant_id').notNull(),
  datasetId: text('dataset_id').notNull(),
  version: integer('version').notNull(),
  rowCount: integer('row_count').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.datasetId, table.version] }),
  check('dataset_versions_version_check', sql`${table.version} > 0`),
  check('dataset_versions_row_count_check', sql`${table.rowCount} BETWEEN 0 AND 100000`),
  foreignKey({ name: 'dataset_versions_dataset_fkey', columns: [table.tenantId, table.datasetId],
    foreignColumns: [datasets.tenantId, datasets.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const datasetRows = core.table('dataset_rows', {
  tenantId: text('tenant_id').notNull(),
  datasetId: text('dataset_id').notNull(),
  version: integer('version').notNull(),
  rowKey: text('row_key').notNull(),
  data: jsonb('data').notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.datasetId, table.version, table.rowKey] }),
  check('dataset_rows_row_key_check', sql`char_length(${table.rowKey}) BETWEEN 1 AND 512`),
  check('dataset_rows_data_check', sql`jsonb_typeof(${table.data}) = 'object'`),
  foreignKey({ name: 'dataset_rows_version_fkey', columns: [table.tenantId, table.datasetId, table.version],
    foreignColumns: [datasetVersions.tenantId, datasetVersions.datasetId, datasetVersions.version] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const datasetSearch = core.table('dataset_search', {
  tenantId: text('tenant_id').notNull(),
  datasetId: text('dataset_id').notNull(),
  version: integer('version').notNull(),
  columnKey: text('column_key').notNull(),
  rowKey: text('row_key').notNull(),
  searchText: text('search_text').notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.datasetId, table.version, table.columnKey, table.rowKey] }),
  foreignKey({ name: 'dataset_search_row_fkey', columns: [table.tenantId, table.datasetId, table.version, table.rowKey],
    foreignColumns: [datasetRows.tenantId, datasetRows.datasetId, datasetRows.version, datasetRows.rowKey] }),
  index('dataset_search_prefix_idx').using('btree', table.tenantId, table.datasetId, table.version, table.columnKey,
    table.searchText.op('text_pattern_ops')),
  tenantPolicy(table.tenantId),
]).enableRLS()

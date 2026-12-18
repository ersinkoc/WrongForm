import { sql } from 'drizzle-orm'
import { bigint, boolean, check, integer, primaryKey, text } from 'drizzle-orm/pg-core'
import { bytea, core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const googleSheetsOAuthStates = core.table('google_sheets_oauth_states', {
  tenantId: text('tenant_id').primaryKey().references(() => tenants.id),
  actorId: text('actor_id').notNull(),
  stateHash: text('state_hash').notNull(),
  browserHash: text('browser_hash').notNull(),
  configurationBinding: text('configuration_binding').notNull(),
  spreadsheetId: text('spreadsheet_id').notNull(),
  verifier: bytea('verifier').notNull(),
  keyVersion: integer('key_version').notNull(),
  expiresAt: timestamptz('expires_at').notNull(),
  consumedAt: timestamptz('consumed_at'),
}, table => [
  check('google_sheets_oauth_states_state_hash_check', sql`${table.stateHash} ~ '^[0-9a-f]{64}$'`),
  check('google_sheets_oauth_states_browser_hash_check', sql`${table.browserHash} ~ '^[0-9a-f]{64}$'`),
  check('google_sheets_oauth_states_configuration_binding_check', sql`${table.configurationBinding} ~ '^[0-9a-f]{64}$'`),
  check('google_sheets_oauth_states_spreadsheet_id_check', sql`${table.spreadsheetId} ~ '^[A-Za-z0-9_-]{1,128}$'`),
  check('google_sheets_oauth_states_verifier_check', sql`octet_length(${table.verifier}) > 0`),
  check('google_sheets_oauth_states_key_version_check', sql`${table.keyVersion} > 0`),
  check('google_sheets_oauth_states_consumed_at_check', sql`${table.consumedAt} < ${table.expiresAt}`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const googleSheetsFormMappings = core.table('google_sheets_form_mappings', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  formId: text('form_id').notNull(),
  publicationId: text('publication_id').notNull(),
  spreadsheetId: text('spreadsheet_id').notNull(),
  connectionRevision: text('connection_revision').notNull(),
  sheetId: integer('sheet_id').notNull(),
  fieldIds: text('field_ids').array().notNull(),
  enabled: boolean('enabled').notNull(),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  activatedAt: timestamptz('activated_at').notNull().default(sql`statement_timestamp()`),
}, table => [
  primaryKey({ name: 'google_sheets_form_mappings_pkey', columns: [table.tenantId, table.formId] }),
  check('google_sheets_form_mappings_form_id_check', sql`${table.formId} ~ '^frm_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('google_sheets_form_mappings_publication_id_check', sql`${table.publicationId} ~ '^fv_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('google_sheets_form_mappings_spreadsheet_id_check', sql`${table.spreadsheetId} ~ '^[A-Za-z0-9_-]{1,128}$'`),
  check('google_sheets_form_mappings_connection_revision_check', sql`${table.connectionRevision} ~ '^[A-Za-z0-9_-]{43}$'`),
  check('google_sheets_form_mappings_sheet_id_check', sql`${table.sheetId} >= 0`),
  check('google_sheets_form_mappings_field_ids_check', sql`cardinality(${table.fieldIds}) BETWEEN 1 AND 18277`),
  check('google_sheets_form_mappings_revision_check', sql`${table.revision} > 0`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const googleSheetsRowReservations = core.table('google_sheets_row_reservations', {
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  formId: text('form_id').notNull(),
  spreadsheetId: text('spreadsheet_id').notNull(),
  sheetId: integer('sheet_id').notNull(),
  submissionId: text('submission_id').notNull(),
  metadataId: integer('metadata_id').generatedAlwaysAsIdentity().unique('google_sheets_row_reservations_metadata_id_key'),
}, table => [
  primaryKey({ name: 'google_sheets_row_reservations_pkey', columns: [table.tenantId, table.formId, table.spreadsheetId, table.sheetId, table.submissionId] }),
  check('google_sheets_row_reservations_form_id_check', sql`${table.formId} ~ '^frm_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('google_sheets_row_reservations_spreadsheet_id_check', sql`${table.spreadsheetId} ~ '^[A-Za-z0-9_-]{1,128}$'`),
  check('google_sheets_row_reservations_sheet_id_check', sql`${table.sheetId} >= 0`),
  check('google_sheets_row_reservations_submission_id_check', sql`${table.submissionId} ~ '^sub_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('google_sheets_row_reservations_metadata_id_check', sql`${table.metadataId} > 0`),
  tenantPolicy(table.tenantId),
]).enableRLS()

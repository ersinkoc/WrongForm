import { sql } from 'drizzle-orm'
import { check, integer, text } from 'drizzle-orm/pg-core'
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

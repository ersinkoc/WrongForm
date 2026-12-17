import { sql } from 'drizzle-orm'
import { bigint, check, integer, text, unique, uuid } from 'drizzle-orm/pg-core'
import { bytea, core, tenantPolicy, timestamptz } from './common.js'

export const paymentIntents = core.table('payment_intents', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  sessionId: text('session_id').notNull(),
  formId: text('form_id').notNull(),
  formVersionId: text('form_version_id').notNull(),
  quoteHash: text('quote_hash').notNull(),
  provider: text('provider').notNull(),
  providerBinding: text('provider_binding').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  mode: text('mode', { enum: ['capture', 'authorize'] }).notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  claimToken: uuid('claim_token'),
  claimUntil: timestamptz('claim_until'),
  providerIntentId: text('provider_intent_id'),
  clientCiphertext: bytea('client_ciphertext'),
  clientKeyVersion: integer('client_key_version'),
  expiresAt: timestamptz('expires_at'),
  consumedBy: text('consumed_by'),
}, table => [
  unique('payment_intents_tenant_id_session_id_quote_hash_key').on(table.tenantId, table.sessionId, table.quoteHash),
  unique('payment_intents_tenant_id_provider_provider_intent_id_key').on(table.tenantId, table.provider, table.providerIntentId),
  unique('payment_intents_tenant_id_consumed_by_key').on(table.tenantId, table.consumedBy),
  check('payment_intents_id_check', sql`${table.id} ~ '^pmt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('payment_intents_quote_hash_check', sql`${table.quoteHash} ~ '^[0-9a-f]{64}$'`),
  check('payment_intents_provider_binding_check', sql`${table.providerBinding} ~ '^[0-9a-f]{64}$'`),
  check('payment_intents_amount_minor_check', sql`${table.amountMinor} BETWEEN 1 AND 9007199254740991`),
  check('payment_intents_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
  check('payment_intents_mode_check', sql`${table.mode} IN ('capture', 'authorize')`),
  check('payment_intents_provider_intent_id_check', sql`char_length(${table.providerIntentId}) BETWEEN 1 AND 256`),
  check('payment_intents_client_ciphertext_check', sql`octet_length(${table.clientCiphertext}) > 0`),
  check('payment_intents_client_key_version_check', sql`${table.clientKeyVersion} > 0`),
  check('payment_intents_state_check', sql`
    (${table.claimToken} IS NOT NULL AND ${table.claimUntil} IS NOT NULL AND ${table.providerIntentId} IS NULL
      AND ${table.clientCiphertext} IS NULL AND ${table.clientKeyVersion} IS NULL AND ${table.expiresAt} IS NULL AND ${table.consumedBy} IS NULL)
    OR
    (${table.claimToken} IS NULL AND ${table.claimUntil} IS NULL AND ${table.providerIntentId} IS NOT NULL
      AND ${table.clientCiphertext} IS NOT NULL AND ${table.clientKeyVersion} IS NOT NULL AND ${table.expiresAt} IS NOT NULL)
  `),
  tenantPolicy(table.tenantId),
]).enableRLS()

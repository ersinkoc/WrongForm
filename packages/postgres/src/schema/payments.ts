import { sql } from 'drizzle-orm'
import { bigint, boolean, check, foreignKey, index, integer, primaryKey, text, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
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
  createIsIdempotent: boolean('create_is_idempotent').notNull().default(true),
  checkoutDataCiphertext: bytea('checkout_data_ciphertext'),
  checkoutDataKeyVersion: integer('checkout_data_key_version'),
}, table => [
  unique('payment_intents_tenant_id_id_key').on(table.tenantId, table.id),
  unique('payment_intents_tenant_id_session_id_quote_hash_key').on(table.tenantId, table.sessionId, table.quoteHash),
  unique('payment_intents_tenant_id_provider_provider_intent_id_key').on(table.tenantId, table.provider, table.providerIntentId),
  unique('payment_intents_tenant_id_consumed_by_key').on(table.tenantId, table.consumedBy),
  index('payment_intents_inbox_idx').on(table.tenantId, table.formId, table.consumedBy).where(sql`${table.consumedBy} IS NOT NULL`),
  check('payment_intents_id_check', sql`${table.id} ~ '^pmt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('payment_intents_quote_hash_check', sql`${table.quoteHash} ~ '^[0-9a-f]{64}$'`),
  check('payment_intents_provider_binding_check', sql`${table.providerBinding} ~ '^[0-9a-f]{64}$'`),
  check('payment_intents_amount_minor_check', sql`${table.amountMinor} BETWEEN 1 AND 9007199254740991`),
  check('payment_intents_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
  check('payment_intents_mode_check', sql`${table.mode} IN ('capture', 'authorize')`),
  check('payment_intents_provider_intent_id_check', sql`char_length(${table.providerIntentId}) BETWEEN 1 AND 256`),
  check('payment_intents_client_ciphertext_check', sql`octet_length(${table.clientCiphertext}) > 0`),
  check('payment_intents_client_key_version_check', sql`${table.clientKeyVersion} > 0`),
  check('payment_intents_checkout_data_check', sql`
    (${table.checkoutDataCiphertext} IS NULL AND ${table.checkoutDataKeyVersion} IS NULL)
    OR (${table.checkoutDataCiphertext} IS NOT NULL AND octet_length(${table.checkoutDataCiphertext}) > 0
      AND ${table.checkoutDataKeyVersion} IS NOT NULL AND ${table.checkoutDataKeyVersion} > 0)
  `),
  check('payment_intents_state_check', sql`
    (${table.claimToken} IS NOT NULL AND ${table.claimUntil} IS NOT NULL AND ${table.providerIntentId} IS NULL
      AND ${table.clientCiphertext} IS NULL AND ${table.clientKeyVersion} IS NULL AND ${table.expiresAt} IS NULL AND ${table.consumedBy} IS NULL)
    OR
    (${table.claimToken} IS NULL AND ${table.claimUntil} IS NULL AND ${table.providerIntentId} IS NOT NULL
      AND ${table.clientCiphertext} IS NOT NULL AND ${table.clientKeyVersion} IS NOT NULL AND ${table.expiresAt} IS NOT NULL)
  `),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const paymentProviderEvents = core.table('payment_provider_events', {
  tenantId: text('tenant_id').notNull(),
  provider: text('provider').notNull(),
  deliveryId: text('delivery_id').notNull(),
  paymentId: text('payment_id').notNull(),
  status: text('status', { enum: ['captured', 'failed', 'refunded'] }).notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  receivedAt: timestamptz('received_at').notNull().default(sql`statement_timestamp()`),
}, table => [
  primaryKey({ name: 'payment_provider_events_pkey', columns: [table.tenantId, table.provider, table.deliveryId] }),
  foreignKey({ name: 'payment_provider_events_payment_fkey', columns: [table.tenantId, table.paymentId],
    foreignColumns: [paymentIntents.tenantId, paymentIntents.id] }),
  index('payment_provider_events_payment_idx').on(table.tenantId, table.paymentId),
  check('payment_provider_events_delivery_id_check', sql`char_length(${table.deliveryId}) BETWEEN 1 AND 256`),
  check('payment_provider_events_status_check', sql`${table.status} IN ('captured', 'failed', 'refunded')`),
  check('payment_provider_events_amount_minor_check', sql`${table.amountMinor} BETWEEN 1 AND 9007199254740991`),
  check('payment_provider_events_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const paymentRefunds = core.table('payment_refunds', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  paymentId: text('payment_id').notNull(),
  requestKeyHash: text('request_key_hash').notNull(),
  requestedMinor: bigint('requested_minor', { mode: 'number' }),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  currency: text('currency').notNull(),
  status: text('status', { enum: ['reserved', 'pending', 'succeeded', 'failed'] }).notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  claimToken: uuid('claim_token'),
  claimUntil: timestamptz('claim_until'),
  providerRefundId: text('provider_refund_id'),
  createIsIdempotent: boolean('create_is_idempotent').notNull().default(true),
}, table => [
  unique('payment_refunds_tenant_id_payment_id_request_key_hash_key').on(table.tenantId, table.paymentId, table.requestKeyHash),
  unique('payment_refunds_tenant_id_payment_id_provider_refund_id_key').on(table.tenantId, table.paymentId, table.providerRefundId),
  uniqueIndex('payment_refunds_unresolved_idx').on(table.tenantId, table.paymentId).where(sql`${table.status} IN ('reserved', 'pending')`),
  foreignKey({ name: 'payment_refunds_payment_fkey', columns: [table.tenantId, table.paymentId], foreignColumns: [paymentIntents.tenantId, paymentIntents.id] }),
  check('payment_refunds_id_check', sql`${table.id} ~ '^prf_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('payment_refunds_request_key_hash_check', sql`${table.requestKeyHash} ~ '^[0-9a-f]{64}$'`),
  check('payment_refunds_requested_minor_check', sql`${table.requestedMinor} BETWEEN 1 AND 9007199254740991`),
  check('payment_refunds_amount_minor_check', sql`${table.amountMinor} BETWEEN 1 AND 9007199254740991`),
  check('payment_refunds_currency_check', sql`${table.currency} ~ '^[A-Z]{3}$'`),
  check('payment_refunds_status_check', sql`${table.status} IN ('reserved', 'pending', 'succeeded', 'failed')`),
  check('payment_refunds_provider_refund_id_check', sql`char_length(${table.providerRefundId}) BETWEEN 1 AND 256`),
  check('payment_refunds_state_check', sql`
    (${table.status} = 'reserved' AND ${table.claimToken} IS NOT NULL AND ${table.claimUntil} IS NOT NULL AND ${table.providerRefundId} IS NULL)
    OR (${table.status} <> 'reserved' AND ${table.claimToken} IS NULL AND ${table.claimUntil} IS NULL AND ${table.providerRefundId} IS NOT NULL)
  `),
  tenantPolicy(table.tenantId),
]).enableRLS()

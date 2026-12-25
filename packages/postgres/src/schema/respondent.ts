import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, primaryKey, text, unique, uniqueIndex } from 'drizzle-orm/pg-core'
import { accessLinks } from './access-links.js'
import { formVersions } from './builder.js'
import { bytea, core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const respondentSessionLocations = core.table('respondent_session_locations', {
  sessionId: text('session_id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  resumeRouteDigest: text('resume_route_digest'),
}, table => [
  check('respondent_session_locations_session_id_check', sql`${table.sessionId} ~ '^rs_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('respondent_session_locations_resume_route_check', sql`${table.resumeRouteDigest} ~ '^[0-9a-f]{64}$'`),
  index('respondent_session_locations_tenant_idx').on(table.tenantId),
  uniqueIndex('respondent_session_locations_resume_route_idx').on(table.resumeRouteDigest),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const respondentSessions = core.table('respondent_sessions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  formVersionId: text('form_version_id').notNull(),
  linkId: text('link_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  nowAnchor: timestamptz('now_anchor').notNull(),
  initialValues: jsonObject('initial_values').notNull().default({}),
  lockedKeys: text('locked_keys').array().notNull().default(sql`'{}'`),
  resumeTokenHash: text('resume_token_hash'),
  verified: jsonObject('verified').notNull().default({}),
  ipHash: text('ip_hash'),
  uaHash: text('ua_hash'),
  locale: text('locale').notNull(),
  expiresAt: timestamptz('expires_at').notNull(),
  startedAt: timestamptz('started_at').notNull().defaultNow(),
  lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
  linkContext: jsonObject('link_context').notNull().default({ prefill: {}, url: {} }),
  verificationFailures: integer('verification_failures').notNull().default(0),
  resumeLocatorHash: text('resume_locator_hash'),
  resumeExpiresAt: timestamptz('resume_expires_at'),
  resumeRecipientCiphertext: bytea('resume_recipient_ciphertext'),
  resumeKeyVersion: integer('resume_key_version'),
  pageClock: jsonObject('page_clock').notNull().default({}),
}, table => [
  check('respondent_sessions_id_check', sql`${table.id} ~ '^rs_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('respondent_sessions_token_hash_check', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_sessions_initial_values_check', sql`jsonb_typeof(${table.initialValues}) = 'object'`),
  check('respondent_sessions_resume_token_hash_check', sql`${table.resumeTokenHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_sessions_resume_recovery_check', sql`
    (${table.resumeLocatorHash} IS NULL AND ${table.resumeRecipientCiphertext} IS NULL AND ${table.resumeKeyVersion} IS NULL AND ${table.resumeExpiresAt} IS NULL)
    OR (${table.resumeLocatorHash} IS NOT NULL AND ${table.resumeLocatorHash} ~ '^[0-9a-f]{64}$'
      AND ${table.resumeRecipientCiphertext} IS NOT NULL AND ${table.resumeKeyVersion} IS NOT NULL AND ${table.resumeKeyVersion} > 0
      AND ((${table.resumeTokenHash} IS NULL AND ${table.resumeExpiresAt} IS NULL) OR (${table.resumeTokenHash} IS NOT NULL AND ${table.resumeExpiresAt} IS NOT NULL)))`),
  check('respondent_sessions_verification_failures_check', sql`${table.verificationFailures} BETWEEN 0 AND 5`),
  check('respondent_sessions_verified_check', sql`jsonb_typeof(${table.verified}) = 'object'`),
  check('respondent_sessions_ip_hash_check', sql`${table.ipHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_sessions_ua_hash_check', sql`${table.uaHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_sessions_link_context_check', sql`jsonb_typeof(${table.linkContext}) = 'object'
    AND jsonb_typeof(${table.linkContext}->'prefill') IS NOT DISTINCT FROM 'object'
    AND jsonb_typeof(${table.linkContext}->'url') IS NOT DISTINCT FROM 'object'`),
  check('respondent_sessions_page_clock_check', sql`jsonb_typeof(${table.pageClock}) = 'object'`),
  check('respondent_sessions_times_check', sql`${table.lastSeenAt} >= ${table.startedAt} AND ${table.expiresAt} > ${table.startedAt}`),
  unique('respondent_sessions_token_hash_key').on(table.tokenHash),
  unique('respondent_sessions_resume_token_hash_key').on(table.resumeTokenHash),
  unique('respondent_sessions_tenant_id_id_key').on(table.tenantId, table.id),
  foreignKey({ name: 'respondent_sessions_link_fkey', columns: [table.tenantId, table.formId, table.linkId],
    foreignColumns: [accessLinks.tenantId, accessLinks.formId, accessLinks.id] }),
  foreignKey({ name: 'respondent_sessions_version_fkey', columns: [table.tenantId, table.formId, table.formVersionId],
    foreignColumns: [formVersions.tenantId, formVersions.formId, formVersions.id] }),
  index('respondent_sessions_expiry_idx').on(table.tenantId, table.expiresAt),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const respondentDrafts = core.table('respondent_drafts', {
  sessionId: text('session_id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  values: jsonObject('values').notNull(),
  currentPageId: text('current_page_id'),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  expiresAt: timestamptz('expires_at').notNull(),
  encryptedValues: bytea('encrypted_values'),
  keyVersion: integer('key_version'),
}, table => [
  check('respondent_drafts_values_check', sql`jsonb_typeof(${table.values}) = 'object'`),
  check('respondent_drafts_encryption_check', sql`(${table.encryptedValues} IS NULL AND ${table.keyVersion} IS NULL)
    OR (${table.encryptedValues} IS NOT NULL AND ${table.keyVersion} IS NOT NULL AND ${table.keyVersion} > 0 AND ${table.values} = '{}'::jsonb)`),
  check('respondent_drafts_current_page_id_check', sql`${table.currentPageId} ~ '^pg_[0-9A-HJKMNP-TV-Z]{1,26}$'`),
  foreignKey({ name: 'respondent_drafts_session_fkey', columns: [table.tenantId, table.sessionId],
    foreignColumns: [respondentSessions.tenantId, respondentSessions.id] }),
  index('respondent_drafts_expiry_idx').on(table.expiresAt, table.tenantId, table.sessionId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const respondentVerifications = core.table('respondent_verifications', {
  tenantId: text('tenant_id').notNull(),
  sessionId: text('session_id').notNull(),
  channel: text('channel', { enum: ['email', 'phone'] }).notNull(),
  nonce: text('nonce').notNull(),
  codeHash: text('code_hash').notNull(),
  recipientCiphertext: bytea('recipient_ciphertext').notNull(),
  keyVersion: integer('key_version').notNull(),
  issuedAt: timestamptz('issued_at').notNull(),
  expiresAt: timestamptz('expires_at').notNull(),
  closedAt: timestamptz('closed_at'),
}, table => [
  primaryKey({ name: 'respondent_verifications_pkey', columns: [table.tenantId, table.sessionId, table.channel] }),
  check('respondent_verifications_channel_check', sql`${table.channel} IN ('email', 'phone')`),
  check('respondent_verifications_nonce_check', sql`${table.nonce} ~ '^[A-Za-z0-9_-]{43}$'`),
  check('respondent_verifications_code_hash_check', sql`${table.codeHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_verifications_recipient_ciphertext_check', sql`octet_length(${table.recipientCiphertext}) >= 30`),
  check('respondent_verifications_key_version_check', sql`${table.keyVersion} > 0`),
  check('respondent_verifications_times_check', sql`${table.expiresAt} > ${table.issuedAt} AND ${table.expiresAt} <= ${table.issuedAt} + interval '10 minutes'
    AND (${table.closedAt} IS NULL OR ${table.closedAt} >= ${table.issuedAt})`),
  foreignKey({ name: 'respondent_verifications_session_fkey', columns: [table.tenantId, table.sessionId],
    foreignColumns: [respondentSessions.tenantId, respondentSessions.id] }),
  index('respondent_verifications_expiry_idx').on(table.expiresAt, table.tenantId, table.sessionId, table.channel),
  tenantPolicy(table.tenantId),
]).enableRLS()

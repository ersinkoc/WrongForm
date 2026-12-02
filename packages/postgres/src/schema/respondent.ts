import { sql } from 'drizzle-orm'
import { check, foreignKey, index, text, unique } from 'drizzle-orm/pg-core'
import { accessLinks } from './access-links.js'
import { formVersions } from './builder.js'
import { core, jsonObject, tenantPolicy, timestamptz } from './common.js'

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
}, table => [
  check('respondent_sessions_id_check', sql`${table.id} ~ '^rs_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('respondent_sessions_token_hash_check', sql`${table.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_sessions_initial_values_check', sql`jsonb_typeof(${table.initialValues}) = 'object'`),
  check('respondent_sessions_resume_token_hash_check', sql`${table.resumeTokenHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_sessions_verified_check', sql`jsonb_typeof(${table.verified}) = 'object'`),
  check('respondent_sessions_ip_hash_check', sql`${table.ipHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_sessions_ua_hash_check', sql`${table.uaHash} ~ '^[0-9a-f]{64}$'`),
  check('respondent_sessions_link_context_check', sql`jsonb_typeof(${table.linkContext}) = 'object'
    AND jsonb_typeof(${table.linkContext}->'prefill') IS NOT DISTINCT FROM 'object'
    AND jsonb_typeof(${table.linkContext}->'url') IS NOT DISTINCT FROM 'object'`),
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
}, table => [
  check('respondent_drafts_values_check', sql`jsonb_typeof(${table.values}) = 'object'`),
  check('respondent_drafts_current_page_id_check', sql`${table.currentPageId} ~ '^pg_[0-9A-HJKMNP-TV-Z]{1,26}$'`),
  foreignKey({ name: 'respondent_drafts_session_fkey', columns: [table.tenantId, table.sessionId],
    foreignColumns: [respondentSessions.tenantId, respondentSessions.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

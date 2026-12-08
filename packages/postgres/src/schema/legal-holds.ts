import { sql } from 'drizzle-orm'
import { check, text, uniqueIndex } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'

export const legalHolds = core.table('legal_holds', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  subjectType: text('subject_type').notNull(),
  subjectId: text('subject_id').notNull(),
  reason: text('reason').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: timestamptz('created_at').notNull().default(sql`statement_timestamp()`),
  releasedAt: timestamptz('released_at'),
  releasedBy: text('released_by'),
}, table => [
  check('legal_holds_id_check', sql`${table.id} ~ '^lhd_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('legal_holds_subject_type_check', sql`${table.subjectType} IN ('form','submission')`),
  check('legal_holds_reason_check', sql`length(btrim(${table.reason})) > 0 AND octet_length(${table.reason}) <= 4096`),
  check('legal_holds_created_by_check', sql`${table.createdBy} ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('legal_holds_released_by_check', sql`${table.releasedBy} ~ '^usr_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('legal_holds_release_check', sql`(${table.releasedAt} IS NULL) = (${table.releasedBy} IS NULL) AND ${table.releasedAt} >= ${table.createdAt}`),
  uniqueIndex('legal_holds_active_subject_unique').on(table.tenantId, table.subjectType, table.subjectId).where(sql`${table.releasedAt} IS NULL`),
  tenantPolicy(table.tenantId),
]).enableRLS()

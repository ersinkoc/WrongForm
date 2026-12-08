import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, jsonb, text } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'
import { tenantUserReferences } from './tenant-user-references.js'

export const aiThreads = core.table('ai_threads', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
  userId: text('user_id').notNull(),
  subjectType: text('subject_type', { enum: ['form', 'submission', 'dataset'] }).notNull(),
  subjectId: text('subject_id').notNull(),
  feature: text('feature').notNull(),
  messages: jsonb('messages').$type<readonly unknown[]>().notNull().default([]),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
}, table => [
  foreignKey({ name: 'ai_threads_recipient_fkey', columns: [table.tenantId, table.userId],
    foreignColumns: [tenantUserReferences.tenantId, tenantUserReferences.userId] }),
  check('ai_threads_id_check', sql`${table.id} ~ '^ath_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('ai_threads_subject_type_check', sql`${table.subjectType} IN ('form', 'submission', 'dataset')`),
  check('ai_threads_subject_id_check', sql`char_length(${table.subjectId}) BETWEEN 1 AND 128`),
  check('ai_threads_feature_check', sql`char_length(${table.feature}) BETWEEN 1 AND 128`),
  check('ai_threads_messages_check', sql`CASE WHEN jsonb_typeof(${table.messages}) = 'array' THEN jsonb_array_length(${table.messages}) <= 200 ELSE false END`),
  check('ai_threads_revision_check', sql`${table.revision} >= 1`),
  index('ai_threads_owner_subject_idx').on(table.tenantId, table.userId, table.subjectType, table.subjectId, table.feature,
    table.updatedAt.desc(), table.id.desc()),
  tenantPolicy(table.tenantId),
]).enableRLS()

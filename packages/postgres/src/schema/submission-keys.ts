import { sql } from 'drizzle-orm'
import { bigint, boolean, check, text, unique } from 'drizzle-orm/pg-core'
import { core, tenantPolicy, timestamptz } from './common.js'

export const submissionKeys = core.table('submission_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  number: bigint('number', { mode: 'number' }).notNull(),
  createdAt: timestamptz('created_at').notNull(),
  editTokenHash: text('edit_token_hash'),
  trackingTokenHash: text('tracking_token_hash'),
}, table => [
  check('submission_keys_id_check', sql`${table.id} ~ '^sub_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('submission_keys_number_check', sql`${table.number} BETWEEN 1 AND 9007199254740991`),
  check('submission_keys_edit_token_hash_check', sql`${table.editTokenHash} ~ '^[0-9a-f]{64}$'`),
  check('submission_keys_tracking_token_hash_check', sql`${table.trackingTokenHash} ~ '^[0-9a-f]{64}$'`),
  unique('submission_keys_tenant_id_id_key').on(table.tenantId, table.id),
  unique('submission_keys_form_id_number_key').on(table.formId, table.number),
  unique('submission_keys_edit_token_hash_key').on(table.editTokenHash),
  unique('submission_keys_tracking_token_hash_key').on(table.trackingTokenHash),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const submissionPartitionState = core.table('submission_partition_state', {
  singleton: boolean('singleton').primaryKey(),
  sourceOid: text('source_oid').notNull(),
  shadowOid: text('shadow_oid').notNull(),
  lastSubmissionId: text('last_submission_id'),
  copyComplete: boolean('copy_complete').notNull().default(false),
  startedAt: timestamptz('started_at').notNull().defaultNow(),
}, table => [check('submission_partition_state_singleton_check', sql`${table.singleton}`)])

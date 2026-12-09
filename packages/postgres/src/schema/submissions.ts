import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, integer, primaryKey, text, unique } from 'drizzle-orm/pg-core'
import { accessLinks } from './access-links.js'
import { forms, formVersions } from './builder.js'
import { bytea, citext, core, jsonObject, tenantPolicy, timestamptz } from './common.js'
import { tenants } from './identity.js'
import { respondentSessions } from './respondent.js'
import { workflowTasks } from './workflows.js'

export const responseTrackingLocations = core.table('response_tracking_locations', {
  routeDigest: text('route_digest').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
}, table => [
  check('response_tracking_locations_route_digest_check', sql`${table.routeDigest} ~ '^[0-9a-f]{64}$'`),
  index('response_tracking_locations_tenant_idx').on(table.tenantId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const responseEditLocations = core.table('response_edit_locations', {
  routeDigest: text('route_digest').primaryKey(),
  tenantId: text('tenant_id').notNull().references(() => tenants.id),
}, table => [
  check('response_edit_locations_route_digest_check', sql`${table.routeDigest} ~ '^[0-9a-f]{64}$'`),
  index('response_edit_locations_tenant_idx').on(table.tenantId),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const submissionMonthlyUsage = core.table('submission_monthly_usage', {
  tenantId: text('tenant_id').notNull(),
  period: text('period').notNull(),
  acceptedCount: bigint('accepted_count', { mode: 'number' }).notNull(),
}, table => [
  primaryKey({ columns: [table.tenantId, table.period] }),
  check('submission_monthly_usage_period_check', sql`${table.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check('submission_monthly_usage_accepted_count_check', sql`${table.acceptedCount} BETWEEN 1 AND 9007199254740991`),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const submissions = core.table('submissions', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  formVersionId: text('form_version_id').notNull(),
  number: bigint('number', { mode: 'number' }).notNull(),
  linkId: text('link_id'),
  sessionId: text('session_id'),
  status: text('status').notNull().default('new'),
  values: jsonObject('values').notNull(),
  encryptedValues: bytea('encrypted_values'),
  keyVersion: integer('key_version'),
  meta: jsonObject('meta').notNull(),
  respondentEmail: citext('respondent_email'),
  tags: text('tags').array().notNull().default(sql`'{}'`),
  assigneeId: text('assignee_id'),
  editTokenHash: text('edit_token_hash'),
  editTokenExpiresAt: timestamptz('edit_token_expires_at'),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  deletedAt: timestamptz('deleted_at'),
  anonymizedAt: timestamptz('anonymized_at'),
  verifiedEmailHash: text('verified_email_hash'),
  verifiedPhoneHash: text('verified_phone_hash'),
  revision: bigint('revision', { mode: 'bigint' }).notNull().default(1n),
  contentRevision: bigint('content_revision', { mode: 'bigint' }).notNull().default(1n),
  trackingTokenHash: text('tracking_token_hash'),
  receiptRecipient: bytea('receipt_recipient'),
  receiptRecipientKeyVersion: integer('receipt_recipient_key_version'),
  protectedEmailHashes: text('protected_email_hashes').array().notNull().default(sql`'{}'`),
}, table => [
  check('submissions_id_check', sql`${table.id} ~ '^sub_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('submissions_number_check', sql`${table.number} BETWEEN 1 AND 9007199254740991`),
  check('submissions_status_check', sql`${table.status} <> ''`),
  check('submissions_revision_check', sql`${table.revision} > 0`),
  check('submissions_content_revision_check', sql`${table.contentRevision} > 0`),
  check('submissions_values_check', sql`jsonb_typeof(${table.values}) = 'object'`),
  check('submissions_meta_check', sql`jsonb_typeof(${table.meta}) = 'object'`),
  check('submissions_verified_email_hash_check', sql`${table.verifiedEmailHash} ~ '^[0-9a-f]{64}$'`),
  check('submissions_verified_phone_hash_check', sql`${table.verifiedPhoneHash} ~ '^[0-9a-f]{64}$'`),
  check('submissions_tracking_token_hash_check', sql`${table.trackingTokenHash} ~ '^[0-9a-f]{64}$'`),
  check('submissions_edit_token_hash_check', sql`${table.editTokenHash} ~ '^[0-9a-f]{64}$'`),
  check('submissions_edit_token_check', sql`(${table.editTokenHash} IS NULL) = (${table.editTokenExpiresAt} IS NULL)`),
  check('submissions_encryption_check', sql`(${table.encryptedValues} IS NULL) = (${table.keyVersion} IS NULL)
    AND (${table.keyVersion} IS NULL OR ${table.keyVersion} > 0)`),
  check('submissions_receipt_recipient_check', sql`(${table.receiptRecipient} IS NULL) = (${table.receiptRecipientKeyVersion} IS NULL)
    AND (${table.receiptRecipientKeyVersion} IS NULL OR ${table.receiptRecipientKeyVersion} > 0)
    AND (${table.anonymizedAt} IS NULL OR ${table.receiptRecipient} IS NULL)`),
  check('submissions_protected_email_hashes_check', sql`array_position(${table.protectedEmailHashes}, NULL) IS NULL
    AND array_to_string(${table.protectedEmailHashes}, ',') ~ '^([0-9a-f]{64}(,[0-9a-f]{64})*)?$'
    AND (${table.anonymizedAt} IS NULL OR cardinality(${table.protectedEmailHashes}) = 0)`),
  index('submissions_protected_email_hashes_idx').using('gin', table.protectedEmailHashes).where(sql`${table.anonymizedAt} IS NULL`),
  unique('submissions_form_id_number_key').on(table.formId, table.number),
  unique('submissions_tenant_id_id_key').on(table.tenantId, table.id),
  unique('submissions_edit_token_hash_key').on(table.editTokenHash),
  unique('submissions_tracking_token_hash_key').on(table.trackingTokenHash),
  foreignKey({ name: 'submissions_version_fkey', columns: [table.tenantId, table.formId, table.formVersionId],
    foreignColumns: [formVersions.tenantId, formVersions.formId, formVersions.id] }),
  foreignKey({ name: 'submissions_link_fkey', columns: [table.tenantId, table.formId, table.linkId],
    foreignColumns: [accessLinks.tenantId, accessLinks.formId, accessLinks.id] }),
  foreignKey({ name: 'submissions_session_fkey', columns: [table.tenantId, table.sessionId],
    foreignColumns: [respondentSessions.tenantId, respondentSessions.id] }),
  index('submissions_form_created_idx').on(table.tenantId, table.formId, table.createdAt.desc()),
  index('submissions_form_status_idx').on(table.tenantId, table.formId, table.status),
  index('submissions_inbox_order_idx').on(table.tenantId, table.formId, table.createdAt.desc().nullsLast(), table.id.desc())
    .where(sql`${table.deletedAt} IS NULL`),
  index('submissions_inbox_status_order_idx').on(table.tenantId, table.formId, table.status, table.createdAt.desc().nullsLast(), table.id.desc())
    .where(sql`${table.deletedAt} IS NULL`),
  index('submissions_email_idx').on(table.tenantId, table.respondentEmail),
  index('submissions_privacy_scan_idx').on(table.tenantId, table.formVersionId, table.id).where(sql`${table.anonymizedAt} IS NULL`),
  index('submissions_session_limit_idx').on(table.tenantId, table.formId, table.sessionId).where(sql`${table.sessionId} IS NOT NULL`),
  index('submissions_verified_email_limit_idx').on(table.tenantId, table.formId, table.verifiedEmailHash).where(sql`${table.verifiedEmailHash} IS NOT NULL`),
  index('submissions_verified_phone_limit_idx').on(table.tenantId, table.formId, table.verifiedPhoneHash).where(sql`${table.verifiedPhoneHash} IS NOT NULL`),
  index('submissions_values_idx').using('gin', table.values.op('jsonb_path_ops')),
  index('submissions_tags_idx').using('gin', table.tags),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const formSubmissionCounters = core.table('form_submission_counters', {
  formId: text('form_id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  lastNumber: bigint('last_number', { mode: 'number' }).notNull(),
}, table => [
  check('form_submission_counters_last_number_check', sql`${table.lastNumber} BETWEEN 1 AND 9007199254740991`),
  foreignKey({ name: 'form_submission_counters_form_fkey', columns: [table.tenantId, table.formId],
    foreignColumns: [forms.tenantId, forms.id] }),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const submissionEvents = core.table('submission_events', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  submissionId: text('submission_id').notNull(),
  type: text('type').notNull(),
  actor: jsonObject('actor').notNull(),
  data: jsonObject('data').notNull().default({}),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
}, table => [
  check('submission_events_id_check', sql`${table.id} ~ '^evt_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('submission_events_type_check', sql`${table.type} <> ''`),
  check('submission_events_actor_check', sql`jsonb_typeof(${table.actor}) = 'object'`),
  check('submission_events_data_check', sql`jsonb_typeof(${table.data}) = 'object'`),
  foreignKey({ name: 'submission_events_submission_fkey', columns: [table.tenantId, table.submissionId],
    foreignColumns: [submissions.tenantId, submissions.id] }),
  index('submission_events_timeline_idx').on(table.tenantId, table.submissionId, table.createdAt, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const savedViews = core.table('saved_views', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  formId: text('form_id').notNull(),
  ownerId: text('owner_id'),
  name: text('name').notNull(),
  query: jsonObject('query').notNull(),
  revision: bigint('revision', { mode: 'number' }).notNull().default(1),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
}, table => [
  check('saved_views_id_check', sql`${table.id} ~ '^svw_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('saved_views_owner_id_check', sql`${table.ownerId} <> ''`),
  check('saved_views_name_check', sql`char_length(btrim(${table.name})) BETWEEN 1 AND 120`),
  check('saved_views_query_check', sql`jsonb_typeof(${table.query}) = 'object'`),
  check('saved_views_revision_check', sql`${table.revision} BETWEEN 1 AND 9007199254740991`),
  foreignKey({ name: 'saved_views_form_fkey', columns: [table.tenantId, table.formId], foreignColumns: [forms.tenantId, forms.id] }),
  index('saved_views_form_idx').on(table.tenantId, table.formId, table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

export const submissionCorrectionRequests = core.table('submission_correction_requests', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  submissionId: text('submission_id').notNull(),
  note: text('note').notNull(),
  fieldKeys: text('field_keys').array(),
  tokenDigest: text('token_digest').notNull().unique(),
  createdAt: timestamptz('created_at').notNull(),
  expiresAt: timestamptz('expires_at').notNull(),
  completedAt: timestamptz('completed_at'),
  workflowTaskId: text('workflow_task_id').unique(),
  authorizationNonce: text('authorization_nonce'),
  authorizationDigest: text('authorization_digest'),
  editorDigest: text('editor_digest'),
  authorizationExpiresAt: timestamptz('authorization_expires_at'),
}, table => [
  check('submission_correction_requests_id_check', sql`${table.id} ~ '^cor_[0-9A-HJKMNP-TV-Z]{26}$'`),
  check('submission_correction_requests_note_check', sql`char_length(btrim(${table.note})) BETWEEN 1 AND 2000`),
  check('submission_correction_requests_field_keys_check', sql`cardinality(${table.fieldKeys}) BETWEEN 1 AND 200 AND array_position(${table.fieldKeys}, NULL) IS NULL`),
  check('submission_correction_requests_token_digest_check', sql`${table.tokenDigest} ~ '^[0-9a-f]{64}$'`),
  check('correction_authorization_check', sql`
    (${table.authorizationNonce} IS NULL AND ${table.authorizationDigest} IS NULL AND ${table.editorDigest} IS NULL AND ${table.authorizationExpiresAt} IS NULL)
    OR (${table.authorizationNonce} IS NOT NULL AND ${table.authorizationNonce} ~ '^[A-Za-z0-9_-]{43}$'
      AND ${table.authorizationExpiresAt} IS NOT NULL AND ${table.authorizationExpiresAt} <= ${table.expiresAt}
      AND ((${table.authorizationDigest} IS NOT NULL AND ${table.authorizationDigest} ~ '^[0-9a-f]{64}$' AND ${table.editorDigest} IS NULL)
        OR (${table.authorizationDigest} IS NULL AND ${table.editorDigest} IS NOT NULL AND ${table.editorDigest} ~ '^[0-9a-f]{64}$')))`),
  check('correction_requests_window_check', sql`${table.expiresAt} > ${table.createdAt} AND
    (${table.completedAt} IS NULL OR (${table.completedAt} >= ${table.createdAt} AND ${table.completedAt} < ${table.expiresAt}))`),
  foreignKey({ name: 'correction_requests_submission_fkey', columns: [table.tenantId, table.submissionId],
    foreignColumns: [submissions.tenantId, submissions.id] }),
  foreignKey({ name: 'correction_requests_workflow_task_fkey', columns: [table.tenantId, table.workflowTaskId],
    foreignColumns: [workflowTasks.tenantId, workflowTasks.id] }),
  index('correction_requests_submission_idx').on(table.tenantId, table.submissionId, table.createdAt.desc(), table.id),
  tenantPolicy(table.tenantId),
]).enableRLS()

import { v } from '@oxog/vld'
import { submissionEditContextSchema } from '@wrongform/builder-core/query'
import { appendAudit, can, migrateSchema, WfError } from '@wrongform/kernel'
import type { Actor, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { accessLinkKindSchema } from '../../api/schemas/access-links.js'
import { rawRespondentValuesSchema, respondentLinkContextSchema, respondentVerifiedSchema } from '../../api/schemas/respondent.js'
import type { FormScope } from '../forms/form-access.js'
import { lockedRuntimeBundles } from '../respondent/bootstrap.js'
import { verifiedFieldValues } from '../respondent/verification-fields.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import type { SubmissionValueEdit } from './metadata.js'
import { validateEditedSubmissionFiles } from './submission-files.js'
import { publishedValidationScope } from './submission-scope.js'
import type { createSubmissionValueValidation } from './submission-validation.js'
import { submissionValueChanges } from './value-changes.js'

const storedEdit = v.strictObject({
  values: rawRespondentValuesSchema, title: v.string(), versionId: v.string(), version: v.number().int().positive(), schema: v.unknown(),
  pluginLock: v.record(v.string()), sessionId: v.string(), linkId: v.string(), kind: accessLinkKindSchema, locale: v.string().nullable(),
  nowAnchor: v.date(), expiresAt: v.date(), initialValues: rawRespondentValuesSchema, lockedKeys: v.array(v.string()),
  linkContext: respondentLinkContextSchema, verified: respondentVerifiedSchema, verifiedRecipient: v.boolean(),
  protectedStorage: v.boolean(),
})

export async function readSubmissionEditScope(tx: SqlExecutor, tenantId: string, formId: string, id: string, kernel: Pick<WrongformKernel, 'isCurrentPlugin'>) {
  const [record] = await tx.query(`
    SELECT s."values", f.title, fv.id AS "versionId", fv.version, fv.schema, fv.plugin_lock AS "pluginLock",
      COALESCE(rs.id, s.id) AS "sessionId", COALESCE(s.link_id, s.id) AS "linkId", COALESCE(l.kind, 'public') AS kind,
      COALESCE(rs.locale, s.meta->>'locale') AS locale, COALESCE(rs.now_anchor, s.created_at) AS "nowAnchor",
      COALESCE(rs.expires_at, s.created_at) AS "expiresAt", COALESCE(rs.initial_values, '{}'::jsonb) AS "initialValues",
      COALESCE(rs.locked_keys, '{}'::text[]) AS "lockedKeys", COALESCE(rs.link_context, '{"prefill":{},"url":{}}'::jsonb) AS "linkContext",
      COALESCE(rs.verified, '{}'::jsonb) AS verified,
      s.verified_email_hash IS NOT NULL AND s.respondent_email IS NOT NULL AS "verifiedRecipient",
      s.encrypted_values IS NOT NULL AS "protectedStorage"
    FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    LEFT JOIN core.respondent_sessions rs ON rs.tenant_id = s.tenant_id AND rs.form_id = s.form_id AND rs.id = s.session_id
      AND rs.form_version_id = s.form_version_id
    LEFT JOIN core.access_links l ON l.tenant_id = s.tenant_id AND l.form_id = s.form_id AND l.id = s.link_id
    WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.id = $3 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  `, [tenantId, formId, id])
  if (!record) throw new WfError('submissions.not_found', 'The response was not found')
  const row = storedEdit.parse(record)
  if (row.protectedStorage) throw new WfError('conflict.protected_response_edit', 'This protected response cannot yet be changed')
  const schema = migrateSchema(row.schema)
  if (!schema.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  const locale = row.locale && schema.data.settings.locales.includes(row.locale) ? row.locale : schema.data.settings.defaultLocale
  const verifiedValues = verifiedFieldValues(schema.data, row.verified)
  const respondent: StoredRespondent = {
    form: { id: formId, title: row.title, versionId: row.versionId, version: row.version, schema: schema.data, pluginLock: row.pluginLock },
    link: { tenantId, id: row.linkId, kind: row.kind },
    session: { id: row.sessionId, locale, nowAnchor: row.nowAnchor, expiresAt: row.expiresAt, linkContext: row.linkContext,
      initialValues: { ...row.initialValues, ...verifiedValues }, lockedKeys: [...new Set([...row.lockedKeys, ...Object.keys(verifiedValues)])] },
    verified: row.verified,
  }
  return { ...await publishedValidationScope(tx, respondent, kernel), originalValues: row.values, verifiedRecipient: row.verifiedRecipient }
}

export type EditScope = Awaited<ReturnType<typeof readSubmissionEditScope>>

export async function readManagedSubmissionEditScope(tx: SqlExecutor, scope: FormScope,
  { formId, workspaceId, id }: { readonly formId: string; readonly workspaceId: string; readonly id: string },
  kernel: Pick<WrongformKernel, 'isCurrentPlugin'>, { audit = true }: { readonly audit?: boolean } = {}): Promise<EditScope> {
  const record = await readSubmissionEditScope(tx, scope.tenantId, formId, id, kernel)
  if (!Object.values(record.respondent.form.schema.nodes).some(node => node.kind === 'field' && node.sensitive)) return record
  if (!can(scope.permissions, 'submissions:read_sensitive', { workspaceId })) {
    throw new WfError('auth.forbidden', 'This response contains protected answers')
  }
  if (audit) {
    await appendAudit(tx, {
      tenantId: scope.tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'submission.sensitive_read',
      subject: { type: 'submission', id }, data: {}, occurredAt: scope.now.toISOString(),
    })
  }
  return record
}

export async function buildSubmissionEditContext(record: EditScope, kernel: Pick<WrongformKernel, 'listClientBundles'>) {
  const { form, session, verified, link } = record.respondent
  const { pluginLock, ...publication } = form
  const plugins = lockedRuntimeBundles(await kernel.listClientBundles(link.tenantId), pluginLock)
  return submissionEditContextSchema.parse({ form: publication, values: record.originalValues,
    session: { id: session.id, nowAnchor: session.nowAnchor.toISOString(), locale: session.locale, timezone: record.timezone },
    lockedKeys: session.lockedKeys, linkContext: session.linkContext, verified, plugins })
}

export async function validateSubmissionEdit(validate: ReturnType<typeof createSubmissionValueValidation>,
  { originalValues, respondent, timezone, enabled, datasets }: EditScope, values: Readonly<Record<string, unknown>>,
  actor: Actor, signal: AbortSignal): Promise<SubmissionValueEdit | undefined> {
  const validated = await validate({ ...originalValues, ...values }, respondent, timezone, enabled, signal, datasets, actor)
  validateEditedSubmissionFiles(respondent, originalValues, validated.values)
  const changes = submissionValueChanges(respondent.form.schema, originalValues, validated.values)
  if (changes.length) return { values: validated.values, changes }
}

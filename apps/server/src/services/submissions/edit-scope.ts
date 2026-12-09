import { v } from '@oxog/vld'
import type { FormSchema } from '@wrongform/builder-core'
import { submissionEditContextSchema } from '@wrongform/builder-core/query'
import { appendAudit, can, formValuesSchema, migrateSchema, WfError } from '@wrongform/kernel'
import type { Actor, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { accessLinkKindSchema } from '../../api/schemas/access-links.js'
import { rawRespondentValuesSchema, respondentLinkContextSchema } from '../../api/schemas/respondent.js'
import type { RespondentVerified } from '../../api/schemas/respondent.js'
import { requireFormPermission, requireFormWorkspace } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { lockedRuntimeBundles } from '../respondent/bootstrap.js'
import { verifiedFieldValues } from '../respondent/verification-fields.js'
import { publicVerifiedContacts, storedVerifiedContacts, verifiedContactKeys } from '../respondent/verified-contact.js'
import type { StoredRespondent } from '../respondent/session-access.js'
import type { SubmissionValueEdit } from './metadata.js'
import type { createProtectedResponseValues } from './protected-values.js'
import { projectedFields } from './submission-fields.js'
import { validateEditedSubmissionFiles } from './submission-files.js'
import { publishedValidationScope } from './submission-scope.js'
import type { createSubmissionValueValidation } from './submission-validation.js'
import { submissionValueChanges } from './value-changes.js'
import { hasVerifiedResponseEmail } from './verified-email.js'

const storedPublication = v.strictObject({
  title: v.string(), versionId: v.string(), version: v.number().int().positive(), schema: v.unknown(),
  pluginLock: v.record(v.string()), scriptLock: v.record(v.string(), v.unknown()).exactOptional(), sessionId: v.string(), linkId: v.string(), kind: accessLinkKindSchema, locale: v.string().nullable(),
  nowAnchor: v.date(), expiresAt: v.date(), initialValues: rawRespondentValuesSchema, lockedKeys: v.array(v.string()),
  linkContext: respondentLinkContextSchema, verified: storedVerifiedContacts, verifiedRecipient: v.boolean(),
})
const storedEdit = storedPublication.extend({
  values: rawRespondentValuesSchema, encryptedValues: v.instanceof(Uint8Array).nullable(), keyVersion: v.number().int().positive().nullable(),
})

type ProtectedReader = ReturnType<typeof createProtectedResponseValues>
type Reader = Pick<ProtectedReader, 'open'> & Partial<Pick<ProtectedReader, 'openVerifiedContacts'>>
interface EditAccess {
  readonly reader?: Reader
  readonly authorize?: (schema: FormSchema, protectedStorage: boolean) => Promise<void>
  readonly authority?: SqlExecutor
}

async function selectPublication(tx: SqlExecutor, tenantId: string, formId: string, id: string, withValues: boolean) {
  const [record] = await tx.query(`
    SELECT ${withValues ? 's."values", s.encrypted_values AS "encryptedValues", s.key_version AS "keyVersion",' : ''}
      f.title, fv.id AS "versionId", fv.version, fv.schema, fv.plugin_lock AS "pluginLock", fv.script_lock AS "scriptLock",
      COALESCE(rs.id, s.id) AS "sessionId", COALESCE(s.link_id, s.id) AS "linkId", COALESCE(l.kind, 'public') AS kind,
      COALESCE(rs.locale, s.meta->>'locale') AS locale, COALESCE(rs.now_anchor, s.created_at) AS "nowAnchor",
      COALESCE(rs.expires_at, s.created_at) AS "expiresAt", COALESCE(rs.initial_values, '{}'::jsonb) AS "initialValues",
      COALESCE(rs.locked_keys, '{}'::text[]) AS "lockedKeys", COALESCE(rs.link_context, '{"prefill":{},"url":{}}'::jsonb) AS "linkContext",
      COALESCE(rs.verified, '{}'::jsonb) AS verified,
      (${hasVerifiedResponseEmail}) AS "verifiedRecipient"
    FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    LEFT JOIN core.respondent_sessions rs ON rs.tenant_id = s.tenant_id AND rs.form_id = s.form_id AND rs.id = s.session_id
      AND rs.form_version_id = s.form_version_id
    LEFT JOIN core.access_links l ON l.tenant_id = s.tenant_id AND l.form_id = s.form_id AND l.id = s.link_id
    WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.id = $3 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  `, [tenantId, formId, id])
  if (!record) throw new WfError('submissions.not_found', 'The response was not found')
  return record
}

function publishedSchema(raw: unknown) {
  const parsed = migrateSchema(raw)
  if (!parsed.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  return parsed.data
}

function respondentFromPublication(row: v.infer<typeof storedPublication>, tenantId: string, formId: string, schema: FormSchema,
  verified = publicVerifiedContacts(row.verified)): StoredRespondent {
  const locale = row.locale && schema.settings.locales.includes(row.locale) ? row.locale : schema.settings.defaultLocale
  const verifiedValues = verifiedFieldValues(schema, verified)
  return {
    form: { id: formId, title: row.title, versionId: row.versionId, version: row.version, schema, pluginLock: row.pluginLock },
    link: { tenantId, id: row.linkId, kind: row.kind },
    ...(row.scriptLock && Object.keys(row.scriptLock).length > 0 && { scriptLock: row.scriptLock }),
    session: { id: row.sessionId, locale, nowAnchor: row.nowAnchor, expiresAt: row.expiresAt, linkContext: row.linkContext,
      initialValues: { ...row.initialValues, ...verifiedValues }, lockedKeys: [...new Set([...row.lockedKeys, ...verifiedContactKeys(schema, row.verified)])] },
    verified,
  }
}

export async function readSubmissionCorrectionScope(tx: SqlExecutor, tenantId: string, formId: string, id: string,
  kernel: Pick<WrongformKernel, 'isCurrentPlugin'>, authority = tx) {
  const row = storedPublication.parse(await selectPublication(tx, tenantId, formId, id, false))
  const { respondent } = await publishedValidationScope(tx, respondentFromPublication(row, tenantId, formId, publishedSchema(row.schema)), kernel, authority)
  return { respondent }
}

export async function readSubmissionEditScope(tx: SqlExecutor, tenantId: string, formId: string, id: string,
  kernel: Pick<WrongformKernel, 'isCurrentPlugin'>, access: EditAccess = {}) {
  const row = storedEdit.parse(await selectPublication(tx, tenantId, formId, id, true))
  const schema = publishedSchema(row.schema)
  const authority = access.authority ?? tx
  const protectedStorage = row.encryptedValues !== null || row.keyVersion !== null
  await access.authorize?.(schema, protectedStorage)
  let originalValues = row.values
  if (protectedStorage) {
    if (!access.reader) throw new WfError('conflict.protected_response_edit', 'This protected response cannot be changed here')
    originalValues = await access.reader.open(authority, { tenantId, submissionId: id }, schema, {
      values: formValuesSchema.parse(row.values), encryptedValues: row.encryptedValues, keyVersion: row.keyVersion,
    })
  }
  const verified: RespondentVerified | undefined = await access.reader?.openVerifiedContacts?.(authority,
    { tenantId, sessionId: row.sessionId, formVersionId: row.versionId }, row.verified)
  const respondent = respondentFromPublication(row, tenantId, formId, schema, verified)
  return { ...await publishedValidationScope(tx, respondent, kernel, authority), originalValues, verifiedRecipient: row.verifiedRecipient, protectedStorage }
}

export type EditScope = Awaited<ReturnType<typeof readSubmissionEditScope>>

function primaryEmail(schema: FormSchema, values: Readonly<Record<string, unknown>>) {
  for (const { node, value } of projectedFields(schema, values)) {
    if (node.type === 'core-fields/email') return v.email().safeParse(value).data ?? null
  }
  return null
}

export async function protectSubmissionEdit(tx: SqlExecutor, submissionId: string, scope: EditScope, edit: SubmissionValueEdit,
  protection?: Pick<ReturnType<typeof createProtectedResponseValues>, 'seal'>, authority = tx): Promise<SubmissionValueEdit> {
  const { form, link } = scope.respondent
  const sensitive = Object.values(form.schema.nodes).filter(node => node.kind === 'field' && node.sensitive)
  if (!protection || (!scope.protectedStorage && sensitive.length === 0)) return edit
  const values = formValuesSchema.parse(edit.values)
  const storage = await protection.seal(authority, { tenantId: link.tenantId, submissionId }, form.schema, values,
    tx === authority ? undefined : { create: false })
  if (!sensitive.some(node => node.type === 'core-fields/email')) return { ...edit, storage }
  const email = primaryEmail(form.schema, values)
  return { ...edit, storage, respondentEmail: email === primaryEmail(form.schema, storage.values) ? email : null }
}

function requireSensitiveEditPermission(scope: FormScope, workspaceId: string, schema: FormSchema, protectedStorage: boolean) {
  const sensitive = protectedStorage || Object.values(schema.nodes).some(node => node.kind === 'field' && node.sensitive)
  if (sensitive && !can(scope.permissions, 'submissions:read_sensitive', { workspaceId })) {
    throw new WfError('auth.forbidden', 'This response contains protected answers')
  }
  return sensitive
}

const editScriptScope = storedPublication.pick({ versionId: true, schema: true, scriptLock: true }).extend({
  workspaceId: v.string(), protectedStorage: v.boolean(),
})

export async function readSubmissionEditScriptScope(tx: SqlExecutor, scope: FormScope, formId: string, id: string, authority = tx) {
  const [record] = await tx.query(`
    SELECT f.workspace_id AS "workspaceId", fv.id AS "versionId", fv.schema, fv.script_lock AS "scriptLock",
      (s.encrypted_values IS NOT NULL OR s.key_version IS NOT NULL) AS "protectedStorage"
    FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.id = $3 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  `, [scope.tenantId, formId, id])
  if (!record) throw new WfError('submissions.not_found', 'The response was not found')
  const { workspaceId, versionId, schema, scriptLock, protectedStorage } = editScriptScope.parse(record)
  requireFormPermission(scope, 'submissions:read', workspaceId)
  if (tx === authority) requireFormPermission(scope, 'submissions:edit', workspaceId)
  else await requireFormWorkspace(authority, scope, 'submissions:edit', workspaceId)
  requireSensitiveEditPermission(scope, workspaceId, publishedSchema(schema), protectedStorage)
  return { versionId, scriptLock }
}

export async function readManagedSubmissionEditScope(tx: SqlExecutor, scope: FormScope,
  { formId, workspaceId, id }: { readonly formId: string; readonly workspaceId: string; readonly id: string },
  kernel: Pick<WrongformKernel, 'isCurrentPlugin'>, { audit = true, reader, authority = tx }: {
    readonly audit?: boolean
    readonly reader?: Reader
    readonly authority?: SqlExecutor
  } = {}): Promise<EditScope> {
  return readSubmissionEditScope(tx, scope.tenantId, formId, id, kernel, {
    authority,
    ...(reader && { reader }),
    async authorize(schema, protectedStorage) {
      if (!requireSensitiveEditPermission(scope, workspaceId, schema, protectedStorage)) return
      if (audit || protectedStorage) {
        await appendAudit(authority, {
          tenantId: scope.tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'submission.sensitive_read',
          subject: { type: 'submission', id }, data: {}, occurredAt: scope.now.toISOString(),
        })
      }
    },
  })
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

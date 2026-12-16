import { v } from '@oxog/vld'
import type { FormSchema } from '@wrongform/builder-core'
import { formValuesSchema, migrateSchema, resolveText, WfError } from '@wrongform/kernel'
import type { PrintModel, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formVersionDetailSchema } from '../../api/schemas/form-publication.js'
import { respondentLinkContextSchema } from '../../api/schemas/respondent.js'
import { submissionSummarySchema } from '../../api/schemas/submissions.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { enabledFields, enabledLocaleFieldData } from '../builder-catalog/contributions.js'
import { publicVerifiedContacts, storedVerifiedContacts } from '../respondent/verified-contact.js'
import { readPublishedTenantContributions } from '../scripts/published-functions.js'
import { createSubmissionEngine, pinnedSubmissionPlugins, submissionFunctions } from '../submissions/submission-engine.js'

const summary = submissionSummarySchema.shape
const printSource = v.strictObject({
  id: summary.id, formId: summary.formId, versionId: summary.versionId, version: summary.version,
  number: summary.number, status: summary.status, tags: summary.tags, createdAt: v.date(), values: formValuesSchema,
  title: v.string(), tenantName: v.string(), tenantSettings: storedTenantSettings,
  schema: v.unknown(), pluginLock: formVersionDetailSchema.shape.pluginLock, scriptLock: v.record(v.string(), v.unknown()).exactOptional(),
  sessionId: v.string(), locale: v.string().nullable(), nowAnchor: v.date(),
  linkContext: respondentLinkContextSchema, verified: storedVerifiedContacts,
})

interface DocumentResponseScope {
  readonly tenantId: string
  readonly workspaceId: string
  readonly submissionId: string
}

export async function loadDocumentPrintSource(tx: SqlExecutor, kernel: Pick<WrongformKernel, 'isCurrentPlugin' | 'registries'>,
  { tenantId, workspaceId, submissionId }: DocumentResponseScope, authority = tx) {
  const [stored] = await tx.query(`
    SELECT s.id, s.form_id AS "formId", s.form_version_id AS "versionId", s.number::float8 AS number,
      s.status, s.tags, s.created_at AS "createdAt", s."values", f.title, t.name AS "tenantName", t.settings AS "tenantSettings",
      fv.version, fv.schema, fv.plugin_lock AS "pluginLock", fv.script_lock AS "scriptLock", COALESCE(rs.id, s.id) AS "sessionId",
      COALESCE(rs.locale, s.meta->>'locale') AS locale, COALESCE(rs.now_anchor, s.created_at) AS "nowAnchor",
      COALESCE(rs.link_context, '{"prefill":{},"url":{}}'::jsonb) AS "linkContext", COALESCE(rs.verified, '{}'::jsonb) AS verified
    FROM core.submissions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    LEFT JOIN core.respondent_sessions rs ON rs.tenant_id = s.tenant_id AND rs.form_id = s.form_id AND rs.id = s.session_id
      AND rs.form_version_id = s.form_version_id
    WHERE s.tenant_id = $1 AND w.id = $2 AND s.id = $3 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
  `, [tenantId, workspaceId, submissionId])
  if (!stored) throw new WfError('submissions.not_found', 'The response was not found')
  const [authorityTenant] = tx === authority ? [] : await authority.query(
    'SELECT name AS "tenantName", settings AS "tenantSettings" FROM core.tenants WHERE id = $1 AND status = \'active\'', [tenantId])
  if (tx !== authority && !authorityTenant) throw new WfError('submissions.not_found', 'The response was not found')
  const row = printSource.parse({ ...stored, ...authorityTenant })
  const migrated = migrateSchema(row.schema)
  if (!migrated.success) throw new WfError('db.invalid_form_schema', 'The stored form schema is invalid')
  const schema = migrated.data
  const { defaultLocale, locales, statuses, mode } = schema.settings
  const locale = row.locale && locales.includes(row.locale) ? row.locale : defaultLocale
  const form = { id: row.formId, title: row.title, version: row.version, pluginLock: row.pluginLock, schema }
  const session = { id: row.sessionId, locale, nowAnchor: row.nowAnchor, linkContext: row.linkContext, initialValues: {}, lockedKeys: [] }
  const enabled = await pinnedSubmissionPlugins(authority, { form, link: { tenantId } }, kernel)
  const fieldData = enabledLocaleFieldData(kernel.registries, enabled)
  const createdAt = row.createdAt.toISOString()
  const submission = { number: String(row.number), status: row.status, tags: row.tags, createdAt }
  const pinned = await readPublishedTenantContributions(tx, tenantId, row.scriptLock)
  const tenantFunctions = pinned?.functions
  const engine = createSubmissionEngine({ form, session, verified: publicVerifiedContacts(row.verified), ...(pinned && { tenantScripts: pinned }) },
    kernel.registries, enabled, row.tenantSettings.timezone, row.values,
    submission, fieldData)
  const state = documentPrintState(engine, mode)
  pinned?.assertAvailable(state.diagnostics)
  const label = statuses.find(status => status.key === row.status)?.label
  const { paper, orientation, marginsMm, showEmpty } = schema.print
  const model: PrintModel = {
    tenant: { name: row.tenantName }, form: { title: row.title, version: row.version, locale },
    submission: { id: row.id, number: row.number, status: row.status, statusLabel: (label && resolveText(label, locale, defaultLocale)) || row.status, createdAt },
    schema, values: row.values, state, fieldData, options: { paper, orientation, marginsMm, showEmpty },
  }
  return { model, functions: submissionFunctions(kernel.registries, enabled, tenantFunctions),
    ...(pinned && { assertScriptAvailable: () => pinned.assertAvailable(state.diagnostics) }),
    context: { now: session.nowAnchor.toISOString(), submission, form: { id: row.formId, title: form.title, version: row.version, locale } },
    fieldDefinitions: enabledFields(kernel.registries, enabled), publication: { formId: row.formId, versionId: row.versionId, workspaceId } }
}

export function documentPrintState(engine: ReturnType<typeof createSubmissionEngine>, mode: FormSchema['settings']['mode']): PrintModel['state'] {
  const state = engine.getState()
  if (mode === 'wizard') {
    const visited = new Set(engine.getSubmissionPages())
    state.pages = new Map([...state.pages].map(([id, page]) => [id, { ...page, visited: visited.has(id) }]))
  }
  return state
}

export async function loadDocumentPrintModel(...args: Parameters<typeof loadDocumentPrintSource>): Promise<PrintModel> {
  return (await loadDocumentPrintSource(...args)).model
}

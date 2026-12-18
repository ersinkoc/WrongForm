import { v } from '@oxog/vld'
import { documentBatchLimit, submissionIdSchema } from '@wrongform/builder-core/query'
import type { DocumentBatchInput } from '@wrongform/builder-core/query'
import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { resolveExportFormat } from '../exports/render-output.js'
import { requireFormPermission, requireFormWorkspace } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { submissionRevisionSchema } from '../submissions/metadata.js'
import { currentSubmissionQueryCatalog } from '../submissions/query-catalog.js'
import { compileSubmissionQuery, setSubmissionQueryTimeout } from '../submissions/query-compiler.js'
import { canQueueDocumentRender } from './render-jobs.js'
import { chooseDocumentTemplate } from './render-request.js'

type DocumentBatchForm = Awaited<ReturnType<typeof loadForm>>
type DocumentBatchKernel = Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
const batchSource = v.strictObject({
  id: submissionIdSchema, revision: submissionRevisionSchema,
  pdfa: v.boolean(),
})
const printDefaults = v.strictObject({ formLocale: v.string().nullable(), templateId: v.string().nullable() })

async function selectSources(tx: SqlExecutor, kernel: DocumentBatchKernel, tenantId: string, form: DocumentBatchForm,
  input: DocumentBatchInput, authority: SqlExecutor) {
  const prefix = [tenantId, form.id]
  const matched = input.submissionIds ? { where: 's.id = ANY($3::text[])', parameters: [...prefix, input.submissionIds] }
    : compileSubmissionQuery(input.filter ? { filter: input.filter } : {},
      (await currentSubmissionQueryCatalog(tx, kernel, tenantId, form.id, form.currentVersionId, authority)).catalog, prefix)
  const [organization] = await authority.query("SELECT COALESCE(settings->'pdfa' = 'true'::jsonb, false) AS pdfa FROM core.tenants WHERE id = $1", [tenantId])
  const defaultPdfa = '$' + (matched.parameters.length + 1)
  const rows = await tx.query(`
    SELECT s.id, s.revision::text AS revision, COALESCE(
      CASE WHEN jsonb_typeof(fv.schema#>'{print,pdfa}') = 'boolean' THEN fv.schema#>'{print,pdfa}' = 'true'::jsonb END,
      ${defaultPdfa}::boolean
    ) AS pdfa
    FROM core.submissions s
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL AND (${matched.where})
    ORDER BY s.number LIMIT ${documentBatchLimit + 1} FOR SHARE OF s
  `, [...matched.parameters, organization?.pdfa === true])
  if (input.submissionIds && rows.length !== input.submissionIds.length) throw new WfError('submissions.not_found', 'A selected response was not found')
  if (rows.length === 0 || rows.length > documentBatchLimit) throw new WfError('validation.document_bulk', 'Choose between 1 and 1,000 responses')
  return rows.map(row => batchSource.parse(row))
}

export async function queueDocumentBatch(tx: OutboxTransaction, kernel: DocumentBatchKernel, scope: FormScope, form: DocumentBatchForm,
  input: DocumentBatchInput, authority: SqlExecutor, pdfWorkerRendering: boolean) {
  const { tenantId, actor, locale, now } = scope
  const { id: formId, workspaceId, currentVersionId } = form
  await setSubmissionQueryTimeout(tx)
  const sources = await selectSources(tx, kernel, tenantId, form, input, authority)
  const [stored] = await tx.query(`
    SELECT schema#>>'{settings,defaultLocale}' AS "formLocale", schema#>>'{print,defaultTemplateId}' AS "templateId"
    FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 AND id = $3
  `, [tenantId, formId, currentVersionId])
  const defaults = stored ? printDefaults.parse(stored) : { formLocale: null, templateId: null }
  const template = await chooseDocumentTemplate(tx, kernel, tenantId, formId, input.templateId ?? defaults.templateId, defaults.formLocale, authority)
  if (template.kind !== 'overlay' && !await canQueueDocumentRender(authority, kernel, tenantId, pdfWorkerRendering)) {
    throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
  }
  if (!input.merge) resolveExportFormat(kernel, await effectivePluginInstallations(authority, tenantId), 'zip')
  const id = newId('dbt')
  await tx.query(`INSERT INTO core.document_bulk_jobs (id, tenant_id, form_id, workspace_id, requested_by, requested_by_kind,
    requested_at, merge, total, file_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
  [id, tenantId, formId, workspaceId, actor.id, actor.kind, now, input.merge, sources.length, newId('fil')])
  const members = sources.map(source => ({
    ...source, documentId: newId('doc'), fileId: newId('fil'), pdfa: template.kind === 'auto' && source.pdfa,
  }))
  await tx.query(`INSERT INTO core.document_render_jobs (id, tenant_id, submission_id, workspace_id, revision, template_id,
    template_version, file_id, requested_by, requested_by_kind, locale, requested_at, pdfa, bulk_id, bulk_position)
    SELECT item."documentId", $1, item.id, $2, item.revision, $3, $4, item."fileId", $5, $6, $7, $8, item.pdfa, $9, member.position::int
    FROM jsonb_array_elements($10::text::jsonb) WITH ORDINALITY AS member(data, position)
    CROSS JOIN LATERAL jsonb_to_record(member.data) AS item(id text, revision text, "documentId" text, "fileId" text, pdfa boolean)`,
  [tenantId, workspaceId, template.id, template.version, actor.id, actor.kind, locale, now, id, JSON.stringify(members)])
  await tx.emit('core.document_bulk_requested', {}, { subject: { type: 'document_batch', id } })
  return { id, status: 'queued' as const, total: sources.length }
}

export async function loadDocumentBatchForm(tx: SqlExecutor, scope: FormScope, formId: string, lock = false, authority = tx) {
  const form = await loadForm(tx, scope, formId, 'submissions:read', lock, authority)
  if (tx === authority) requireFormPermission(scope, 'documents:read', form.workspaceId)
  else await requireFormWorkspace(authority, scope, 'documents:read', form.workspaceId, lock)
  requireFormPermission(scope, 'documents:generate', form.workspaceId)
  return form
}

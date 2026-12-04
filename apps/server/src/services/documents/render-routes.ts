import { v } from '@oxog/vld'
import { documentRenderAcceptedSchema, documentRenderStatusSchema, responseDocumentIdSchema, submissionIdSchema } from '@wrongform/builder-core/query'
import { newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { withFormScope } from '../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { requireDocumentSource, resolveDocumentProvider } from './render-jobs.js'

const templateIdSchema = v.string().regex(/^dt_[0-9A-HJKMNP-TV-Z]{26}$/u)
const renderInput = v.strictObject({ templateId: templateIdSchema.exactOptional() })
const selectedTemplate = v.strictObject({ id: templateIdSchema, kind: v.enum(['auto', 'designed', 'overlay']), version: v.number().int().positive() })
const renderStatus = documentRenderStatusSchema.extend({ submissionId: submissionIdSchema })

async function chooseTemplate(tx: SqlExecutor, tenantId: string, formId: string, preferred: string | null, formLocale: string | null) {
  const id = preferred ?? `dt_${formId.slice(4)}`
  if (!preferred) {
    const name = formLocale?.split('-')[0] === 'tr' ? 'Otomatik PDF' : 'Automatic PDF'
    const [inserted] = await tx.query(`INSERT INTO core.document_templates (id, tenant_id, form_id, name, kind, current_version)
      VALUES ($1,$2,$3,$4,'auto',1) ON CONFLICT (id) DO NOTHING RETURNING id`, [id, tenantId, formId, name])
    if (inserted) await tx.query(`INSERT INTO core.document_template_versions (tenant_id, template_id, version, definition)
      VALUES ($1,$2,1,'{}')`, [tenantId, id])
  }
  const [stored] = await tx.query(`SELECT id, kind, current_version AS version FROM core.document_templates
    WHERE tenant_id = $1 AND id = $2 AND (form_id IS NULL OR form_id = $3)`, [tenantId, id, formId])
  if (!stored) throw new WfError('documents.not_found', 'The document template was not found')
  const template = selectedTemplate.parse(stored)
  if (template.kind !== 'auto') throw new WfError('validation.document_template', 'This template requires a different document renderer')
  return template
}

export function createDocumentRenderRoutes({ kernel, storageAvailable }: {
  readonly kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
  readonly storageAvailable: boolean
}): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  return [jsonBodyRoute({
    path: '/api/v1/submissions/{id}/documents', method: 'post', operationId: 'generateSubmissionDocument', summary: 'Queue an automatic PDF for the response',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, idempotencyKey],
    body: renderInput, maxBodyBytes: 1024,
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'document-render', subject: tenantId + ':' + actor.id, limit: 60, windowMs: 600_000 } : null,
    responses: { 202: { description: 'Queued PDF generation', schema: documentRenderAcceptedSchema, headers: { Location: v.string() } } },
  }, async ({ request, params }, input) => {
    const id = submissionIdSchema.parse(params.id)
    const accepted = await withScope(async (tx, scope) => {
      const { tenantId, actor, locale, now } = scope
      const source = await requireDocumentSource(tx, scope, id, true)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'document.create' }, request.headers.get('idempotency-key'),
        [id, input.templateId ?? null], documentRenderAcceptedSchema, async () => {
          if (!storageAvailable || !await resolveDocumentProvider(tx, kernel, tenantId)) throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
          const template = await chooseTemplate(tx, tenantId, source.formId, input.templateId ?? source.defaultTemplateId, source.formLocale)
          const documentId = newId('doc')
          const fileId = newId('fil')
          await tx.query(`INSERT INTO core.document_render_jobs (id, tenant_id, submission_id, workspace_id, revision, template_id,
            template_version, file_id, requested_by, requested_by_kind, locale, requested_at)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [documentId, tenantId, id, source.workspaceId, source.revision, template.id, template.version, fileId, actor.id, actor.kind, locale, now])
          await tx.emit('core.document_render_requested', {}, { subject: { type: 'document', id: documentId } })
          return documentRenderAcceptedSchema.parse({ id: documentId, status: 'queued' })
        })
    })
    return jsonResponse(accepted, 202, { ...privateFileHeaders, Location: `/api/v1/document-jobs/${accepted.id}` })
  }), {
    path: '/api/v1/document-jobs/{id}', method: 'get', operationId: 'getDocumentRenderJob', summary: 'Read the requester’s PDF generation status',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: responseDocumentIdSchema }],
    responses: { 200: { description: 'PDF generation status', schema: documentRenderStatusSchema } },
    async handler({ params }) {
      const id = responseDocumentIdSchema.parse(params.id)
      const status = await withScope(async (tx, scope) => {
        const [stored] = await tx.query(`SELECT id, status, submission_id AS "submissionId" FROM core.document_render_jobs
          WHERE tenant_id = $1 AND id = $2 AND requested_by = $3 AND requested_by_kind = $4`, [scope.tenantId, id, scope.actor.id, scope.actor.kind])
        if (!stored) throw new WfError('job.not_found', 'The document job was not found')
        const record = renderStatus.parse(stored)
        await requireDocumentSource(tx, scope, record.submissionId, false)
        return { id: record.id, status: record.status }
      })
      return jsonResponse(documentRenderStatusSchema.parse(status), 200, privateFileHeaders)
    },
  }]
}

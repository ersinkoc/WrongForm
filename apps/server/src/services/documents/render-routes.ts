import { v } from '@oxog/vld'
import { documentRenderAcceptedSchema, documentRenderFailureCodeSchema, documentRenderStatusSchema, documentTemplateIdSchema, responseDocumentIdSchema, submissionIdSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { RateLimitRule, RequestContext, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { withFormReadScope, withFormScope } from '../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { findDocument } from './document-records.js'
import { readDocumentTemplate } from './document-template.js'
import { chooseDocumentTemplate, enqueueDocumentRender } from './render-request.js'
import { canQueueDocumentRender, requireDocumentSource } from './render-jobs.js'

const renderInput = v.strictObject({ templateId: documentTemplateIdSchema.exactOptional() })
const emptyRenderInput = v.strictObject({})
export function documentRenderRateLimit({ tenantId, actor }: Pick<RequestContext, 'tenantId' | 'actor'>): RateLimitRule | null {
  return tenantId && actor ? { namespace: 'document-render', subject: tenantId + ':' + actor.id, limit: 60, windowMs: 600_000 } : null
}
const originalDocument = v.strictObject({ submissionId: submissionIdSchema, templateId: documentTemplateIdSchema, version: v.number().int().positive() })
const renderStatus = documentRenderStatusSchema.extend({
  submissionId: submissionIdSchema, failureCode: documentRenderFailureCodeSchema.nullable(),
})

interface DocumentRenderOptions {
  readonly kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
  readonly storageAvailable: boolean
  readonly pdfWorkerRendering?: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}

export function createDocumentRenderRequest({ kernel, storageAvailable, content, pdfWorkerRendering = false }: DocumentRenderOptions) {
  const mutate = withFormScope(kernel, content)
  return (id: string, key: string | null, templateId?: string) => mutate(async (tx, scope, authority) => {
    const { tenantId, actor, locale, now } = scope
    const source = await requireDocumentSource(tx, scope, id, true, authority)
    return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'document.create' }, key,
      [id, templateId ?? null], documentRenderAcceptedSchema, async () => {
        if (!storageAvailable) throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
        const template = await chooseDocumentTemplate(tx, kernel, tenantId, source.formId, templateId ?? source.defaultTemplateId, source.formLocale, authority)
        if (template.kind !== 'overlay' && !await canQueueDocumentRender(authority, kernel, tenantId, pdfWorkerRendering)) {
          throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
        }
        return enqueueDocumentRender(tx, { ...source, submissionId: id }, { tenantId, actor, locale, now }, template)
      })
  })
}

export function createDocumentRenderRoutes(options: DocumentRenderOptions): readonly HttpRoute[] {
  const { kernel, storageAvailable, content, pdfWorkerRendering = false } = options
  const queueRender = createDocumentRenderRequest(options)
  const mutate = withFormScope(kernel, content)
  const read = withFormReadScope(kernel, content)
  return [jsonBodyRoute({
    path: '/api/v1/submissions/{id}/documents', method: 'post', operationId: 'generateSubmissionDocument', summary: 'Queue a PDF for the response',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, idempotencyKey],
    body: renderInput, maxBodyBytes: 1024,
    rateLimit: (_request, scope) => documentRenderRateLimit(scope),
    responses: { 202: { description: 'Queued PDF generation', schema: documentRenderAcceptedSchema, headers: { Location: v.string() } } },
  }, async ({ request, params }, input) => {
    const id = submissionIdSchema.parse(params.id)
    const accepted = await queueRender(id, request.headers.get('idempotency-key'), input.templateId)
    return jsonResponse(accepted, 202, { ...privateFileHeaders, Location: `/api/v1/document-jobs/${accepted.id}` })
  }), jsonBodyRoute({
    path: '/api/v1/documents/{id}/regenerate', method: 'post', operationId: 'regenerateSubmissionDocument',
    summary: 'Generate a new PDF with the selected document’s template version', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: responseDocumentIdSchema }, idempotencyKey],
    body: emptyRenderInput, maxBodyBytes: 16, rateLimit: (_request, scope) => documentRenderRateLimit(scope),
    responses: { 202: { description: 'Queued PDF generation', schema: documentRenderAcceptedSchema, headers: { Location: v.string() } } },
  }, async ({ request, params }) => {
    const id = responseDocumentIdSchema.parse(params.id)
    const accepted = await mutate(async (tx, scope, authority) => {
      const { tenantId, actor, locale, now } = scope
      const { record } = await findDocument(tx, scope, id, 'd.submission_id AS "submissionId", d.template_id AS "templateId", d.template_version AS version', false, authority)
      const { submissionId, templateId, version } = originalDocument.parse(record)
      const source = await requireDocumentSource(tx, scope, submissionId, true, authority)
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'document.regenerate' }, request.headers.get('idempotency-key'),
        [id], documentRenderAcceptedSchema, async () => {
          if (!storageAvailable) throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
          const template = await readDocumentTemplate(tx, kernel, tenantId, source.formId, templateId, version, authority)
          if (template.kind !== 'overlay' && !await canQueueDocumentRender(authority, kernel, tenantId, pdfWorkerRendering)) {
            throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
          }
          return enqueueDocumentRender(tx, { ...source, submissionId }, { tenantId, actor, locale, now }, template)
        })
    })
    return jsonResponse(accepted, 202, { ...privateFileHeaders, Location: `/api/v1/document-jobs/${accepted.id}` })
  }), {
    path: '/api/v1/document-jobs/{id}', method: 'get', operationId: 'getDocumentRenderJob', summary: 'Read the requester’s PDF generation status',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: responseDocumentIdSchema }],
    responses: { 200: { description: 'PDF generation status', schema: documentRenderStatusSchema } },
    async handler({ params }) {
      const id = responseDocumentIdSchema.parse(params.id)
      const status = await read(async (tx, scope, authority) => {
        const [stored] = await tx.query(`SELECT id, status, failure_code AS "failureCode", submission_id AS "submissionId" FROM core.document_render_jobs
          WHERE tenant_id = $1 AND id = $2 AND requested_by = $3 AND requested_by_kind = $4`, [scope.tenantId, id, scope.actor.id, scope.actor.kind])
        if (!stored) throw new WfError('job.not_found', 'The document job was not found')
        const record = renderStatus.parse(stored)
        await requireDocumentSource(tx, scope, record.submissionId, false, authority)
        return { id: record.id, status: record.status, ...(record.failureCode && { failureCode: record.failureCode }) }
      })
      return jsonResponse(documentRenderStatusSchema.parse(status), 200, privateFileHeaders)
    },
  }]
}

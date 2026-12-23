import { v } from '@oxog/vld'
import { documentRevocationInputSchema, documentRevocationSchema, responseDocumentIdSchema, responseDocumentLinkSchema,
  responseDocumentPreviewSchema, responseDocumentSchema, responseDocumentsPageSchema } from '@wrongform/builder-core/query'
import { appendAudit, can, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { InstallationKeySource, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRequest, HttpRoute } from '../../http/route.js'
import { verifyAttachment } from '../exports/attachments.js'
import { fileLinkSchema, privateFileHeaders, signedFileParameters } from '../files/private-file-links.js'
import { privateFileResponse, unavailableFile } from '../files/private-file-response.js'
import { createSignedFileUrls } from '../files/signed-url.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { allowedFormWorkspaces, requireFormPermission, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { activeSource, authorizeDocumentWorkspace, documentJoin, findDocument, sourceJoin } from './document-records.js'
import { readDocumentTemplate } from './document-template.js'
import { isDocumentPdf } from './pdf-bytes.js'
import { printImagePixels } from './print-image-size.js'
import { canQueuePdfWork } from './render-jobs.js'
import { resolvePreviewRenderer } from './preview-worker.js'
import type { PreviewBridge } from './preview-worker.js'

const documentId = responseDocumentIdSchema
const documentPath = '/api/v1/documents/{id}'
const maxPreviewBytes = 20 * 1024 * 1024
const documentParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: documentId }
const tenantParameter: HttpParameter = { in: 'query', name: 'tenant', required: false, schema: tenantIdSchema }
const downloadResponses = {
  200: { description: 'PDF bytes', contentType: 'application/pdf' }, 206: { description: 'PDF byte range', contentType: 'application/pdf' },
} satisfies HttpRoute['responses']
const documentMetadata = responseDocumentSchema
const metadataRow = documentMetadata.omit({ downloadable: true }).extend({ createdAt: v.date(), revokedAt: v.date().nullable(), adapter: v.string().nullable() })
const storedFile = fileLinkSchema.extend({
  fileId: respondentFileIdSchema, size: v.number().int().positive(), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
const documentsPage = responseDocumentsPageSchema
const responseGenerationScope = v.strictObject({
  workspaceId: v.string(), formId: formIdSchema, defaultTemplateId: v.string().nullable(),
})

const metadataColumns = `d.id, s.id AS "submissionId", t.name AS "templateName", d.template_version AS "templateVersion",
  d.created_at AS "createdAt", d.revoked_at AS "revokedAt", f.adapter`

export function createDocumentReadRoutes({ kernel, storage, masterKey, publicUrl, content, pdfWorkerRendering = false, previewBridge }: {
  readonly kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
  readonly storage: UploadStorageSelection | undefined
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly pdfWorkerRendering?: boolean
  readonly previewBridge?: PreviewBridge
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}): readonly HttpRoute[] {
  const read = withFormReadScope(kernel, content)
  const mutate = withFormScope(kernel, content)
  const links = createSignedFileUrls(masterKey, publicUrl, 'document')
  function metadata(raw: unknown) {
    const { createdAt, revokedAt, adapter, ...row } = metadataRow.parse(raw)
    return { ...row, createdAt: createdAt.toISOString(), revokedAt: revokedAt?.toISOString() ?? null,
      downloadable: revokedAt === null && !!(storage && adapter && uploadStorageFor(storage, adapter)) }
  }
  async function canGenerate(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, source: v.infer<typeof responseGenerationScope>) {
    if (!storage || !can(scope.permissions, 'documents:generate', { workspaceId: source.workspaceId })) return false
    const tenantId = scope.tenantId
    try {
      if (source.defaultTemplateId) {
        const template = await readDocumentTemplate(tx, kernel, tenantId, source.formId, source.defaultTemplateId, undefined, authority)
        if (template.kind === 'overlay') return true
      }
      return await canQueuePdfWork(authority, kernel, tenantId, pdfWorkerRendering)
    } catch (error) {
      if (error instanceof WfError && (error.code === 'plugin.unavailable' || error.code === 'documents.not_found'
        || error.code === 'validation.document_template')) return false
      throw error
    }
  }

  async function findFile(tx: SqlExecutor, authority: SqlExecutor, scope: FormScope, id: string) {
    const { record: { revokedAt, ...record } } = await findDocument(tx, scope, id, `d.revoked_at AS "revokedAt", f.id AS "fileId", f.adapter,
      f.storage_key AS "storageKey", f.name, f.mime, f.size::float8 AS size, f.sha256`, false, authority)
    if (revokedAt !== null || !record.fileId || !storage) return unavailableFile()
    const file = storedFile.parse(record)
    const driver = uploadStorageFor(storage, file.adapter)?.driver
    return driver ? { file, driver, now: scope.now, tenantId: scope.tenantId } : unavailableFile()
  }
  const getFile = (id: string, expectedTenant: string | null = null) => read((tx, scope, authority) => {
    if (expectedTenant !== null && expectedTenant !== scope.tenantId) return unavailableFile()
    return findFile(tx, authority, scope, id)
  })
  const contentRoute = {
    path: `${documentPath}/content`, authentication: 'required', parameters: [documentParameter, tenantParameter],
    async handler({ request, params }: HttpRequest) {
      const { file, tenantId, driver } = await getFile(documentId.parse(params.id), new URL(request.url).searchParams.get('tenant'))
      return privateFileResponse(request, driver, file, { tenantId, fileId: file.fileId, disposition: 'attachment' })
    },
  } satisfies Pick<HttpRoute, 'path' | 'authentication' | 'parameters' | 'handler'>
  return [{
    path: '/api/v1/submissions/{id}/documents', method: 'get', operationId: 'listSubmissionDocuments', summary: 'List the response documents',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ...paging],
    responses: { 200: { description: 'Response document page', schema: documentsPage } },
    async handler({ request, params }) {
      const id = submissionIdSchema.parse(params.id)
      const collection = `documents/${id}`
      const { limit, after } = pagination(request, collection, documentId)
      const data = await read(async (tx, scope, authority) => {
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const [response] = await tx.query(`SELECT w.id AS "workspaceId", a.id AS "formId",
          fv.schema #>> '{print,defaultTemplateId}' AS "defaultTemplateId" ${sourceJoin}
          JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
          WHERE s.tenant_id = $1 AND s.id = $2 AND ($3::text[] IS NULL OR w.id = ANY($3)) AND ${activeSource}
          ${tx === authority ? 'FOR SHARE OF s, a, w' : ''}`,
        [scope.tenantId, id, workspaces])
        if (!response) throw new WfError('submissions.not_found', 'The response was not found')
        const source = responseGenerationScope.parse(response)
        await authorizeDocumentWorkspace(tx, authority, scope, source.workspaceId)
        const rows = await tx.query(`SELECT ${metadataColumns} ${sourceJoin} ${documentJoin}
          WHERE s.tenant_id = $1 AND s.id = $2 AND ($3::text IS NULL OR d.id < $3) AND ${activeSource}
          ORDER BY d.id DESC LIMIT $4`, [scope.tenantId, id, after, limit + 1])
        const generationAvailable = await canGenerate(tx, authority, scope, source)
        return { ...page(collection, rows.map(metadata), limit), generationAvailable,
          revocationAvailable: can(scope.permissions, 'documents:manage', { workspaceId: source.workspaceId }) }
      })
      return jsonResponse(documentsPage.parse(data), 200, privateFileHeaders)
    },
  }, {
    path: documentPath, method: 'get', operationId: 'getDocument', summary: 'Read document metadata',
    authentication: 'required', parameters: [documentParameter], responses: { 200: { description: 'Document metadata', schema: documentMetadata } },
    async handler({ params }) {
      const { record } = await read((tx, scope, authority) =>
        findDocument(tx, scope, documentId.parse(params.id), metadataColumns, false, authority))
      return jsonResponse(documentMetadata.parse(metadata(record)), 200, privateFileHeaders)
    },
  }, jsonBodyRoute({
    path: `${documentPath}/revoke`, method: 'post', operationId: 'revokeDocument', summary: 'Revoke the document and its download access',
    authentication: 'required', parameters: [documentParameter], body: documentRevocationInputSchema, maxBodyBytes: 512,
    responses: { 200: { description: 'Document revocation receipt', schema: documentRevocationSchema } },
  }, async ({ params }, { reason }) => {
    const id = documentId.parse(params.id)
    const receipt = await mutate(async (tx, scope, authority) => {
      const { record, workspaceId } = await findDocument(tx, scope, id, 'd.revoked_at AS "revokedAt"', true, authority)
      requireFormPermission(scope, 'documents:manage', workspaceId)
      const previous = v.date().nullable().parse(record.revokedAt)
      if (previous) return { id, revokedAt: previous.toISOString() }
      const { tenantId } = scope
      const [updated] = await tx.query(`UPDATE core.documents SET revoked_at = GREATEST(clock_timestamp(), created_at)
        WHERE tenant_id = $1 AND id = $2 RETURNING revoked_at AS "revokedAt"`, [tenantId, id])
      const revokedAt = v.date().parse(updated?.revokedAt)
      const event = await tx.emit('document.revoked', { reason }, { subject: { type: 'document', id } })
      await appendAudit(authority, { tenantId, actor: event.actor, subject: event.subject, action: event.type,
        data: { reason }, occurredAt: event.occurredAt, sourceEventId: event.id })
      return { id, revokedAt: revokedAt.toISOString() }
    })
    return jsonResponse(documentRevocationSchema.parse(receipt), 200, privateFileHeaders)
  }), {
    path: `${documentPath}/preview`, method: 'get', operationId: 'previewStoredDocument', summary: 'Preview the pages of the archived PDF',
    authentication: 'required', parameters: [documentParameter],
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'document-preview', subject: tenantId + ':' + actor.id, limit: 60, windowMs: 300_000 } : null,
    responses: { 200: { description: 'Private page images', schema: responseDocumentPreviewSchema } },
    async handler({ request, params }) {
      const id = documentId.parse(params.id)
      const { signal } = request
      const { file, driver, renderer } = await read(async (tx, scope, authority) => {
        const source = await findFile(tx, authority, scope, id)
        return { ...source, renderer: await resolvePreviewRenderer(authority, kernel, scope.tenantId, previewBridge) }
      })
      const rasterize = renderer?.rasterize
      if (!renderer || !rasterize) throw new WfError('plugin.unavailable', 'PDF preview is unavailable')
      if (file.size > maxPreviewBytes) throw new WfError('http.body_too_large', 'This PDF exceeds the preview size limit')
      signal.throwIfAborted()
      if ((await driver.head(file.storageKey))?.size !== file.size) return unavailableFile()
      let pdf
      try {
        const checked = verifyAttachment(await driver.get(file.storageKey), file, signal)
        pdf = new Uint8Array(await new Response(checked).arrayBuffer())
      } catch {
        signal.throwIfAborted()
        return unavailableFile()
      }
      if (!isDocumentPdf(pdf)) return unavailableFile()
      const rendered = await rasterize(pdf, { dpi: 96 }, renderer.configSchema.parse({}), signal)
      signal.throwIfAborted()
      const pages = rendered.map(({ png, ...image }, index) => {
        if (image.page !== index + 1 || printImagePixels('image/png', png) === 0) {
          throw new WfError('plugin.unavailable', 'PDF preview returned invalid pages')
        }
        return { ...image, png: Buffer.from(png).toString('base64') }
      })
      const current = await getFile(id)
      if (current.file.fileId !== file.fileId || current.file.sha256 !== file.sha256) return unavailableFile()
      return jsonResponse(responseDocumentPreviewSchema.parse({ pages }), 200, privateFileHeaders)
    },
  }, {
    path: `${documentPath}/url`, method: 'get', operationId: 'getDocumentLink', summary: 'Issue a private link to a PDF',
    authentication: 'required', parameters: [documentParameter], responses: { 200: { description: 'Short-lived PDF link', schema: responseDocumentLinkSchema } },
    async handler({ params }) {
      const id = documentId.parse(params.id)
      const { file, tenantId, now } = await getFile(id)
      const grant = links.issue({ tenantId, fileId: file.fileId, disposition: 'attachment' }, now)
      const link = { url: `/api/v1/documents/${id}/download${new URL(grant.url).search}`, expiresAt: grant.expiresAt }
      return jsonResponse(responseDocumentLinkSchema.parse(link), 200, privateFileHeaders)
    },
  }, {
    path: `${documentPath}/download`, method: 'get', operationId: 'downloadDocument', summary: 'Download the private PDF',
    authentication: 'required', parameters: [documentParameter, ...signedFileParameters(false)],
    responses: downloadResponses,
    async handler({ params, request }) {
      const { searchParams } = new URL(request.url)
      const [expires, extraExpires] = searchParams.getAll('exp')
      const [signature, extraSignature] = searchParams.getAll('sig')
      if (!expires || !signature || extraExpires !== undefined || extraSignature !== undefined) return unavailableFile()
      const { file, tenantId, now, driver } = await getFile(documentId.parse(params.id))
      const grant = links.verify(file.fileId, expires, signature, now)
      if (grant?.tenantId !== tenantId || grant.disposition !== 'attachment') return unavailableFile()
      return privateFileResponse(request, driver, file, grant)
    },
  }, {
    ...contentRoute, method: 'get', operationId: 'getDocumentContent', summary: 'Stream the private PDF',
    responses: downloadResponses,
  }, {
    ...contentRoute, method: 'head', operationId: 'headDocumentContent', summary: 'Check the private PDF',
    responses: { 200: { description: 'Private PDF metadata' } },
  }]
}

import { v } from '@oxog/vld'
import { documentBatchAcceptedSchema, documentBatchIdSchema, documentBatchInputSchema, documentBatchLinkSchema, documentBatchStatusSchema } from '@wrongform/builder-core/query'
import { tenantIdSchema, WfError } from '@wrongform/kernel'
import type { InstallationKeySource, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRequest, HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { privateFileHeaders, signedFileParameters } from '../files/private-file-links.js'
import { privateFileResponse, unavailableFile } from '../files/private-file-response.js'
import { createSignedFileUrls } from '../files/signed-url.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { batchFile, countDocumentBatchMembers, readDocumentBatch } from './bulk-records.js'
import { loadDocumentBatchForm, queueDocumentBatch } from './bulk-request.js'

const batchPath = '/api/v1/document-batches/{id}'
const batchParameter = { in: 'path', name: 'id', required: true, schema: documentBatchIdSchema } as const
const tenantParameter = { in: 'query', name: 'tenant', required: false, schema: tenantIdSchema } as const
const downloadResponses = {
  200: { description: 'PDF or ZIP bytes', contentType: 'application/octet-stream' },
  206: { description: 'PDF or ZIP byte range', contentType: 'application/octet-stream' },
} satisfies HttpRoute['responses']

async function ownedBatch(tx: SqlExecutor, scope: FormScope, batchId: string, authority: SqlExecutor) {
  const { tenantId, actor } = scope
  const record = await readDocumentBatch(tx, { tenantId, batchId })
  if (!record || record.actor.id !== actor.id || record.actor.kind !== actor.kind) {
    throw new WfError('job.not_found', 'The document batch was not found')
  }
  const form = await loadDocumentBatchForm(tx, scope, record.formId, false, authority)
  if (form.workspaceId !== record.workspaceId) throw new WfError('job.not_found', 'The document batch was not found')
  return record
}

export function createDocumentBatchRoutes({ kernel, storage, masterKey, publicUrl, content, pdfWorkerRendering = false }: {
  readonly kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
  readonly storage: UploadStorageSelection | undefined
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly pdfWorkerRendering?: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}): readonly HttpRoute[] {
  const withReadScope = withFormReadScope(kernel, content)
  const withWriteScope = withFormScope(kernel, content)
  const links = createSignedFileUrls(masterKey, publicUrl, 'document-batch')
  const getFile = (batchId: string, expectedTenant: string | null = null) => withReadScope(async (tx, scope, authority) => {
    if (expectedTenant !== null && expectedTenant !== scope.tenantId) return unavailableFile()
    const record = await ownedBatch(tx, scope, batchId, authority)
    if (!storage || record.status !== 'ready' || await countDocumentBatchMembers(tx, scope.tenantId, record) !== record.total) return unavailableFile()
    const mime = record.merge ? 'application/pdf' : 'application/zip'
    const [stored] = await tx.query(`
      SELECT adapter, storage_key AS "storageKey", name, mime, size::float8 AS size, sha256 FROM core.files
      WHERE tenant_id = $1 AND id = $2 AND owner_type = 'document_bulk' AND owner_id = $3 AND status = 'clean' AND mime = $4
    `, [scope.tenantId, record.fileId, record.id, mime])
    if (!stored) return unavailableFile()
    const file = batchFile.parse(stored)
    const driver = uploadStorageFor(storage, file.adapter)?.driver
    return driver ? { file, driver, fileId: record.fileId, tenantId: scope.tenantId, now: scope.now } : unavailableFile()
  })
  const contentRoute = {
    path: `${batchPath}/content`, authentication: 'required', parameters: [batchParameter, tenantParameter],
    async handler({ request, params }: HttpRequest) {
      const { file, fileId, tenantId, driver } = await getFile(documentBatchIdSchema.parse(params.id), new URL(request.url).searchParams.get('tenant'))
      return privateFileResponse(request, driver, file, { tenantId, fileId, disposition: 'attachment' })
    },
  } satisfies Pick<HttpRoute, 'path' | 'authentication' | 'parameters' | 'handler'>

  return [jsonBodyRoute({
    path: '/api/v1/documents/bulk', method: 'post', operationId: 'generateDocumentBatch', summary: 'Queue a document batch from selected responses',
    authentication: 'required', parameters: [idempotencyKey], body: documentBatchInputSchema, maxBodyBytes: 64 * 1024,
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'document-batch', subject: tenantId + ':' + actor.id, limit: 12, windowMs: 600_000 } : null,
    responses: { 202: { description: 'Queued document batch', schema: documentBatchAcceptedSchema, headers: { Location: v.string() } } },
  }, async ({ request }, input) => {
    const accepted = await withWriteScope(async (tx, scope, authority) => {
      const form = await loadDocumentBatchForm(tx, scope, input.formId, true, authority)
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'document.batch' },
        request.headers.get('idempotency-key'), [canonicalJsonHash(input)], documentBatchAcceptedSchema, async () => {
          if (!storage) throw new WfError('plugin.unavailable', 'Private document storage is unavailable')
          return queueDocumentBatch(tx, kernel, scope, form, input, authority, pdfWorkerRendering)
        })
    })
    return jsonResponse(accepted, 202, { ...privateFileHeaders, Location: '/api/v1/document-batches/' + accepted.id })
  }), {
    path: batchPath, method: 'get', operationId: 'getDocumentBatch', summary: 'Read document batch progress', authentication: 'required',
    parameters: [batchParameter], responses: { 200: { description: 'Requester-owned batch status', schema: documentBatchStatusSchema } },
    async handler({ params }) {
      const result = await withReadScope(async (tx, scope, authority) => {
        const record = await ownedBatch(tx, scope, documentBatchIdSchema.parse(params.id), authority)
        const { id, formId, status, total } = record
        const completed = await countDocumentBatchMembers(tx, scope.tenantId, record)
        return { id, formId, status: status === 'ready' && completed !== total ? 'failed' : status, total, completed }
      })
      return jsonResponse(documentBatchStatusSchema.parse(result), 200, privateFileHeaders)
    },
  }, {
    path: `${batchPath}/url`, method: 'get', operationId: 'getDocumentBatchLink', summary: 'Issue a private download link',
    authentication: 'required', parameters: [batchParameter],
    responses: { 200: { description: 'Short-lived batch download link', schema: documentBatchLinkSchema } },
    async handler({ params }) {
      const id = documentBatchIdSchema.parse(params.id)
      const { tenantId, fileId, now } = await getFile(id)
      const { url, expiresAt } = links.issue({ tenantId, fileId, disposition: 'attachment' }, now)
      const relative = '/api/v1/document-batches/' + id + '/download' + new URL(url).search
      return jsonResponse(documentBatchLinkSchema.parse({ url: relative, expiresAt }), 200, privateFileHeaders)
    },
  }, {
    path: `${batchPath}/download`, method: 'get', operationId: 'downloadDocumentBatch', summary: 'Download the private document batch',
    authentication: 'required', parameters: [batchParameter, ...signedFileParameters(false)],
    responses: downloadResponses,
    async handler({ params, request }) {
      const { searchParams } = new URL(request.url)
      const [expires, extraExpires] = searchParams.getAll('exp')
      const [signature, extraSignature] = searchParams.getAll('sig')
      if (!expires || !signature || extraExpires !== undefined || extraSignature !== undefined) return unavailableFile()
      const { driver, file, fileId, tenantId, now } = await getFile(documentBatchIdSchema.parse(params.id))
      const grant = links.verify(fileId, expires, signature, now)
      if (grant?.tenantId !== tenantId || grant.disposition !== 'attachment') return unavailableFile()
      return privateFileResponse(request, driver, file, grant)
    },
  }, {
    ...contentRoute, method: 'get', operationId: 'getDocumentBatchContent', summary: 'Stream the requester’s private document batch',
    responses: downloadResponses,
  }, {
    ...contentRoute, method: 'head', operationId: 'headDocumentBatchContent', summary: 'Check the requester’s private document batch',
    responses: { 200: { description: 'Document batch metadata' } },
  }]
}

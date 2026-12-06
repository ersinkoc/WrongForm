import { v } from '@oxog/vld'
import { documentRevocationInputSchema, documentRevocationSchema, responseDocumentIdSchema, responseDocumentLinkSchema,
  responseDocumentSchema, responseDocumentsPageSchema } from '@wrongform/builder-core/query'
import { appendAudit, can, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { fileLinkSchema, privateFileHeaders } from '../files/private-file-links.js'
import { privateFileResponse, unavailableFile } from '../files/private-file-response.js'
import { createSignedFileUrls } from '../files/signed-url.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { allowedFormWorkspaces, requireFormPermission, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { readDocumentTemplate } from './document-template.js'
import { resolveDocumentProvider } from './render-jobs.js'

const documentId = responseDocumentIdSchema
const documentPath = '/api/v1/documents/{id}'
const documentParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: documentId }
const documentMetadata = responseDocumentSchema
const metadataRow = documentMetadata.omit({ downloadable: true }).extend({ createdAt: v.date(), revokedAt: v.date().nullable(), adapter: v.string().nullable() })
const storedFile = fileLinkSchema.extend({
  fileId: respondentFileIdSchema, size: v.number().int().positive(), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
const documentsPage = responseDocumentsPageSchema
const responseGenerationScope = v.strictObject({
  workspaceId: v.string(), formId: formIdSchema, defaultTemplateId: v.string().nullable(),
})

const sourceJoin = `
  FROM core.submissions s
  JOIN core.forms a ON a.tenant_id = s.tenant_id AND a.id = s.form_id AND a.deleted_at IS NULL
  JOIN core.workspaces w ON w.tenant_id = a.tenant_id AND w.id = a.workspace_id AND w.archived_at IS NULL`
const activeSource = 's.deleted_at IS NULL AND s.anonymized_at IS NULL'
const documentJoin = `
  JOIN core.documents d ON d.tenant_id = s.tenant_id AND d.submission_id = s.id
  JOIN core.document_templates t ON t.tenant_id = d.tenant_id AND t.id = d.template_id
  LEFT JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id AND f.owner_type = 'document' AND f.owner_id = d.id
    AND f.mime = 'application/pdf' AND f.status = 'clean' AND f.sha256 = d.sha256`
const metadataColumns = `d.id, s.id AS "submissionId", t.name AS "templateName", d.template_version AS "templateVersion",
  d.created_at AS "createdAt", d.revoked_at AS "revokedAt", f.adapter`

function authorizeDocumentWorkspace(scope: FormScope, workspaceId: unknown) {
  requireFormPermission(scope, 'documents:read', v.string().parse(workspaceId))
}

async function findDocument(tx: SqlExecutor, scope: FormScope, id: string, columns: string, lock = false) {
  const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
  const [stored] = await tx.query(`SELECT w.id AS "workspaceId", ${columns} ${sourceJoin} ${documentJoin}
    WHERE s.tenant_id = $1 AND d.id = $2 AND ($3::text[] IS NULL OR w.id = ANY($3)) AND ${activeSource}
    ${lock ? 'FOR UPDATE OF d FOR SHARE OF s, a, w' : ''}`,
  [scope.tenantId, id, workspaces])
  if (!stored) throw new WfError('documents.not_found', 'The document was not found')
  const { workspaceId, ...record } = stored
  authorizeDocumentWorkspace(scope, workspaceId)
  return { record, workspaceId: v.string().parse(workspaceId) }
}

export function createDocumentReadRoutes({ kernel, storage, masterKey, publicUrl }: {
  readonly kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
  readonly storage: UploadStorageSelection | undefined
  readonly masterKey: Uint8Array
  readonly publicUrl: string
}): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  const links = createSignedFileUrls(masterKey, publicUrl, 'document')
  function metadata(raw: unknown) {
    const { createdAt, revokedAt, adapter, ...row } = metadataRow.parse(raw)
    return { ...row, createdAt: createdAt.toISOString(), revokedAt: revokedAt?.toISOString() ?? null,
      downloadable: revokedAt === null && !!(storage && adapter && uploadStorageFor(storage, adapter)) }
  }
  async function canGenerate(tx: SqlExecutor, scope: FormScope, source: v.infer<typeof responseGenerationScope>) {
    if (!storage || !can(scope.permissions, 'documents:generate', { workspaceId: source.workspaceId })) return false
    const tenantId = scope.tenantId
    try {
      if (source.defaultTemplateId) {
        const template = await readDocumentTemplate(tx, kernel, tenantId, source.formId, source.defaultTemplateId)
        if (template.kind === 'overlay') return true
      }
      return Boolean(await resolveDocumentProvider(tx, kernel, tenantId))
    } catch (error) {
      if (error instanceof WfError && (error.code === 'plugin.unavailable' || error.code === 'documents.not_found'
        || error.code === 'validation.document_template')) return false
      throw error
    }
  }

  function getFile(id: string) {
    return withScope(async (tx, scope) => {
      const { record: { revokedAt, ...record } } = await findDocument(tx, scope, id, `d.revoked_at AS "revokedAt", f.id AS "fileId", f.adapter,
        f.storage_key AS "storageKey", f.name, f.mime, f.size::float8 AS size, f.sha256`)
      if (revokedAt !== null || !record.fileId || !storage) return unavailableFile()
      const file = storedFile.parse(record)
      const driver = uploadStorageFor(storage, file.adapter)?.driver
      return driver ? { file, driver, now: scope.now, tenantId: scope.tenantId } : unavailableFile()
    })
  }
  return [{
    path: '/api/v1/submissions/{id}/documents', method: 'get', operationId: 'listSubmissionDocuments', summary: 'List the response documents',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ...paging],
    responses: { 200: { description: 'Response document page', schema: documentsPage } },
    async handler({ request, params }) {
      const id = submissionIdSchema.parse(params.id)
      const collection = `documents/${id}`
      const { limit, after } = pagination(request, collection, documentId)
      const data = await withScope(async (tx, scope) => {
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const [response] = await tx.query(`SELECT w.id AS "workspaceId", a.id AS "formId",
          fv.schema #>> '{print,defaultTemplateId}' AS "defaultTemplateId" ${sourceJoin}
          JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
          WHERE s.tenant_id = $1 AND s.id = $2 AND ($3::text[] IS NULL OR w.id = ANY($3)) AND ${activeSource} FOR SHARE OF s, a, w`,
        [scope.tenantId, id, workspaces])
        if (!response) throw new WfError('submissions.not_found', 'The response was not found')
        const source = responseGenerationScope.parse(response)
        authorizeDocumentWorkspace(scope, source.workspaceId)
        const rows = await tx.query(`SELECT ${metadataColumns} ${sourceJoin} ${documentJoin}
          WHERE s.tenant_id = $1 AND s.id = $2 AND ($3::text IS NULL OR d.id < $3) AND ${activeSource}
          ORDER BY d.id DESC LIMIT $4`, [scope.tenantId, id, after, limit + 1])
        const generationAvailable = await canGenerate(tx, scope, source)
        return { ...page(collection, rows.map(metadata), limit), generationAvailable,
          revocationAvailable: can(scope.permissions, 'documents:manage', { workspaceId: source.workspaceId }) }
      })
      return jsonResponse(documentsPage.parse(data), 200, privateFileHeaders)
    },
  }, {
    path: documentPath, method: 'get', operationId: 'getDocument', summary: 'Read document metadata',
    authentication: 'required', parameters: [documentParameter], responses: { 200: { description: 'Document metadata', schema: documentMetadata } },
    async handler({ params }) {
      const { record } = await withScope((tx, scope) => findDocument(tx, scope, documentId.parse(params.id), metadataColumns))
      return jsonResponse(documentMetadata.parse(metadata(record)), 200, privateFileHeaders)
    },
  }, jsonBodyRoute({
    path: `${documentPath}/revoke`, method: 'post', operationId: 'revokeDocument', summary: 'Revoke the document and its download access',
    authentication: 'required', parameters: [documentParameter], body: documentRevocationInputSchema, maxBodyBytes: 512,
    responses: { 200: { description: 'Document revocation receipt', schema: documentRevocationSchema } },
  }, async ({ params }, { reason }) => {
    const id = documentId.parse(params.id)
    const receipt = await withScope(async (tx, scope) => {
      const { record, workspaceId } = await findDocument(tx, scope, id, 'd.revoked_at AS "revokedAt"', true)
      requireFormPermission(scope, 'documents:manage', workspaceId)
      const previous = v.date().nullable().parse(record.revokedAt)
      if (previous) return { id, revokedAt: previous.toISOString() }
      const { tenantId } = scope
      const [updated] = await tx.query(`UPDATE core.documents SET revoked_at = GREATEST(clock_timestamp(), created_at)
        WHERE tenant_id = $1 AND id = $2 RETURNING revoked_at AS "revokedAt"`, [tenantId, id])
      const revokedAt = v.date().parse(updated?.revokedAt)
      const event = await tx.emit('document.revoked', { reason }, { subject: { type: 'document', id } })
      await appendAudit(tx, { tenantId, actor: event.actor, subject: event.subject, action: event.type,
        data: { reason }, occurredAt: event.occurredAt, sourceEventId: event.id })
      return { id, revokedAt: revokedAt.toISOString() }
    })
    return jsonResponse(documentRevocationSchema.parse(receipt), 200, privateFileHeaders)
  }), {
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
    authentication: 'required', parameters: [documentParameter,
      { in: 'query', name: 'exp', required: false, schema: v.string() }, { in: 'query', name: 'sig', required: false, schema: v.string() }],
    responses: { 200: { description: 'PDF bytes', contentType: 'application/pdf' }, 206: { description: 'PDF byte range', contentType: 'application/pdf' } },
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
  }]
}

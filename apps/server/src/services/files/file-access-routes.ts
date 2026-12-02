import { v } from '@oxog/vld'
import { resolveInstallationPublicUrl, type DatabasePools, type SqlExecutor } from '@wrongform/kernel'
import { respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, withFormScope } from '../forms/form-access.js'
import { withRespondentSession } from '../respondent/session-access.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { fileDisposition, privateFileResponse, unavailableFile } from './private-file-response.js'
import { createSignedFileUrls, fileUrlSeconds } from './signed-url.js'
import { respondentFileIdSchema } from './tus-protocol.js'
import type { UploadStorage } from './upload-records.js'

const fileIdParameter: HttpParameter = { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }
const sessionParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }
const dispositionParameter: HttpParameter = { in: 'query', name: 'disposition', required: false, schema: v.enum(['attachment', 'inline']) }
const fileGrantResponses = { 200: { description: 'Short-lived file link', schema: v.strictObject({ url: v.string(), expiresAt: v.string() }) } }
const fileLinkSchema = v.strictObject({ storageKey: v.string(), name: v.string(), mime: v.string() })
const privateFileSchema = fileLinkSchema.extend({
  size: v.number().int().nonnegative(), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})

export function createFileAccessRoutes({ database, kernel, storage, masterKey, publicUrl }: {
  readonly database: DatabasePools
  readonly kernel: TenantManagementKernel
  readonly storage: UploadStorage
  readonly masterKey: Uint8Array
  readonly publicUrl: string
}): readonly HttpRoute[] {
  const signer = createSignedFileUrls(masterKey, publicUrl)
  const fallback = new URL(publicUrl)
  const withScope = withFormScope(kernel)

  async function issueLink(tx: SqlExecutor, request: Request, row: unknown, tenantId: string, fileId: string, now: Date) {
    if (!row) return unavailableFile()
    const file = fileLinkSchema.parse(row)
    const disposition = fileDisposition(file.mime, new URL(request.url).searchParams.get('disposition'))
    const grant = { tenantId, fileId, disposition }
    const signed = storage.driver.presignGet
      ? { url: await storage.driver.presignGet(file.storageKey, { expiresInSeconds: fileUrlSeconds, filename: file.name, disposition }),
        expiresAt: new Date(now.getTime() + fileUrlSeconds * 1_000).toISOString() }
      : signer.issue(grant, now, await resolveInstallationPublicUrl(tx, fallback))
    return jsonResponse(signed, 200, { 'Cache-Control': 'private, no-store' })
  }

  const download: Pick<HttpRoute, 'path' | 'parameters' | 'handler'> = {
    path: '/files/{fileId}', parameters: [fileIdParameter],
    async handler({ request, params }) {
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { searchParams } = new URL(request.url)
      const [expiry, extraExpiry] = searchParams.getAll('exp')
      const [signature, extraSignature] = searchParams.getAll('sig')
      if (extraExpiry !== undefined || extraSignature !== undefined) return unavailableFile()
      const { now } = kernel.requests.require()
      const grant = signer.verify(fileId, expiry ?? null, signature ?? null, now)
      if (!grant) return unavailableFile()
      const [row] = await database.withTenant(grant.tenantId, tx => tx.query(`
        SELECT f.storage_key AS "storageKey", f.name, f.mime, f.size::float8 AS size, f.sha256
        FROM core.files f JOIN core.tenants t ON t.id = f.tenant_id AND t.status = 'active'
        WHERE f.tenant_id = $1 AND f.id = $2 AND f.adapter = $3 AND f.status = 'clean' AND f.sha256 IS NOT NULL
      `, [grant.tenantId, fileId, storage.name]))
      if (!row) return unavailableFile()
      return privateFileResponse(request, storage.driver, privateFileSchema.parse(row), grant)
    },
  }
  return [{
    path: '/api/public/v1/sessions/{id}/attachments/{fileId}/url', method: 'get', operationId: 'getRespondentAttachmentLink',
    summary: 'Get a link to a clean attachment in the current respondent session',
    parameters: [sessionParameter, fileIdParameter, dispositionParameter], responses: fileGrantResponses,
    async handler({ request, params }) {
      const sessionId = respondentSessionIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { now } = kernel.requests.require()
      return withRespondentSession(database, sessionId, request.headers.get('authorization'), now, async (tx, respondent) => {
        const { tenantId } = respondent.link
        const [file] = await tx.query(`
          SELECT storage_key AS "storageKey", name, mime FROM core.files
          WHERE tenant_id = $1 AND id = $2 AND adapter = $3 AND status = 'clean' AND sha256 IS NOT NULL
            AND owner_type = 'respondent_session' AND owner_id = $4 AND respondent_session_id = $4
        `, [tenantId, fileId, storage.name, respondent.session.id])
        return issueLink(tx, request, file, tenantId, fileId, now)
      })
    },
  }, {
    path: '/api/v1/files/{fileId}/url', method: 'get', operationId: 'getSubmissionFileLink',
    summary: 'Get a link to a clean submission attachment', authentication: 'required',
    parameters: [fileIdParameter, dispositionParameter], responses: fileGrantResponses,
    async handler({ request, params }) {
      const fileId = respondentFileIdSchema.parse(params.fileId)
      return withScope(async (tx, scope) => {
        const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
        const [file] = await tx.query(`
          SELECT f.storage_key AS "storageKey", f.name, f.mime FROM core.files f
          JOIN core.respondent_sessions s ON s.tenant_id = f.tenant_id AND s.id = f.respondent_session_id
          JOIN core.forms a ON a.tenant_id = s.tenant_id AND a.id = s.form_id AND a.deleted_at IS NULL
          JOIN core.workspaces w ON w.tenant_id = a.tenant_id AND w.id = a.workspace_id AND w.archived_at IS NULL
          WHERE f.tenant_id = $1 AND f.id = $2 AND f.adapter = $3 AND f.status = 'clean' AND f.sha256 IS NOT NULL
            AND f.owner_type = 'submission' AND ($4::text[] IS NULL OR w.id = ANY($4))
        `, [scope.tenantId, fileId, storage.name, workspaces])
        return issueLink(tx, request, file, scope.tenantId, fileId, scope.now)
      })
    },
  }, {
    ...download, method: 'get', operationId: 'downloadPrivateFile', summary: 'Stream a private file covered by a valid signature',
    responses: { 200: { description: 'File' }, 206: { description: 'Partial file' }, 416: { description: 'Byte range unavailable' } },
  }, {
    ...download, method: 'head', operationId: 'headPrivateFile', summary: 'Read metadata of a signed private file',
    responses: { 200: { description: 'File metadata' } },
  }]
}

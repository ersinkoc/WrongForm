import { v } from '@oxog/vld'
import { appendAudit, can, formValuesSchema, migrateSchema, tenantIdSchema } from '@wrongform/kernel'
import type { DatabasePools, InstallationKeySource, SqlExecutor, TenantContentRouter } from '@wrongform/kernel'
import { respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { workspaceIdSchema } from '../../api/schemas/tenant-workspaces.js'
import type { HttpParameter, HttpRequest, HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { withRespondentSession } from '../respondent/session-access.js'
import { hasSensitiveSubmissionFiles, visibleSubmissionFileIds } from '../submissions/submission-files.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { fileDisposition, privateFileResponse, unavailableFile } from './private-file-response.js'
import { createPrivateFileLinks, fileLinkResponses, fileLinkSchema } from './private-file-links.js'
import { fileContentKeyVersion, storedFileSize } from './protected-file-content.js'
import type { ProtectedFileContent } from './protected-file-content.js'
import type { FileUrlGrant } from './signed-url.js'
import { respondentFileIdSchema } from './tus-protocol.js'
import { uploadStorageFor, uploadStorageNames, type UploadStorageSelection } from './upload-records.js'

const fileIdParameter: HttpParameter = { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }
const sessionParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema }
const dispositionParameter: HttpParameter = { in: 'query', name: 'disposition', required: false, schema: v.enum(['attachment', 'inline']) }
const privateFileSchema = fileLinkSchema.extend({
  contentKeyVersion: fileContentKeyVersion, size: v.number().int().nonnegative(), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
const respondentFileRow = fileLinkSchema.extend({ protectedContent: v.boolean() })
const submissionFileRow = privateFileSchema.extend({
  submissionId: submissionIdSchema, workspaceId: workspaceIdSchema, values: v.unknown(), formSchema: v.unknown(),
})

export function createFileAccessRoutes({ database, kernel, storage, masterKey, publicUrl, protection, content }: {
  readonly database: DatabasePools
  readonly kernel: TenantManagementKernel
  readonly storage: UploadStorageSelection
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly protection?: ProtectedFileContent
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}): readonly HttpRoute[] {
  const links = createPrivateFileLinks(storage, masterKey, publicUrl)
  const adapters = uploadStorageNames(storage)
  const withScope = withFormReadScope(kernel, content)

  async function serveFile(request: Request, file: v.infer<typeof privateFileSchema>, grant: FileUrlGrant) {
    const driver = uploadStorageFor(storage, file.adapter)?.driver
    if (!driver) return unavailableFile()
    if (file.contentKeyVersion === null) return privateFileResponse(request, driver, file, grant)
    if (!protection) return unavailableFile()
    return privateFileResponse(request, driver, file, grant, {
      storageSize: storedFileSize(file),
      open: () => database.withTenant(grant.tenantId, tx => protection.open(tx, driver, grant.tenantId, { ...file, fileId: grant.fileId })),
    })
  }

  async function readSubmissionFile(tx: SqlExecutor, scope: FormScope, authority: SqlExecutor, fileId: string) {
    const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
    const [row] = await tx.query(`
      SELECT f.adapter, f.storage_key AS "storageKey", f.name, f.mime, f.size::float8 AS size, f.sha256,
        f.content_key_version AS "contentKeyVersion", r.id AS "submissionId", w.id AS "workspaceId", r."values", fv.schema AS "formSchema"
      FROM core.files f
      JOIN core.respondent_sessions s ON s.tenant_id = f.tenant_id AND s.id = f.respondent_session_id
      JOIN core.submissions r ON r.tenant_id = f.tenant_id AND r.id = f.owner_id AND r.form_id = s.form_id
        AND r.deleted_at IS NULL AND r.anonymized_at IS NULL
      JOIN core.forms a ON a.tenant_id = s.tenant_id AND a.id = s.form_id AND a.deleted_at IS NULL
      JOIN core.workspaces w ON w.tenant_id = a.tenant_id AND w.id = a.workspace_id AND w.archived_at IS NULL
      JOIN core.form_versions fv ON fv.tenant_id = r.tenant_id AND fv.form_id = r.form_id AND fv.id = r.form_version_id
      WHERE f.tenant_id = $1 AND f.id = $2 AND f.adapter = ANY($3::text[]) AND f.status = 'clean' AND f.sha256 IS NOT NULL
        AND f.owner_type = 'submission' AND ($4::text[] IS NULL OR w.id = ANY($4))
    `, [scope.tenantId, fileId, adapters, workspaces])
    if (!row) return unavailableFile()
    const { workspaceId, submissionId, values, formSchema, ...file } = submissionFileRow.parse(row)
    if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:read', workspaceId)
    const publication = migrateSchema(formSchema)
    if (!publication.success) return unavailableFile()
    const sensitive = file.contentKeyVersion !== null || (hasSensitiveSubmissionFiles(publication.data) &&
      !visibleSubmissionFileIds(publication.data, formValuesSchema.parse(values)).has(fileId))
    if (sensitive && !can(scope.permissions, 'submissions:read_sensitive', { workspaceId })) return unavailableFile()
    return { file, sensitive, submissionId }
  }

  function recordSensitiveGrant(authority: SqlExecutor, scope: FormScope, submissionId: string) {
    return appendAudit(authority, {
      tenantId: scope.tenantId, actor: { type: scope.actor.kind, id: scope.actor.id }, action: 'submission.sensitive_file_grant',
      subject: { type: 'submission', id: submissionId }, data: {}, occurredAt: scope.now.toISOString(),
    })
  }

  async function downloadSubmissionFile({ request, params }: HttpRequest) {
    const fileId = respondentFileIdSchema.parse(params.fileId)
    const { searchParams } = new URL(request.url)
    const expectedTenant = searchParams.get('tenant')
    const { file, tenantId } = await withScope(async (tx, scope, authority) => {
      if (expectedTenant && expectedTenant !== scope.tenantId) return unavailableFile()
      const { file, sensitive, submissionId } = await readSubmissionFile(tx, scope, authority, fileId)
      if (sensitive && request.method === 'GET') await recordSensitiveGrant(authority, scope, submissionId)
      return { file, tenantId: scope.tenantId }
    })
    return serveFile(request, file, { fileId, tenantId, disposition: fileDisposition(file.mime, searchParams.get('disposition')) })
  }

  const download: Pick<HttpRoute, 'path' | 'parameters' | 'handler'> = {
    path: '/files/{fileId}', parameters: [fileIdParameter],
    async handler({ request, params, customDomain }) {
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { searchParams } = new URL(request.url)
      const [expiry, extraExpiry] = searchParams.getAll('exp')
      const [signature, extraSignature] = searchParams.getAll('sig')
      if (extraExpiry !== undefined || extraSignature !== undefined) return unavailableFile()
      const { now } = kernel.requests.require()
      const grant = links.verify(fileId, expiry ?? null, signature ?? null, now)
      if (!grant || (customDomain && grant.tenantId !== customDomain.tenantId)) return unavailableFile()
      const read = (tx: SqlExecutor) => tx.query(`
        SELECT f.adapter, f.storage_key AS "storageKey", f.name, f.mime, f.size::float8 AS size, f.sha256, f.content_key_version AS "contentKeyVersion"
        FROM core.files f JOIN core.tenants t ON t.id = f.tenant_id AND t.status = 'active'
        WHERE f.tenant_id = $1 AND f.id = $2 AND f.adapter = ANY($3::text[]) AND f.status = 'clean' AND f.sha256 IS NOT NULL
          AND f.owner_type NOT IN ('export', 'gdpr', 'document')
      `, [grant.tenantId, fileId, adapters])
      const [row] = await database.withTenant(grant.tenantId, authority => content
        ? content.read(grant.tenantId, authority, read)
        : read(authority))
      if (!row) return unavailableFile()
      return serveFile(request, privateFileSchema.parse(row), grant)
    },
  }
  const submissionDownloadRoute = {
    path: '/api/v1/files/{fileId}/download', authentication: 'required', handler: downloadSubmissionFile,
    parameters: [fileIdParameter, dispositionParameter, { in: 'query', name: 'tenant', required: false, schema: tenantIdSchema }],
  } satisfies Pick<HttpRoute, 'path' | 'authentication' | 'handler' | 'parameters'>
  return [{
    path: '/api/public/v1/sessions/{id}/attachments/{fileId}/url', method: 'get', operationId: 'getRespondentAttachmentLink',
    summary: 'Get a link to a clean attachment in the current respondent session',
    parameters: [sessionParameter, fileIdParameter, dispositionParameter], responses: fileLinkResponses,
    async handler({ request, params, customDomain }) {
      const sessionId = respondentSessionIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { now } = kernel.requests.require()
      return withRespondentSession(database, sessionId, request.headers.get('authorization'), now, customDomain?.tenantId, async (tx, respondent, _linkAtLimit, authority) => {
        const { tenantId } = respondent.link
        const [row] = await tx.query(`
          SELECT adapter, storage_key AS "storageKey", name, mime, content_key_version IS NOT NULL AS "protectedContent" FROM core.files
          WHERE tenant_id = $1 AND id = $2 AND adapter = ANY($3::text[]) AND status = 'clean' AND sha256 IS NOT NULL
            AND owner_type = 'respondent_session' AND owner_id = $4 AND respondent_session_id = $4
        `, [tenantId, fileId, adapters, respondent.session.id])
        if (!row) return unavailableFile()
        const { protectedContent, ...file } = respondentFileRow.parse(row)
        return links.issue(authority, file, { tenantId, fileId, forcePrivateStream: protectedContent },
          new URL(request.url).searchParams.get('disposition'), now, customDomain?.origin)
      }, { includeContacts: false, ...(content && { content }) })
    },
  }, {
    path: '/api/v1/files/{fileId}/url', method: 'get', operationId: 'getSubmissionFileLink',
    summary: 'Get a link to a clean submission attachment', authentication: 'required',
    parameters: [fileIdParameter, dispositionParameter], responses: fileLinkResponses,
    async handler({ request, params }) {
      const fileId = respondentFileIdSchema.parse(params.fileId)
      return withScope(async (tx, scope, authority) => {
        const { file, sensitive, submissionId } = await readSubmissionFile(tx, scope, authority, fileId)
        const { adapter, storageKey, name, mime } = file
        const response = await links.issue(authority, { adapter, storageKey, name, mime },
          { tenantId: scope.tenantId, fileId, forcePrivateStream: sensitive },
          new URL(request.url).searchParams.get('disposition'), scope.now)
        if (sensitive && response.ok) await recordSensitiveGrant(authority, scope, submissionId)
        return response
      })
    },
  }, {
    ...submissionDownloadRoute, method: 'head', operationId: 'headSubmissionAttachment', summary: 'Check access to a response attachment',
    responses: { 200: { description: 'Attachment metadata' } },
  }, {
    ...submissionDownloadRoute, method: 'get', operationId: 'downloadSubmissionAttachment', summary: 'Download a response attachment with current permissions',
    responses: { 200: { description: 'Attachment', contentType: 'application/octet-stream' },
      206: { description: 'Partial attachment', contentType: 'application/octet-stream' }, 416: { description: 'Byte range unavailable' } },
  }, {
    ...download, method: 'get', operationId: 'downloadPrivateFile', summary: 'Stream a private file covered by a valid signature',
    responses: { 200: { description: 'File' }, 206: { description: 'Partial file' }, 416: { description: 'Byte range unavailable' } },
  }, {
    ...download, method: 'head', operationId: 'headPrivateFile', summary: 'Read metadata of a signed private file',
    responses: { 200: { description: 'File metadata' } },
  }]
}

import { v } from '@oxog/vld'
import { privacyExportLinkSchema, privacyRequestIdSchema } from '@wrongform/builder-core'
import { tenantIdSchema } from '@wrongform/kernel'
import type { InstallationKeySource, TenantContentReader } from '@wrongform/kernel'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRequest, HttpRoute } from '../../http/route.js'
import { fileLinkSchema, privateFileHeaders, signedFileParameters } from '../files/private-file-links.js'
import { privateFileResponse, unavailableFile } from '../files/private-file-response.js'
import { createSignedFileUrls } from '../files/signed-url.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { tenantManagement } from '../tenancy/tenant-management.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { requireProtectedArchiveAccess } from './protected-archive-access.js'

const path = '/api/v1/gdpr-requests/{id}'
const idParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: privacyRequestIdSchema }
const tenantParameter: HttpParameter = { in: 'query', name: 'tenant', required: false, schema: tenantIdSchema }
const downloadResponses = {
  200: { description: 'ZIP archive', contentType: 'application/octet-stream' },
  206: { description: 'ZIP archive byte range', contentType: 'application/octet-stream' },
  404: { description: 'Privacy archive unavailable' }, 416: { description: 'Byte range unavailable' },
} satisfies HttpRoute['responses']
const storedArchive = v.strictObject({
  ...fileLinkSchema.shape, fileId: respondentFileIdSchema, size: v.number().int().nonnegative(),
  sha256: v.string().regex(/^[0-9a-f]{64}$/u), expiresAt: v.date(), protectedWorkspaces: v.array(v.string()),
})

const downloadPath = (id: string) => `/api/v1/gdpr-requests/${id}/download`

export function createPrivacyDownloadRoutes({ kernel, storage, masterKey, publicUrl, content }: {
  readonly kernel: TenantManagementKernel
  readonly storage: UploadStorageSelection | undefined
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly content?: Pick<TenantContentReader, 'read'>
}): readonly HttpRoute[] {
  const management = tenantManagement(kernel, 'gdpr:manage', undefined, content)
  const signatures = createSignedFileUrls(masterKey, publicUrl, 'privacy-archive')

  function requireArchive(id: string, expectedTenant: string | null = null) {
    return management.read(async (tx, scope, _, authority) => {
      const { tenantId, now } = scope
      if (!storage || (expectedTenant !== null && expectedTenant !== tenantId)) return unavailableFile()
      const [row] = await tx.query(`
        SELECT f.id AS "fileId", f.adapter, f.storage_key AS "storageKey", f.name, f.mime,
          f.size::float8 AS size, f.sha256, f.expires_at AS "expiresAt", r.protected_workspaces AS "protectedWorkspaces"
        FROM core.gdpr_requests r JOIN core.files f ON f.tenant_id = r.tenant_id AND f.id = r.result_file_id
          AND f.owner_type = 'gdpr' AND f.owner_id = r.id
        WHERE r.tenant_id = $1 AND r.id = $2 AND r.kind = 'export' AND r.status = 'completed'
          AND f.status = 'clean' AND f.mime = 'application/zip' AND f.sha256 IS NOT NULL AND f.expires_at > $3
      `, [tenantId, id, now])
      if (!row) return unavailableFile()
      const { protectedWorkspaces, ...file } = storedArchive.parse(row)
      await requireProtectedArchiveAccess(authority, scope, protectedWorkspaces)
      const driver = uploadStorageFor(storage, file.adapter)?.driver
      return driver ? { file, driver, now, tenantId } : unavailableFile()
    })
  }

  const contentRoute = {
    path: `${path}/content`, authentication: 'required', parameters: [idParameter, tenantParameter],
    async handler({ request, params }: HttpRequest) {
      const id = privacyRequestIdSchema.parse(params.id)
      const { tenantId, file, driver } = await requireArchive(id, new URL(request.url).searchParams.get('tenant'))
      return privateFileResponse(request, driver, file, { tenantId, fileId: file.fileId, disposition: 'attachment' })
    },
  } satisfies Pick<HttpRoute, 'path' | 'authentication' | 'parameters' | 'handler'>

  return [{
    path: `${path}/url`, method: 'get', operationId: 'getPrivacyExportLink', authentication: 'required',
    summary: 'Issue a private link to a completed personal data archive', parameters: [idParameter],
    responses: { 200: { description: 'Short-lived privacy archive link', schema: privacyExportLinkSchema },
      404: { description: 'Privacy archive unavailable' } },
    async handler({ params }) {
      const id = privacyRequestIdSchema.parse(params.id)
      const { file, now, tenantId } = await requireArchive(id)
      const link = signatures.issue({ tenantId, fileId: file.fileId, disposition: 'attachment' }, now)
      const expiresAt = new Date(Math.min(file.expiresAt.getTime(), Date.parse(link.expiresAt))).toISOString()
      const url = downloadPath(id) + new URL(link.url).search
      return jsonResponse(privacyExportLinkSchema.parse({ url, expiresAt }), 200, privateFileHeaders)
    },
  }, {
    path: `${path}/download`, method: 'get', operationId: 'downloadPrivacyExport', authentication: 'required',
    summary: 'Stream the organization’s private personal data archive', parameters: [idParameter, ...signedFileParameters(true)],
    responses: downloadResponses,
    async handler({ request, params }) {
      const id = privacyRequestIdSchema.parse(params.id)
      const { searchParams } = new URL(request.url)
      const [expiry, duplicateExpiry] = searchParams.getAll('exp')
      const [signature, duplicateSignature] = searchParams.getAll('sig')
      if (!expiry || !signature || duplicateExpiry !== undefined || duplicateSignature !== undefined) return unavailableFile()
      const { file, driver, now, tenantId } = await requireArchive(id)
      const grant = signatures.verify(file.fileId, expiry, signature, now)
      if (grant?.tenantId !== tenantId || grant.disposition !== 'attachment') return unavailableFile()
      return privateFileResponse(request, driver, file, grant)
    },
  }, {
    ...contentRoute, method: 'get', operationId: 'getPrivacyExportContent', summary: 'Stream the organization’s ready personal data archive',
    responses: downloadResponses,
  }, {
    ...contentRoute, method: 'head', operationId: 'headPrivacyExportContent', summary: 'Check the organization’s ready personal data archive',
    responses: { 200: { description: 'Privacy archive metadata' }, 404: downloadResponses[404] },
  }]
}

import { v } from '@oxog/vld'
import { documentRenderStatusSchema, respondentReceiptDocumentSchema, submissionIdSchema } from '@wrongform/builder-core/query'
import type { DatabasePools, InstallationKeySource, SqlExecutor, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { fileLinkSchema, privateFileHeaders, signedFileParameters } from '../files/private-file-links.js'
import { privateFileResponse, unavailableFile } from '../files/private-file-response.js'
import { createSignedFileUrls } from '../files/signed-url.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { locateRespondentSession } from '../respondent/session-access.js'

const documentPath = '/api/public/v1/sessions/{id}/receipts/{submissionId}/document'
const downloadPath = (sessionId: string, submissionId: string) => `/api/public/v1/sessions/${sessionId}/receipts/${submissionId}/document/download`
const parameters: readonly HttpParameter[] = [
  { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema },
  { in: 'path', name: 'submissionId', required: true, schema: submissionIdSchema },
]
const fileRow = fileLinkSchema.extend({
  fileId: respondentFileIdSchema, size: v.number().int().positive(), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})
const rateLimit: NonNullable<HttpRoute['rateLimit']> = ({ clientIp }) => ({
  namespace: 'respondent-receipt-ip', subject: clientIp ?? 'unavailable', limit: 180, windowMs: 300_000,
})

export function createRespondentReceiptDocumentRoutes({ database, requests, storage, masterKey, publicUrl, content }: {
  readonly database: DatabasePools
  readonly requests: WrongformKernel['requests']
  readonly storage: UploadStorageSelection
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly content?: Pick<TenantContentReader, 'read'>
}): readonly HttpRoute[] {
  const links = createSignedFileUrls(masterKey, publicUrl, 'respondent-receipt')
  async function load({ request, params, customDomain }: Parameters<HttpRoute['handler']>[0]) {
    const id = respondentSessionIdSchema.parse(params.id)
    const submissionId = submissionIdSchema.parse(params.submissionId)
    const { now } = requests.require()
    const proof = await locateRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, content !== undefined)
    const { tenantId } = proof
    const read = (tx: SqlExecutor) => tx.query(`
      SELECT w.id AS "workspaceId", j.status, f.id AS "fileId", f.adapter, f.storage_key AS "storageKey", f.name, f.mime,
        f.size::float8 AS size, f.sha256
      FROM core.document_render_jobs j
      JOIN core.submissions s ON s.tenant_id = j.tenant_id AND s.id = j.submission_id AND s.session_id = j.requested_by
        AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      JOIN core.respondent_sessions r ON r.tenant_id = s.tenant_id AND r.id = s.session_id AND r.form_id = s.form_id
        AND r.form_version_id = s.form_version_id AND r.link_id = s.link_id AND r.token_hash = $4 AND r.expires_at > $5
      JOIN core.forms a ON a.tenant_id = s.tenant_id AND a.id = s.form_id AND a.workspace_id = j.workspace_id AND a.deleted_at IS NULL
      JOIN core.workspaces w ON w.tenant_id = a.tenant_id AND w.id = a.workspace_id AND w.archived_at IS NULL
      JOIN core.tenants t ON t.id = j.tenant_id AND t.status = 'active'
      LEFT JOIN core.documents d ON d.tenant_id = j.tenant_id AND d.id = j.id AND d.submission_id = s.id
        AND d.file_id = j.file_id AND d.revoked_at IS NULL
      LEFT JOIN core.files f ON f.tenant_id = d.tenant_id AND f.id = d.file_id AND f.owner_type = 'document' AND f.owner_id = d.id
        AND f.status = 'clean' AND f.mime = 'application/pdf' AND f.sha256 = d.sha256
      WHERE j.tenant_id = $1 AND j.submission_id = $2 AND j.requested_by = $3 AND j.requested_by_kind = 'respondent' AND j.receipt_public
    `, [tenantId, submissionId, id, proof.digest, now])
    const find = async (tx: SqlExecutor, authority: SqlExecutor) => {
      const [row] = await read(tx)
      if (!row) return
      const { workspaceId, ...record } = row
      if (tx === authority) return record
      const [workspace] = await authority.query(`SELECT id FROM core.workspaces
        WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, v.string().parse(workspaceId)])
      if (workspace) return record
    }
    const row = await database.withTenant(tenantId, async authority => {
      if (!content) return find(authority, authority)
      const [tenant] = await authority.query("SELECT id FROM core.tenants WHERE id = $1 AND status = 'active' FOR SHARE", [tenantId])
      if (tenant) return content.read(tenantId, authority, tx => find(tx, authority))
    })
    if (!row) return unavailableFile()
    const { status, ...stored } = row
    const state = documentRenderStatusSchema.shape.status.parse(status)
    if (state !== 'ready') return { status: state } as const
    if (!stored.fileId) return unavailableFile()
    const file = fileRow.parse(stored)
    const driver = uploadStorageFor(storage, file.adapter)?.driver
    if (!driver) return unavailableFile()
    return { status: 'ready' as const, file, driver, now, tenantId, id, submissionId }
  }
  return [{
    path: documentPath, method: 'get', operationId: 'getRespondentReceiptDocument', summary: 'Get the current session’s receipt PDF status',
    parameters: [...parameters, { in: 'header', name: 'X-WF-Receipt-Transport', required: false, schema: v.string() }],
    rateLimit, responses: { 200: { description: 'Receipt PDF status', schema: respondentReceiptDocumentSchema } },
    async handler(event) {
      const record = await load(event)
      if (record.status !== 'ready') return jsonResponse(record, 200, privateFileHeaders)
      const { file, tenantId, now, id, submissionId } = record
      const grant = links.issue({ tenantId, fileId: file.fileId, disposition: 'attachment' }, now)
      const signedQuery = new URL(grant.url).search
      const proof = event.request.headers.get('x-wf-receipt-transport') === 'header' ? '#' + signedQuery.slice(1) : signedQuery
      const url = downloadPath(id, submissionId) + proof
      return jsonResponse(respondentReceiptDocumentSchema.parse({ status: record.status, url, expiresAt: grant.expiresAt, filename: file.name }), 200, privateFileHeaders)
    },
  }, {
    path: `${documentPath}/download`, method: 'get', operationId: 'downloadRespondentReceiptDocument', summary: 'Download the current session’s signed PDF',
    parameters: [...parameters, ...signedFileParameters(false),
      { in: 'header', name: 'X-WF-Receipt-Grant', required: false, schema: v.string() }], rateLimit,
    responses: { 200: { description: 'Receipt PDF bytes', contentType: 'application/pdf' }, 206: { description: 'Receipt PDF range', contentType: 'application/pdf' } },
    async handler(event) {
      const { request } = event
      const { searchParams } = new URL(request.url)
      const header = request.headers.get('x-wf-receipt-grant')
      if (header !== null && (searchParams.size !== 0 || header.length > 256)) return unavailableFile()
      const proof = header === null ? searchParams : new URLSearchParams(header)
      if (header !== null && proof.size !== 2) return unavailableFile()
      const [expiry, extraExpiry] = proof.getAll('exp')
      const [signature, extraSignature] = proof.getAll('sig')
      if (!expiry || !signature || extraExpiry !== undefined || extraSignature !== undefined) return unavailableFile()
      const record = await load(event)
      if (record.status !== 'ready') return unavailableFile()
      const { file, driver, tenantId, now } = record
      const grant = links.verify(file.fileId, expiry, signature, now)
      if (grant?.tenantId !== tenantId || grant.disposition !== 'attachment') return unavailableFile()
      return privateFileResponse(request, driver, file, grant)
    },
  }]
}

import { v } from '@oxog/vld'
import { digitizeDocxMaxBytes, digitizeDocxMime, digitizeDocxSource, documentPdfSourceMaxBytes, documentPdfSourceSchema } from '@wrongform/builder-core/query'
import { can, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { workspaceIdSchema } from '../../../api/schemas/tenant-workspaces.js'
import { jsonResponse } from '../../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../../http/route.js'
import { readPdfSourceUpload } from '../../documents/overlay-source.js'
import { readPrivateDocumentUpload } from '../../files/document-source-upload.js'
import { storeOwnedUpload } from '../../files/owned-upload.js'
import { privateFileHeaders } from '../../files/private-file-links.js'
import { respondentFileIdSchema } from '../../files/tus-protocol.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { requireFormWorkspace, withFormReadScope, withFormScope } from '../../forms/form-access.js'
import type { FormScope } from '../../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../../tenancy/creation-requests.js'

const workspaceParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: workspaceIdSchema }
const fileParameter: HttpParameter = { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }
const storageFields = {
  adapter: v.string().min(1), storageKey: v.string().min(1), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
}
const storedPdfSource = documentPdfSourceSchema.extend(storageFields)
const storedDocxSource = digitizeDocxSource.extend(storageFields)

export async function requireDigitizeWorkspace(tx: SqlExecutor, scope: FormScope, workspaceId: string, authority = tx) {
  if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
  await requireFormWorkspace(authority, scope, 'forms:create', workspaceId)
  if (authority !== tx) await requireFormWorkspace(tx, scope, 'forms:create', workspaceId)
}

async function queryDigitizeDocument(tx: SqlExecutor, scope: FormScope, workspaceId: string, fileId: string, mime: string, maxBytes: number, authority: SqlExecutor) {
  await requireDigitizeWorkspace(tx, scope, workspaceId, authority)
  const [record] = await tx.query(`
    SELECT id AS "fileId", adapter, storage_key AS "storageKey", name, mime, size::float8 AS size, sha256, status
    FROM core.files WHERE tenant_id = $1 AND owner_type = 'ai' AND owner_id = $2 AND id = $3
      AND mime = $5 AND status IN ('clean', 'quarantined', 'rejected') AND sha256 IS NOT NULL
      AND size BETWEEN 1 AND $4 AND (expires_at IS NULL OR expires_at > transaction_timestamp())
  `, [scope.tenantId, workspaceId, fileId, maxBytes, mime])
  if (!record) throw new WfError('documents.not_found', 'The digitization source was not found')
  return record
}

export async function readDigitizeSource(tx: SqlExecutor, scope: FormScope, workspaceId: string, fileId: string, authority = tx) {
  return storedPdfSource.parse(await queryDigitizeDocument(tx, scope, workspaceId, fileId, 'application/pdf', documentPdfSourceMaxBytes, authority))
}

export async function readDigitizeDocxSource(tx: SqlExecutor, scope: FormScope, workspaceId: string, fileId: string, authority = tx) {
  return storedDocxSource.parse(await queryDigitizeDocument(tx, scope, workspaceId, fileId, digitizeDocxMime, digitizeDocxMaxBytes, authority))
}

export { readPdfSourceBytes as readDigitizeSourceBytes } from '../../documents/overlay-source.js'

type SourceOptions = {
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events' | 'hooks'>
  readonly storage: UploadStorageSelection
  readonly scanFiles: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'> | undefined
}

export function createDigitizeSourceRoutes(options: SourceOptions): readonly HttpRoute[] {
  return [...documentRoutes(options, 'PDF'), ...documentRoutes(options, 'DOCX')]
}

function documentRoutes({ kernel, storage, scanFiles, content }: SourceOptions, format: 'PDF' | 'DOCX'): readonly HttpRoute[] {
  const pdf = format === 'PDF'
  const path = `/api/v1/workspaces/{id}/ai/digitize/${pdf ? 'sources' : 'docx'}` as const
  const mime = pdf ? 'application/pdf' : digitizeDocxMime
  const schema = pdf ? documentPdfSourceSchema : digitizeDocxSource
  const readScope = withFormReadScope(kernel, content)
  const writeScope = withFormScope(kernel, content)
  return [{
    path, method: 'post', operationId: pdf ? 'uploadDigitizePdfSource' : 'uploadDigitizeDocxSource', summary: `Upload a private ${format} for form digitization`,
    authentication: 'required', parameters: [workspaceParameter, idempotencyKey,
      { in: 'header', name: 'Content-Type', required: true, schema: v.literal(mime) },
      { in: 'header', name: 'X-WF-Filename', required: true, schema: v.string().max(3_060) }],
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'pdf-source-upload', subject: tenantId + ':' + actor.id, limit: 30, windowMs: 300_000 } : null,
    responses: { 201: { description: 'Private digitization source', schema }, 402: { description: 'Organization storage limit reached' } },
    async handler({ request, params }) {
      const workspaceId = workspaceIdSchema.parse(params.id)
      await readScope((tx, scope, authority) => requireDigitizeWorkspace(tx, scope, workspaceId, authority))
      const input = pdf ? await readPdfSourceUpload(request) : await readPrivateDocumentUpload(request, { mime, maxBytes: digitizeDocxMaxBytes, label: format })
      const created = await writeScope(async (tx, scope, authority) => {
        await requireDigitizeWorkspace(tx, scope, workspaceId, authority)
        return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: pdf ? 'ai.digitize.source' : 'ai.digitize.docx' },
          request.headers.get('idempotency-key'), [workspaceId, input.name, input.requestHash],
          schema, async () => {
            const saved = await storeOwnedUpload(tx, authority, scope, kernel, storage, { type: 'ai', id: workspaceId }, input,
              scanFiles, `The digitization ${format} could not be accepted`)
            return schema.parse({ ...saved.file, status: saved.status })
          })
      })
      return jsonResponse(created, 201, privateFileHeaders)
    },
  }, {
    path: `${path}/{fileId}`, method: 'get', operationId: pdf ? 'getDigitizePdfSource' : 'getDigitizeDocxSource', summary: `Read the scan status of a private digitization ${format}`,
    authentication: 'required', parameters: [workspaceParameter, fileParameter],
    responses: { 200: { description: 'Private digitization source status', schema } },
    async handler({ params }) {
      const workspace = workspaceIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { name, size, mime, status } = await readScope(async (tx, scope, authority) =>
        (pdf ? readDigitizeSource : readDigitizeDocxSource)(tx, scope, workspace, fileId, authority))
      return jsonResponse({ fileId, name, size, mime, status }, 200, privateFileHeaders)
    },
  }]
}

import { v } from '@oxog/vld'
import { documentPdfSourceMaxBytes, documentPdfSourceSchema } from '@wrongform/builder-core/query'
import { can, WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { workspaceIdSchema } from '../../../api/schemas/tenant-workspaces.js'
import { jsonResponse } from '../../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../../http/route.js'
import { readPdfSourceUpload } from '../../documents/overlay-source.js'
import { storeOwnedUpload } from '../../files/owned-upload.js'
import { privateFileHeaders } from '../../files/private-file-links.js'
import { respondentFileIdSchema } from '../../files/tus-protocol.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { requireFormWorkspace, withFormScope } from '../../forms/form-access.js'
import type { FormScope } from '../../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../../tenancy/creation-requests.js'

const path = '/api/v1/workspaces/{id}/ai/digitize/sources' as const
const workspaceParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: workspaceIdSchema }
const fileParameter: HttpParameter = { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }
const storedPdfSource = documentPdfSourceSchema.extend({
  adapter: v.string().min(1), storageKey: v.string().min(1), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})

export async function requireDigitizeWorkspace(tx: SqlExecutor, scope: FormScope, workspaceId: string) {
  if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
  await requireFormWorkspace(tx, scope, 'forms:create', workspaceId)
}

export async function readDigitizeSource(tx: SqlExecutor, scope: FormScope, workspaceId: string, fileId: string) {
  await requireDigitizeWorkspace(tx, scope, workspaceId)
  const [record] = await tx.query(`
    SELECT id AS "fileId", adapter, storage_key AS "storageKey", name, mime, size::float8 AS size, sha256, status
    FROM core.files WHERE tenant_id = $1 AND owner_type = 'ai' AND owner_id = $2 AND id = $3
      AND mime = 'application/pdf' AND status IN ('clean', 'quarantined', 'rejected') AND sha256 IS NOT NULL
      AND size BETWEEN 1 AND $4 AND (expires_at IS NULL OR expires_at > transaction_timestamp())
  `, [scope.tenantId, workspaceId, fileId, documentPdfSourceMaxBytes])
  if (!record) throw new WfError('documents.not_found', 'The digitization source was not found')
  return storedPdfSource.parse(record)
}

export { readPdfSourceBytes as readDigitizeSourceBytes } from '../../documents/overlay-source.js'

export function createDigitizeSourceRoutes({ kernel, storage, scanFiles }: {
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events' | 'hooks'>
  readonly storage: UploadStorageSelection
  readonly scanFiles: boolean
}): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  return [{
    path, method: 'post', operationId: 'uploadDigitizePdfSource', summary: 'Upload a private PDF for form digitization',
    authentication: 'required', parameters: [workspaceParameter, idempotencyKey,
      { in: 'header', name: 'Content-Type', required: true, schema: v.literal('application/pdf') },
      { in: 'header', name: 'X-WF-Filename', required: true, schema: v.string().max(3_060) }],
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'pdf-source-upload', subject: tenantId + ':' + actor.id, limit: 30, windowMs: 300_000 } : null,
    responses: { 201: { description: 'Private digitization source', schema: documentPdfSourceSchema } },
    async handler({ request, params }) {
      const workspaceId = workspaceIdSchema.parse(params.id)
      await withScope((tx, scope) => requireDigitizeWorkspace(tx, scope, workspaceId))
      const input = await readPdfSourceUpload(request)
      const created = await withScope(async (tx, scope) => {
        await requireDigitizeWorkspace(tx, scope, workspaceId)
        return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'ai.digitize.source' },
          request.headers.get('idempotency-key'), [workspaceId, input.name, input.requestHash],
          documentPdfSourceSchema, async () => {
            const saved = await storeOwnedUpload(tx, scope, kernel, storage, { type: 'ai', id: workspaceId }, input,
              scanFiles, 'The digitization PDF could not be accepted')
            return documentPdfSourceSchema.parse({ ...saved.file, status: saved.status })
          })
      })
      return jsonResponse(created, 201, privateFileHeaders)
    },
  }, {
    path: `${path}/{fileId}`, method: 'get', operationId: 'getDigitizePdfSource', summary: 'Read the scan status of a private digitization PDF',
    authentication: 'required', parameters: [workspaceParameter, fileParameter],
    responses: { 200: { description: 'Private digitization source status', schema: documentPdfSourceSchema } },
    async handler({ params }) {
      const workspace = workspaceIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { name, size, mime, status } = await withScope((tx, scope) => readDigitizeSource(tx, scope, workspace, fileId))
      return jsonResponse({ fileId, name, size, mime, status }, 200, privateFileHeaders)
    },
  }]
}

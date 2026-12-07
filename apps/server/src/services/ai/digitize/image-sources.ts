import { v } from '@oxog/vld'
import { digitizeImageSource, privateImageMaxBytes } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { workspaceIdSchema } from '../../../api/schemas/tenant-workspaces.js'
import { jsonResponse } from '../../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../../http/route.js'
import { imageUploadParameters, readImageUpload } from '../../files/image-upload.js'
import { storeOwnedUpload } from '../../files/owned-upload.js'
import { privateFileHeaders } from '../../files/private-file-links.js'
import { respondentFileIdSchema } from '../../files/tus-protocol.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { withFormScope } from '../../forms/form-access.js'
import type { FormScope } from '../../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../../tenancy/creation-requests.js'
import { requireDigitizeWorkspace } from './sources.js'

const path = '/api/v1/workspaces/{id}/ai/digitize/images'
const workspaceParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: workspaceIdSchema }
const fileParameter: HttpParameter = { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }
const storedImage = digitizeImageSource.extend({
  adapter: v.string().min(1), storageKey: v.string().min(1), sha256: v.string().regex(/^[0-9a-f]{64}$/u),
})

export async function readDigitizeImage(tx: SqlExecutor, scope: FormScope, workspaceId: string, fileId: string) {
  await requireDigitizeWorkspace(tx, scope, workspaceId)
  const [record] = await tx.query(`
    SELECT id AS "fileId", adapter, storage_key AS "storageKey", name, mime, size::float8 AS size, sha256, status
    FROM core.files WHERE tenant_id = $1 AND owner_type = 'ai' AND owner_id = $2 AND id = $3
      AND mime IN ('image/png','image/jpeg','image/webp') AND status IN ('clean','quarantined','rejected') AND sha256 IS NOT NULL
      AND size BETWEEN 1 AND $4 AND (expires_at IS NULL OR expires_at > transaction_timestamp())
  `, [scope.tenantId, workspaceId, fileId, privateImageMaxBytes])
  if (!record) throw new WfError('documents.not_found', 'The digitization image source was not found')
  return storedImage.parse(record)
}

export function createDigitizeImageRoutes({ kernel, storage, scanFiles }: {
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events' | 'hooks'>
  readonly storage: UploadStorageSelection
  readonly scanFiles: boolean
}): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  return [{
    path, method: 'post', operationId: 'uploadDigitizeImageSource', summary: 'Upload a private scanned page for form digitization',
    authentication: 'required', parameters: [workspaceParameter, idempotencyKey, ...imageUploadParameters],
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'pdf-source-upload', subject: tenantId + ':' + actor.id, limit: 30, windowMs: 300_000 } : null,
    responses: { 201: { description: 'Private digitization image', schema: digitizeImageSource } },
    async handler({ request, params }) {
      const workspaceId = workspaceIdSchema.parse(params.id)
      await withScope((tx, scope) => requireDigitizeWorkspace(tx, scope, workspaceId))
      const input = await readImageUpload(request)
      const created = await withScope(async (tx, scope) => {
        await requireDigitizeWorkspace(tx, scope, workspaceId)
        return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'ai.digitize.image' },
          request.headers.get('idempotency-key'), [workspaceId, input.name, input.requestHash],
          digitizeImageSource, async () => {
            const saved = await storeOwnedUpload(tx, scope, kernel, storage, { type: 'ai', id: workspaceId }, input,
              scanFiles, 'The digitization image could not be accepted')
            return digitizeImageSource.parse({ ...saved.file, status: saved.status })
          })
      })
      return jsonResponse(created, 201, privateFileHeaders)
    },
  }, {
    path: `${path}/{fileId}`, method: 'get', operationId: 'getDigitizeImageSource', summary: 'Read scan status for a private image',
    authentication: 'required', parameters: [workspaceParameter, fileParameter],
    responses: { 200: { description: 'Private digitization image status', schema: digitizeImageSource } },
    async handler({ params }) {
      const workspaceId = workspaceIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { name, size, mime, status } = await withScope((tx, scope) => readDigitizeImage(tx, scope, workspaceId, fileId))
      return jsonResponse({ fileId, name, size, mime, status }, 200, privateFileHeaders)
    },
  }]
}

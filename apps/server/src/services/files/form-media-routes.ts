import type { InstallationKeySource, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { withFormReadScope, withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { imageMediaPage, imageMediaRow, imageUploadParameters, readImageUpload, storeImageUpload, uploadedMedia } from './image-upload.js'
import { privateFileHeaders } from './private-file-links.js'
import { createPrivateImagePreview, imagePreviewColumns, imagePreviewResponses, imagePreviewTransport } from './private-image-preview.js'
import { respondentFileIdSchema } from './tus-protocol.js'
import { uploadStorageNames, type UploadStorageSelection } from './upload-records.js'

const path = '/api/v1/forms/{id}/media' as const
const collection = 'form-media'
const formParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const visibleMedia = `tenant_id = $1 AND media_workspace_id = $2 AND adapter = ANY($3::text[])
  AND owner_type = 'form_media' AND status = 'clean' AND sha256 IS NOT NULL`

type MediaKernel = Pick<WrongformKernel, 'requests' | 'events' | 'hooks'>

export function createFormMediaRoutes({ kernel, storage, masterKey, publicUrl, scanFiles = false, content }: {
  readonly kernel: MediaKernel
  readonly storage: UploadStorageSelection
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly scanFiles?: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}): readonly HttpRoute[] {
  const readScope = withFormReadScope(kernel, content)
  const writeScope = withFormScope(kernel, content)
  const preview = createPrivateImagePreview(storage, masterKey, publicUrl)
  const adapters = uploadStorageNames(storage)
  return [{
    path, method: 'get', operationId: 'listFormMedia', summary: 'List clean images in the form workspace', authentication: 'required',
    parameters: [formParameter, ...paging], responses: { 200: { description: 'Images', schema: imageMediaPage } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const { limit, after } = pagination(request, collection, respondentFileIdSchema)
      const rows = await readScope(async (tx, scope, authority) => {
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read', false, authority)
        return tx.query(`
          SELECT id, name, mime, size::float8 AS size FROM core.files WHERE ${visibleMedia}
          AND ($4::text IS NULL OR id > $4) ORDER BY id LIMIT $5
        `, [scope.tenantId, workspaceId, adapters, after, limit + 1])
      })
      const result = page(collection, rows.map(row => imageMediaRow.parse(row)), limit)
      return jsonResponse({ items: result.items.map(({ id, ...image }) => ({ ...image, fileId: id })), nextCursor: result.nextCursor }, 200, privateFileHeaders)
    },
  }, {
    path, method: 'post', operationId: 'uploadFormMedia', summary: 'Upload an image to the form workspace', authentication: 'required',
    parameters: [formParameter, ...imageUploadParameters, idempotencyKey],
    responses: { 201: { description: 'Image uploaded', schema: uploadedMedia }, 402: { description: 'Organization storage limit reached' } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const input = await readImageUpload(request)
      const result = await writeScope(async (tx, scope, authority) => {
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:edit', true, authority)
        return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.media.upload' },
          request.headers.get('idempotency-key'), [formId, workspaceId, input.name, input.mime, input.requestHash], uploadedMedia,
          () => storeImageUpload(tx, authority, scope, kernel, storage, { type: 'form_media', id: workspaceId }, input, scanFiles))
      })
      return jsonResponse(result, 201, privateFileHeaders)
    },
  }, {
    path: `${path}/{fileId}/url`, method: 'get', operationId: 'getFormMediaLink', summary: 'Get a private preview for a workspace image',
    authentication: 'required', responses: imagePreviewResponses,
    parameters: [formParameter, { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }, imagePreviewTransport],
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const selected = await readScope(async (tx, scope, authority) => {
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read', false, authority)
        const [file] = await tx.query(`
          SELECT ${imagePreviewColumns} FROM core.files WHERE ${visibleMedia} AND id = $4
        `, [scope.tenantId, workspaceId, adapters, fileId])
        return preview.select(request, authority, file, { tenantId: scope.tenantId, fileId }, scope.now)
      })
      return preview.open(request, selected)
    },
  }]
}

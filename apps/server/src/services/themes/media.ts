import { WfError } from '@wrongform/kernel'
import type { InstallationKeySource, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { themeIdSchema } from '../../api/schemas/themes.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { imageMediaPage, imageMediaRow, imageUploadParameters, readImageUpload, storeImageUpload, uploadedMedia } from '../files/image-upload.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { createPrivateImagePreview, imagePreviewColumns, imagePreviewResponses, imagePreviewTransport } from '../files/private-image-preview.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageNames } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { tenantManagement } from '../tenancy/tenant-management.js'

const path = '/api/v1/themes/{id}/media'
const collection = 'theme-media'
const themeParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: themeIdSchema }
const visible = `tenant_id = $1 AND owner_type = 'theme' AND owner_id = $2 AND adapter = ANY($3::text[])
  AND status = 'clean' AND sha256 IS NOT NULL AND mime IN ('image/png','image/jpeg','image/webp')`

async function requireTheme(tx: SqlExecutor, tenantId: string, id: string, write = false) {
  const [row] = await tx.query(`
    SELECT archived_at FROM core.themes WHERE tenant_id = $1 AND id = $2 ${write ? 'FOR SHARE' : ''}
  `, [tenantId, id])
  if (!row) throw new WfError('theme.not_found', 'The theme was not found')
  if (write && row.archived_at !== null) throw new WfError('conflict.theme_archived', 'Restore the theme before uploading images')
}

export function createThemeMediaRoutes({ kernel, storage, masterKey, publicUrl, scanFiles = false, content }: {
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events' | 'hooks' | 'enabledTenantPlugins'>
  readonly storage: UploadStorageSelection
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly scanFiles?: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
}): readonly HttpRoute[] {
  const { read, mutate } = tenantManagement(kernel, 'themes:manage', undefined, content)
  const preview = createPrivateImagePreview(storage, masterKey, publicUrl)
  const adapters = uploadStorageNames(storage)
  return [{
    path, method: 'get', operationId: 'listThemeMedia', summary: 'List clean images owned by a theme',
    authentication: 'required', parameters: [themeParameter, ...paging], responses: { 200: { description: 'Images', schema: imageMediaPage } },
    async handler({ request, params }) {
      const id = themeIdSchema.parse(params.id)
      const { limit, after } = pagination(request, collection, respondentFileIdSchema)
      const rows = await read(async (tx, { tenantId }) => {
        await requireTheme(tx, tenantId, id)
        return tx.query(`
          SELECT id, name, mime, size::float8 AS size FROM core.files WHERE ${visible}
            AND ($4::text IS NULL OR id > $4) ORDER BY id LIMIT $5
        `, [tenantId, id, adapters, after, limit + 1])
      })
      const result = page(collection, rows.map(row => imageMediaRow.parse(row)), limit)
      return jsonResponse({ items: result.items.map(({ id, ...image }) => ({ ...image, fileId: id })), nextCursor: result.nextCursor }, 200, privateFileHeaders)
    },
  }, {
    path, method: 'post', operationId: 'uploadThemeMedia', summary: 'Upload a private image to a theme',
    authentication: 'required', parameters: [themeParameter, ...imageUploadParameters, idempotencyKey],
    responses: { 201: { description: 'Image uploaded', schema: uploadedMedia }, 402: { description: 'Organization storage limit reached' } },
    async handler({ request, params }) {
      const id = themeIdSchema.parse(params.id)
      const input = await readImageUpload(request)
      const result = await mutate(async (tx, scope, _, authority) => {
        const { tenantId, actor } = scope
        await requireTheme(tx, tenantId, id, true)
        return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'theme.media.upload' },
          request.headers.get('idempotency-key'), [id, input.name, input.mime, input.requestHash], uploadedMedia,
          async () => {
            const enabledPlugins = await kernel.enabledTenantPlugins(tenantId, authority)
            return storeImageUpload(tx, authority, { ...scope, enabledPlugins }, kernel, storage, { type: 'theme', id }, input, scanFiles)
          })
      })
      return jsonResponse(result, 201, privateFileHeaders)
    },
  }, {
    path: `${path}/{fileId}/url`, method: 'get', operationId: 'getThemeMediaLink', summary: 'Get a private theme image preview',
    authentication: 'required', responses: imagePreviewResponses,
    parameters: [themeParameter, { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }, imagePreviewTransport],
    async handler({ request, params }) {
      const id = themeIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const selected = await read(async (tx, { tenantId, now }, _, authority) => {
        await requireTheme(tx, tenantId, id)
        const [file] = await tx.query(`
          SELECT ${imagePreviewColumns} FROM core.files WHERE ${visible} AND id = $4
        `, [tenantId, id, adapters, fileId])
        return preview.select(request, authority, file, { tenantId, fileId }, now)
      })
      return preview.open(request, selected)
    },
  }]
}

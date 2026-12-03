import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { fileRefSchema, newId, WfError, type OutboxTransaction, type WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { withFormScope, type FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { storeCanonicalFile } from './canonical-file.js'
import { stripImageMetadata } from './exif-strip.js'
import { createPrivateFileLinks, fileLinkResponses, privateFileHeaders } from './private-file-links.js'
import { identifyUpload, UploadMediaMismatch } from './sniff.js'
import { readBoundedUpload } from './tus-body.js'
import { respondentFileIdSchema, TusProtocolError, uploadFileNameSchema } from './tus-protocol.js'
import { uploadStorageNames, type UploadStorage, type UploadStorageSelection } from './upload-records.js'

const path = '/api/v1/forms/{id}/media' as const
const collection = 'form-media'
const maxBytes = 8 * 1024 ** 2
const formParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const contentType: HttpParameter = { in: 'header', name: 'Content-Type', required: false, schema: v.string().max(255) }
const filenameHeader = 'X-WF-Filename'
const filename: HttpParameter = { in: 'header', name: filenameHeader, required: true, schema: v.string().max(3_060) }
const mediaMime = v.enum(['image/png', 'image/jpeg', 'image/webp'])
const mediaRef = fileRefSchema.extend({ fileId: respondentFileIdSchema, mime: mediaMime })
const mediaRow = v.strictObject({ id: respondentFileIdSchema, name: mediaRef.shape.name, size: mediaRef.shape.size, mime: mediaMime })
const mediaPage = v.strictObject({ items: v.array(mediaRef), nextCursor: v.string().nullable() })
const uploadedMedia = v.strictObject({ file: mediaRef, status: v.enum(['clean', 'quarantined']) })
const visibleMedia = `tenant_id = $1 AND media_workspace_id = $2 AND adapter = ANY($3::text[])
  AND owner_type = 'form_media' AND status = 'clean' AND sha256 IS NOT NULL`

type MediaKernel = Pick<WrongformKernel, 'requests' | 'events' | 'hooks'>

function uploadName(header: string | null) {
  if (header !== null) {
    try {
      const parsed = uploadFileNameSchema.safeParse(decodeURIComponent(header))
      if (parsed.success) return parsed.data
    } catch { /* Invalid percent encoding is handled below. */ }
  }
  throw new WfError('validation.upload_name', 'Choose a valid image filename')
}

async function readMedia(request: Request) {
  const name = uploadName(request.headers.get(filenameHeader))
  const claimed = mediaMime.safeParse(request.headers.get('content-type')?.toLowerCase())
  if (!claimed.success) throw new WfError('http.unsupported_media_type', 'Use PNG, JPEG or WebP images')
  const length = request.headers.get('content-length')
  if (length !== null && !/^\d+$/u.test(length)) throw new WfError('validation.upload_length', 'Invalid image length')
  let bytes
  try { bytes = await readBoundedUpload(request, maxBytes, length === null ? undefined : Number(length)) } catch (error) {
    if (!(error instanceof TusProtocolError)) throw error
    if (error.status === 413) throw new WfError('http.body_too_large', 'Choose an image up to 8 MiB')
    if (error.status === 408) throw new WfError('http.request_timeout', 'The image upload was interrupted')
    throw new WfError('validation.upload_length', 'Image data does not match Content-Length')
  }
  const source = { size: bytes.length, read: async (start: number, size: number) => bytes.subarray(start, start + size) }
  try {
    const mime = mediaMime.parse(await identifyUpload(source, { name, declaredMime: claimed.data, imageOnly: true }))
    const sanitized = await stripImageMetadata(source, mime)
    return { name, mime, size: sanitized?.size ?? source.size, requestHash: createHash('sha256').update(bytes).digest('hex'),
      stream: sanitized?.stream ?? (() => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } })) }
  } catch (error) {
    if (error instanceof UploadMediaMismatch) throw new WfError('validation.upload_type', 'The contents do not match the image type')
    throw error
  }
}

async function storeMedia(tx: OutboxTransaction, scope: FormScope, kernel: MediaKernel, storage: UploadStorage,
  workspaceId: string, input: Awaited<ReturnType<typeof readMedia>>, scanFiles: boolean) {
  const { tenantId, now } = scope
  const { name, mime, size } = input
  const fileId = newId('fil')
  const ownerType = 'form_media'
  const file = { fileId, name, mime, size }
  const review = await kernel.hooks.run('file.beforeAccept', {
    file: { id: fileId, name, mime, size }, owner: { type: ownerType, id: workspaceId }, sniffedMime: mime,
  }, scope)
  if (review.action === 'reject') throw new WfError('validation.upload_rejected', 'The image could not be accepted')
  const scan = scanFiles && review.action !== 'quarantine' ? { state: 'pending' } : null
  const status = review.action === 'quarantine' || scan ? 'quarantined' : 'clean'
  const month = now.toISOString().slice(0, 7).replace('-', '/')
  const storageKey = `t/${tenantId}/${month}/${fileId}`
  const sha256 = await storeCanonicalFile(storage.driver, { storageKey, size, mime }, input.stream())
  try {
    await tx.query(`
      INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id, media_workspace_id, scan)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'form_media',$10,$10,$11::jsonb)
    `, [fileId, tenantId, storage.name, storageKey, name, mime, size, sha256, status, workspaceId, scan])
    const data = { ownerType, ownerId: workspaceId, mime, size }
    const eventScope = { subject: { type: 'file', id: fileId } }
    await tx.emit('file.uploaded', data, eventScope)
    if (scan) await tx.emit('file.scan_requested', data, eventScope)
    if (status === 'clean') await tx.emit('file.accepted', data, eventScope)
  } catch (error) {
    await storage.driver.delete(storageKey).catch(() => {})
    throw error
  }
  return uploadedMedia.parse({ file, status })
}

export function createFormMediaRoutes({ kernel, storage, masterKey, publicUrl, scanFiles = false }: {
  readonly kernel: MediaKernel
  readonly storage: UploadStorageSelection
  readonly masterKey: Uint8Array
  readonly publicUrl: string
  readonly scanFiles?: boolean
}): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  const links = createPrivateFileLinks(storage, masterKey, publicUrl)
  const adapters = uploadStorageNames(storage)
  return [{
    path, method: 'get', operationId: 'listFormMedia', summary: 'List clean images in the form workspace', authentication: 'required',
    parameters: [formParameter, ...paging], responses: { 200: { description: 'Images', schema: mediaPage } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const { limit, after } = pagination(request, collection, respondentFileIdSchema)
      const rows = await withScope(async (tx, scope) => {
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read')
        return tx.query(`
          SELECT id, name, mime, size::float8 AS size FROM core.files WHERE ${visibleMedia}
          AND ($4::text IS NULL OR id > $4) ORDER BY id LIMIT $5
        `, [scope.tenantId, workspaceId, adapters, after, limit + 1])
      })
      const result = page(collection, rows.map(row => mediaRow.parse(row)), limit)
      return jsonResponse({ items: result.items.map(({ id, ...image }) => ({ ...image, fileId: id })), nextCursor: result.nextCursor }, 200, privateFileHeaders)
    },
  }, {
    path, method: 'post', operationId: 'uploadFormMedia', summary: 'Upload an image to the form workspace', authentication: 'required',
    parameters: [formParameter, contentType, filename, idempotencyKey], responses: { 201: { description: 'Image uploaded', schema: uploadedMedia } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const input = await readMedia(request)
      const result = await withScope(async (tx, scope) => {
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:edit', true)
        return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'form.media.upload' },
          request.headers.get('idempotency-key'), [formId, workspaceId, input.name, input.mime, input.requestHash], uploadedMedia,
          () => storeMedia(tx, scope, kernel, storage, workspaceId, input, scanFiles))
      })
      return jsonResponse(result, 201, privateFileHeaders)
    },
  }, {
    path: `${path}/{fileId}/url`, method: 'get', operationId: 'getFormMediaLink', summary: 'Get a private preview for a workspace image',
    authentication: 'required', responses: fileLinkResponses,
    parameters: [formParameter, { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }],
    async handler({ params }) {
      const formId = formIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      return withScope(async (tx, scope) => {
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read')
        const [file] = await tx.query(`
          SELECT adapter, storage_key AS "storageKey", name, mime FROM core.files WHERE ${visibleMedia} AND id = $4
        `, [scope.tenantId, workspaceId, adapters, fileId])
        return links.issue(tx, file, { tenantId: scope.tenantId, fileId }, 'inline', scope.now)
      })
    },
  }]
}

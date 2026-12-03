import { createHash } from 'node:crypto'
import { v } from '@oxog/vld'
import { fileRefSchema, newId, WfError } from '@wrongform/kernel'
import type { EventOrigin, OutboxTransaction, WrongformKernel } from '@wrongform/kernel'
import type { HttpParameter } from '../../http/route.js'
import { storeCanonicalFile } from './canonical-file.js'
import { stripImageMetadata } from './exif-strip.js'
import { identifyUpload, UploadMediaMismatch } from './sniff.js'
import { readBoundedUpload } from './tus-body.js'
import { respondentFileIdSchema, TusProtocolError, uploadFileNameSchema } from './tus-protocol.js'
import type { UploadStorage } from './upload-records.js'

const maxBytes = 8 * 1024 ** 2
const filenameHeader = 'X-WF-Filename'
export const imageUploadParameters: readonly HttpParameter[] = [
  { in: 'header', name: 'Content-Type', required: false, schema: v.string().max(255) },
  { in: 'header', name: filenameHeader, required: true, schema: v.string().max(3_060) },
]
const mediaMime = v.enum(['image/png', 'image/jpeg', 'image/webp'])
const mediaRef = fileRefSchema.extend({ fileId: respondentFileIdSchema, mime: mediaMime })
export const imageMediaRow = v.strictObject({ id: respondentFileIdSchema, name: mediaRef.shape.name, size: mediaRef.shape.size, mime: mediaMime })
export const imageMediaPage = v.strictObject({ items: v.array(mediaRef), nextCursor: v.string().nullable() })
export const uploadedMedia = v.strictObject({ file: mediaRef, status: v.enum(['clean', 'quarantined']) })

function uploadName(header: string | null) {
  if (header !== null) {
    try {
      const parsed = uploadFileNameSchema.safeParse(decodeURIComponent(header))
      if (parsed.success) return parsed.data
    } catch { /* Invalid percent encoding is handled below. */ }
  }
  throw new WfError('validation.upload_name', 'Choose a valid image filename')
}

export async function readImageUpload(request: Request) {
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

export async function storeImageUpload(tx: OutboxTransaction, scope: EventOrigin & { readonly tenantId: string },
  kernel: Pick<WrongformKernel, 'hooks'>, storage: UploadStorage, owner: { readonly type: 'form_media' | 'theme'; readonly id: string },
  input: Awaited<ReturnType<typeof readImageUpload>>, scanFiles: boolean) {
  const { tenantId, now } = scope
  const { name, mime, size } = input
  const fileId = newId('fil')
  const file = { fileId, name, mime, size }
  const review = await kernel.hooks.run('file.beforeAccept', {
    file: { id: fileId, name, mime, size }, owner, sniffedMime: mime,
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
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
    `, [fileId, tenantId, storage.name, storageKey, name, mime, size, sha256, status, owner.type, owner.id,
      owner.type === 'form_media' ? owner.id : null, scan])
    const data = { ownerType: owner.type, ownerId: owner.id, mime, size }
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

import { v } from '@oxog/vld'
import type { SqlExecutor } from '@wrongform/kernel'
import type { PrintSelection } from '@wrongform/renderer/print'
import { verifyAttachment } from '../exports/attachments.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { isSubmissionFileField } from '../submissions/submission-files.js'

const maxImageBytes = 4 * 1024 ** 2
const maxAssetBytes = 12 * 1024 ** 2
const maxImagePixels = 8_000_000
const maxAssetPixels = 16_000_000
const maxImages = 32
const imageRecord = v.strictObject({ fileId: respondentFileIdSchema, name: v.string(), size: v.number().int().min(1).max(maxImageBytes),
  adapter: v.string(), storageKey: v.string(), sha256: v.string().regex(/^[0-9a-f]{64}$/u) })
type ImageRecord = v.infer<typeof imageRecord>

export async function readDocumentImages(tx: SqlExecutor, tenantId: string, submissionId: string, selection: PrintSelection) {
  const refs = new Map(selection.attachments.flatMap(({ type, ref }) =>
    isSubmissionFileField(type) && ref.mime === 'image/png' && ref.size > 0 && ref.size <= maxImageBytes
      && respondentFileIdSchema.safeParse(ref.fileId).success ? [[ref.fileId, ref] as const] : []))
  if (!refs.size) return []
  const rows = await tx.query(`SELECT id AS "fileId", name, size::float8 AS size, adapter, storage_key AS "storageKey", sha256
    FROM core.files WHERE tenant_id = $1 AND owner_type = 'submission' AND owner_id = $2 AND id = ANY($3::text[])
      AND status = 'clean' AND sha256 IS NOT NULL AND mime = 'image/png' AND size BETWEEN 1 AND $4
      AND (expires_at IS NULL OR expires_at > transaction_timestamp())`, [tenantId, submissionId, [...refs.keys()], maxImageBytes])
  const found = new Map(rows.map(row => {
    const file = imageRecord.parse(row)
    return [file.fileId, file]
  }))
  return [...refs].flatMap(([id, ref]) => {
    const image = found.get(id)
    return image?.name === ref.name && image.size === ref.size ? [image] : []
  })
}

function staticPngPixels(bytes: Uint8Array) {
  if (bytes.length < 45) return 0
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a
    || data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) return 0
  const pixels = data.getUint32(16) * data.getUint32(20)
  if (!pixels || pixels > maxImagePixels) return 0
  let hasImageData = false
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const length = data.getUint32(offset)
    const type = data.getUint32(offset + 4)
    offset += 12 + length
    if (offset > bytes.length || type === 0x6163544c) return 0 // acTL marks an animated PNG.
    if (type === 0x49444154) hasImageData = true
    if (type === 0x49454e44) return hasImageData && length === 0 && offset === bytes.length ? pixels : 0
  }
  return 0
}

export async function loadDocumentAssets(images: readonly ImageRecord[], storage: UploadStorageSelection, signal: AbortSignal) {
  const paths = new Map<string, string>()
  const assets: Record<string, Uint8Array> = {}
  let remainingBytes = maxAssetBytes
  let remainingPixels = maxAssetPixels
  let remainingReads = maxImages
  for (const image of images) {
    signal.throwIfAborted()
    if (remainingReads === 0 || remainingPixels === 0) break
    if (image.size > remainingBytes) continue
    const driver = uploadStorageFor(storage, image.adapter)?.driver
    if (!driver) continue
    remainingReads -= 1
    remainingBytes -= image.size
    if ((await driver.head(image.storageKey))?.size !== image.size) continue
    signal.throwIfAborted()
    const checked = verifyAttachment(await driver.get(image.storageKey), image, signal)
    const bytes = new Uint8Array(await new Response(checked).arrayBuffer())
    const pixels = staticPngPixels(bytes)
    if (pixels === 0 || pixels > remainingPixels) continue
    const path = `attachments/${image.fileId}.png`
    paths.set(image.fileId, path)
    assets[path] = bytes
    remainingPixels -= pixels
  }
  return { paths, assets }
}
